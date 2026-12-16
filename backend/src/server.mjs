import Fastify, { LogController } from "fastify";
import cors from "@fastify/cors";
import rateLimit from "@fastify/rate-limit";
import { randomUUID } from "node:crypto";
import { pathToFileURL } from "node:url";
import { fromNodeHeaders } from "better-auth/node";
import { config, assertProductionConfig } from "./config.mjs";
import { createPool, inTransaction, withIdentityTransaction } from "./db.mjs";
import { normalizePublicLead, publicLeadSchema } from "./lead-contract.mjs";
import { registerSchoolAccessRoutes } from "./school-access-routes.mjs";

class ApiError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export async function assertDatabaseLoginRole(pool, expectedRole, label) {
  if (!pool || typeof pool.query !== "function") throw new Error(label + " database pool is required.");
  const result = await pool.query(
    "SELECT session_user AS login_role, current_user AS effective_role"
  );
  const row = result.rows?.[0];
  if (!row || row.login_role !== expectedRole || row.effective_role !== expectedRole) {
    throw new Error(label + " must authenticate and remain as " + expectedRole + ".");
  }
  return true;
}

function allowedOrigin(origin, origins) {
  return !origin || origins.includes(origin);
}

async function getIdentity(request, authInstance) {
  if (!authInstance) return null;
  const session = await authInstance.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session?.user?.id) return null;
  return {
    id: String(session.user.id),
    name: String(session.user.name || ""),
    email: String(session.user.email || ""),
    expiresAt: session.session?.expiresAt || null
  };
}

async function getSchoolRoles(client, userId) {
  const result = await client.query(
    "SELECT role FROM school.user_role_assignments " +
    "WHERE user_id = $1 AND scope_type = 'school' AND revoked_at IS NULL ORDER BY role",
    [userId]
  );
  return result.rows.map((row) => row.role);
}

function canManageLeads(roles) {
  return roles.includes("owner") || roles.includes("admin");
}

function appendAudit(client, { actorUserId = null, action, resourceType, resourceId = null, requestId }) {
  return client.query(
    "INSERT INTO school.audit_events " +
    "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
    "VALUES ($1, $2, $3, $4, $5, 'success')",
    [actorUserId, action, resourceType, resourceId, requestId]
  );
}

export async function buildApp({
  dbPool,
  authInstance = null,
  trustedOrigins = config.trustedOrigins,
  enableRateLimit = true,
  publicLeadIntakeEnabled = config.publicLeadIntakeEnabled,
  publicLeadConsentVersion = config.publicLeadConsentVersion,
  logger = false
} = {}) {
  if (!dbPool) throw new Error("dbPool is required.");
  const origins = [...new Set(trustedOrigins)];
  const app = Fastify({
    ajv: { customOptions: { removeAdditional: false } },
    logger: logger ? {
      level: "info",
      redact: {
        paths: ["req.headers.cookie", "req.headers.authorization", "res.headers.set-cookie", "req.body", "body"],
        remove: true
      }
    } : false,
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 16_384,
    requestIdHeader: false,
    genReqId: () => randomUUID()
  });

  await app.register(cors, {
    origin(origin, callback) {
      callback(null, Boolean(origin && origins.includes(origin)));
    },
    credentials: true,
    methods: ["GET", "POST", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"],
    exposedHeaders: ["X-Request-Id"],
    maxAge: 600
  });
  if (enableRateLimit) await app.register(rateLimit, { global: false });

  // CORS controls browser response visibility; this Origin guard also rejects
  // cross-site state-changing requests before authentication or database access.
  // Requests without Origin remain available to non-browser clients/operators.
  app.addHook("onRequest", async (request) => {
    if (!["POST", "PATCH", "PUT", "DELETE"].includes(request.method)) return;
    const origin = request.headers.origin;
    if (origin !== undefined && (typeof origin !== "string" || !origins.includes(origin))) {
      throw new ApiError(403, "ORIGIN_DENIED", "Источник запроса не разрешён.");
    }
  });

  app.addHook("onSend", async (request, reply, payload) => {
    reply.header("X-Request-Id", request.id);
    reply.header("X-Content-Type-Options", "nosniff");
    reply.header("X-Frame-Options", "DENY");
    // The API serves JSON and auth protocol responses, never executable documents.
    reply.header("Content-Security-Policy", "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    reply.header("Referrer-Policy", "strict-origin-when-cross-origin");
    reply.header("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    if (config.nodeEnv === "production") {
      reply.header("Strict-Transport-Security", "max-age=31536000");
    }
    reply.header("Cache-Control", "no-store");
    return payload;
  });

  app.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        error: {
          code: "VALIDATION_ERROR",
          message: "Проверьте поля формы.",
          request_id: request.id,
          fields: error.validation.map((issue) => ({
            field: String(issue.instancePath || "").replace("/", "") || issue.params?.missingProperty || "body",
            rule: String(issue.keyword || "validation")
          }))
        }
      });
    }
    const status = Number(error.statusCode) >= 400 && Number(error.statusCode) < 600 ? Number(error.statusCode) : 500;
    if (status >= 500) {
      request.log.error({ request_id: request.id, error_code: error.code || "INTERNAL_ERROR" }, "API request failed");
    }
    return reply.code(status).send({
      error: {
        code: error.code || (status === 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED"),
        message: status === 500 ? "Внутренняя ошибка сервера." : error.message,
        request_id: request.id
      }
    });
  });

  app.get("/healthz", async () => ({ ok: true }));
  app.get("/readyz", async (_request, reply) => {
    try {
      await assertDatabaseLoginRole(dbPool, "school_runtime", "DATABASE_URL");
      const migrationState = await dbPool.query(
        "SELECT count(*)::integer AS migration_count, max(filename) AS latest_migration " +
        "FROM school.schema_migrations"
      );
      const state = migrationState.rows?.[0];
      if (!state || !Number.isInteger(state.migration_count) || state.migration_count < 1 || !state.latest_migration) {
        throw new Error("Database migrations are not initialized.");
      }
      return {
        ok: true,
        database: "ready",
        database_role: "school_runtime",
        migrations: {
          count: state.migration_count,
          latest: state.latest_migration
        }
      };
    } catch {
      return reply.code(503).send({ ok: false, database: "unavailable" });
    }
  });

  app.post("/api/v1/public/leads", {
    schema: { body: publicLeadSchema },
    config: { rateLimit: { max: 5, timeWindow: "10 minutes" } }
  }, async (request, reply) => {
    if (!publicLeadIntakeEnabled || !publicLeadConsentVersion) {
      throw new ApiError(503, "PUBLIC_INTAKE_DISABLED", "Приём заявок отключён до утверждения документов и настройки хранилища.");
    }
    if (!allowedOrigin(request.headers.origin, origins)) {
      throw new ApiError(403, "ORIGIN_DENIED", "Источник запроса не разрешён.");
    }
    let lead;
    try {
      lead = normalizePublicLead(request.body, publicLeadConsentVersion);
    } catch (error) {
      throw new ApiError(400, "INVALID_LEAD", error.message);
    }
    if (lead.spam) return reply.code(202).send({ accepted: true });

    const headerKey = request.headers["idempotency-key"];
    const idempotencyKey = typeof headerKey === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(headerKey)
      ? headerKey
      : randomUUID();

    const result = await inTransaction(dbPool, async (client) => {
      await client.query("SELECT set_config('app.access_mode', $1, true)", ["public_lead"]);
      const leadId = randomUUID();

      // Public lead submissions are write-only: the API must not SELECT an existing lead.
      const inserted = await client.query(
        "INSERT INTO school.leads " +
        "(lead_id, idempotency_key, contact_name, phone, email, product_id, audience, message, source_channel, booking_date, booking_time, consent_version, consent_at, consent_source, utm_source, utm_medium, utm_campaign, utm_content, utm_term, landing_path) " +
        "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 'website', $9, $10, $11, now(), 'website_form', $12, $13, $14, $15, $16, $17)",
        [
          leadId, idempotencyKey, lead.contactName, lead.phone, lead.email, lead.productId,
          lead.audience, lead.message, lead.bookingDate, lead.bookingTime, lead.consentVersion,
          lead.utm_source, lead.utm_medium, lead.utm_campaign, lead.utm_content, lead.utm_term, lead.landingPath
        ]
      );
      if (inserted.rowCount !== 1) throw new Error("Lead insert did not create exactly one row.");

      let bookingCreated = false;
      if (lead.bookingDate && lead.bookingTime) {
        await client.query(
          "INSERT INTO school.bookings (lead_id, requested_date, requested_time) VALUES ($1, $2, $3)",
          [leadId, lead.bookingDate, lead.bookingTime]
        );
        bookingCreated = true;
      }
      await appendAudit(client, {
        action: "lead.created",
        resourceType: "lead",
        resourceId: leadId,
        requestId: request.id
      });
      return { duplicate: false, leadId, bookingCreated };
    }).catch((error) => {
      // inTransaction rolls the failed transaction back before this handler runs.
      // Unique constraint violations remain the idempotency authority.
      if (error?.code === "23505" && error?.constraint === "leads_idempotency_key_key") {
        return { duplicate: true, leadId: null, bookingCreated: false };
      }
      throw error;
    });

    return reply.code(result.duplicate ? 200 : 201).send({
      accepted: true,
      duplicate: result.duplicate,
      booking_created: result.bookingCreated
    });
  });

  app.get("/api/v1/me", async (request) => {
    const identity = await getIdentity(request, authInstance);
    if (!identity) throw new ApiError(401, "AUTH_REQUIRED", "Требуется вход.");
    const roles = await withIdentityTransaction(dbPool, identity.id, request.id, async (client) => {
      return getSchoolRoles(client, identity.id);
    });
    return {
      user: { id: identity.id, name: identity.name, email: identity.email },
      roles,
      capabilities: { can_manage_leads: canManageLeads(roles) },
      session_expires_at: identity.expiresAt
    };
  });

  app.get("/api/v1/admin/leads", async (request) => {
    const identity = await getIdentity(request, authInstance);
    if (!identity) throw new ApiError(401, "AUTH_REQUIRED", "Требуется вход.");
    return withIdentityTransaction(dbPool, identity.id, request.id, async (client) => {
      const roles = await getSchoolRoles(client, identity.id);
      if (!canManageLeads(roles)) throw new ApiError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "SELECT lead_id, contact_name, phone, email, product_id, audience, message, " +
        "stage, booking_date, booking_time, created_at, updated_at " +
        "FROM school.leads ORDER BY created_at DESC LIMIT 100"
      );
      return { items: result.rows };
    });
  });

  app.patch("/api/v1/admin/leads/:leadId", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["leadId"],
        properties: { leadId: { type: "string", pattern: "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$" } }
      },
      body: {
        type: "object",
        additionalProperties: false,
        required: ["stage"],
        properties: {
          stage: { type: "string", enum: ["new", "contacted", "trial_booked", "consultation_booked", "offer_sent", "paid", "lost"] }
        }
      }
    }
  }, async (request, reply) => {
    const identity = await getIdentity(request, authInstance);
    if (!identity) throw new ApiError(401, "AUTH_REQUIRED", "Требуется вход.");
    const result = await withIdentityTransaction(dbPool, identity.id, request.id, async (client) => {
      const roles = await getSchoolRoles(client, identity.id);
      if (!canManageLeads(roles)) throw new ApiError(403, "FORBIDDEN", "Недостаточно прав.");
      const updated = await client.query(
        "UPDATE school.leads SET stage = $1, updated_at = now() WHERE lead_id = $2 " +
        "RETURNING lead_id, stage, updated_at",
        [request.body.stage, request.params.leadId]
      );
      if (!updated.rowCount) throw new ApiError(404, "NOT_FOUND", "Запись не найдена.");
      await appendAudit(client, {
        actorUserId: identity.id,
        action: "lead.stage_changed",
        resourceType: "lead",
        resourceId: updated.rows[0].lead_id,
        requestId: request.id
      });
      return updated.rows[0];
    });
    return reply.code(200).send(result);
  });

  if (authInstance) {
    app.route({
      method: ["GET", "POST"],
      url: "/api/auth/*",
      async handler(request, reply) {
        try {
          const url = new URL(request.raw.url, config.betterAuthUrl);
          const headers = fromNodeHeaders(request.headers);
          const authRequest = new Request(url.toString(), {
            method: request.method,
            headers,
            ...(request.method !== "GET" && request.body !== undefined
              ? { body: JSON.stringify(request.body) }
              : {})
          });
          const response = await authInstance.handler(authRequest);
          reply.code(response.status);
          const cookies = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
          response.headers.forEach((value, key) => {
            if (key.toLowerCase() !== "set-cookie") reply.header(key, value);
          });
          if (cookies.length) reply.header("set-cookie", cookies);
          return reply.send(response.body ? await response.text() : null);
        } catch {
          request.log.error({ request_id: request.id, error_code: "AUTH_HANDLER_FAILED" }, "Auth handler failed");
          return reply.code(500).send({
            error: { code: "AUTH_FAILURE", message: "Ошибка входа.", request_id: request.id }
          });
        }
      }
    });
  }

  await registerSchoolAccessRoutes(app, { dbPool, authInstance });

  return app;
}

async function start() {
  assertProductionConfig();
  const dbPool = createPool(config.databaseUrl);
  const { auth, authPool } = await import("./auth.mjs");
  let app;
  try {
    // The migration/operator role has broad maintenance policies. Fail startup if
    // either application pool is accidentally wired to the wrong database identity.
    await assertDatabaseLoginRole(dbPool, "school_runtime", "DATABASE_URL");
    await assertDatabaseLoginRole(authPool, "school_auth", "AUTH_DATABASE_URL");
    app = await buildApp({ dbPool, authInstance: auth, trustedOrigins: config.trustedOrigins, logger: true });
    app.addHook("onClose", async () => {
      await dbPool.end();
      await authPool.end();
    });
    await app.listen({ host: config.host, port: config.port });
  } catch (error) {
    if (app) await app.close();
    else {
      await Promise.allSettled([dbPool.end(), authPool.end()]);
    }
    process.exitCode = 1;
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  start().catch((error) => {
    process.stderr.write("Startup failed: " + error.message + "\n");
    process.exitCode = 1;
  });
}
