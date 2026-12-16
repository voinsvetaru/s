import test from "node:test";
import assert from "node:assert/strict";
import { assertDatabaseLoginRole, buildApp } from "../src/server.mjs";

function fakePool({ roles = [], rows = [] } = {}) {
  const calls = [];
  let connectCount = 0;
  const client = {
    async query(sql, values = []) {
      calls.push({ sql: String(sql), values });
      if (String(sql).includes("SELECT pg_current_xact_id()::text AS transaction_id")) return { rowCount: 1, rows: [{ transaction_id: "424242" }] };
      if (String(sql).includes("set_config('app.identity_user_b64'")) return { rowCount: 1, rows: [{}] };
      if (String(sql).includes("INSERT INTO school.leads")) {
        return { rowCount: 1, rows: [{ lead_id: "4f8ebd5a-c0e3-4b8f-a776-2ec571e14b62" }] };
      }
      if (String(sql).includes("SELECT role FROM school.user_role_assignments")) {
        return { rowCount: roles.length, rows: roles.map((role) => ({ role })) };
      }
      if (String(sql).includes("SELECT lead_id, contact_name")) return { rowCount: rows.length, rows };
      if (String(sql).includes("UPDATE school.leads")) {
        return { rowCount: 1, rows: [{ lead_id: values[1], stage: values[0], updated_at: "2026-12-11T00:00:00.000Z" }] };
      }
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  return {
    calls,
    get connectCount() { return connectCount; },
    async connect() { connectCount += 1; return client; },
    async query(sql) {
      if (String(sql).includes("SELECT session_user AS login_role")) {
        return { rowCount: 1, rows: [{ login_role: "school_runtime", effective_role: "school_runtime" }] };
      }
      if (String(sql).includes("FROM school.schema_migrations")) {
        return { rowCount: 1, rows: [{ migration_count: 23, latest_migration: "023-readiness-migration-metadata.sql" }] };
      }
      return { rowCount: 1, rows: [{ ok: 1 }] };
    },
    async end() {}
  };
}

const ownerAuth = {
  api: {
    async getSession() {
      return {
        user: { id: "synthetic-owner-id", name: "Synthetic Owner", email: "owner@example.invalid" },
        session: { expiresAt: "2026-12-11T10:00:00.000Z" }
      };
    }
  }
};

test("health endpoint is available without touching private data", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), { ok: true });
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("public intake is disabled by default and never touches the database", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/public/leads",
    payload: {
      contact_name: "Synthetic",
      phone: "+7 900 000-00-00",
      product_id: "P1",
      consent_accepted: true,
      consent_version: "consent-test-v1"
    }
  });
  assert.equal(response.statusCode, 503);
  assert.equal(response.json().error.code, "PUBLIC_INTAKE_DISABLED");
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("public lead persists through a scoped transaction and creates no client-controlled state", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false, trustedOrigins: ["http://localhost:8080"], publicLeadIntakeEnabled: true, publicLeadConsentVersion: "consent-test-v1" });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/public/leads",
    headers: {
      origin: "http://localhost:8080",
      "content-type": "application/json",
      "idempotency-key": "d2720938-9d9e-4e74-b83a-f5658255fe7f"
    },
    payload: {
      contact_name: "Синтетический тест",
      phone: "+7 900 000-00-00",
      product_id: "P1",
      consent_accepted: true,
      consent_version: "consent-test-v1",
      utm_source: "vk",
      landing_path: "#/contacts",
      audience: "Для себя",
      booking_date: "2026-12-20",
      booking_time: "18:30"
    }
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().accepted, true);
  assert.equal(response.json().booking_created, true);
  assert.ok(pool.calls.some((call) => call.sql.includes("set_config('app.access_mode'")));
  const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO school.leads"));
  assert.ok(insert);
  assert.match(insert.sql, /consent_version.*consent_at.*consent_source.*utm_source/s);
  assert.equal(insert.values.includes("consent-test-v1"), true);
  assert.equal(insert.values.includes("vk"), true);
  assert.equal(insert.values.includes("#\/contacts"), true);
  assert.equal(insert.values.includes("owner"), false);
  assert.equal(insert.values.includes("paid"), false);
  await app.close();
});

test("unknown and protected client fields are rejected before database access", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/public/leads",
    payload: {
      contact_name: "Synthetic",
      phone: "+7 900 000-00-00",
      product_id: "P1",
      consent_accepted: true,
      consent_version: "consent-test-v1",
      stage: "paid",
      role: "owner"
    }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("honeypot requests are accepted without database writes", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false, publicLeadIntakeEnabled: true, publicLeadConsentVersion: "consent-test-v1" });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/public/leads",
    payload: {
      contact_name: "Bot",
      phone: "+7 900 000-00-00",
      product_id: "P1",
      consent_accepted: true,
      consent_version: "consent-test-v1",
      website: "https://spam.example"
    }
  });
  assert.equal(response.statusCode, 202);
  assert.deepEqual(response.json(), { accepted: true });
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("public lead intake applies a five-attempt per ten-minute rate limit", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool });
  const payload = {
    contact_name: "Synthetic Rate Limit",
    phone: "+7 900 000-00-00",
    product_id: "P1",
    consent_accepted: true,
    consent_version: "consent-test-v1"
  };
  const responses = [];
  for (let attempt = 0; attempt < 6; attempt += 1) {
    responses.push(await app.inject({ method: "POST", url: "/api/v1/public/leads", payload }));
  }
  assert.deepEqual(responses.slice(0, 5).map((response) => response.statusCode), [503, 503, 503, 503, 503]);
  assert.equal(responses[5].statusCode, 429);
  assert.match(JSON.stringify(responses[5].json()), /rate limit|too many requests/i);
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("private endpoints deny anonymous requests", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/admin/leads" });
  assert.equal(response.statusCode, 401);
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("parent role cannot read the owner-only leads collection", async () => {
  const pool = fakePool({ roles: ["parent"] });
  const parentAuth = {
    api: { async getSession() { return { user: { id: "synthetic-parent-id", name: "Parent", email: "p@example.invalid" } }; } }
  };
  const app = await buildApp({ dbPool: pool, authInstance: parentAuth, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/admin/leads" });
  assert.equal(response.statusCode, 403);
  assert.equal(pool.calls.some((call) => call.sql.includes("SELECT lead_id, contact_name")), false);
  await app.close();
});

test("owner role reads scoped leads after server-derived session identity", async () => {
  const pool = fakePool({ roles: ["owner"], rows: [{ lead_id: "4f8ebd5a-c0e3-4b8f-a776-2ec571e14b62", contact_name: "Synthetic" }] });
  const app = await buildApp({ dbPool: pool, authInstance: ownerAuth, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/admin/leads" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().items.length, 1);
  const contextCall = pool.calls.find((call) => call.sql.includes("set_config('app.identity_user_b64'"));
  assert.equal(Buffer.from(contextCall.values[0], "base64url").toString("utf8"), "synthetic-owner-id");
  assert.equal(contextCall.values.length, 6);
  await app.close();
});


test("state-changing requests reject an untrusted Origin before authentication or database access", async () => {
  const pool = fakePool({ roles: ["owner"] });
  const app = await buildApp({
    dbPool: pool,
    authInstance: ownerAuth,
    trustedOrigins: ["https://school.example"],
    enableRateLimit: false
  });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/admin/leads/4f8ebd5a-c0e3-4b8f-a776-2ec571e14b62",
    headers: { origin: "https://attacker.example", "content-type": "application/json" },
    payload: { stage: "contacted" }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, "ORIGIN_DENIED");
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("state-changing requests accept an exact trusted Origin", async () => {
  const pool = fakePool({ roles: ["owner"] });
  const app = await buildApp({
    dbPool: pool,
    authInstance: ownerAuth,
    trustedOrigins: ["https://school.example"],
    enableRateLimit: false
  });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/admin/leads/4f8ebd5a-c0e3-4b8f-a776-2ec571e14b62",
    headers: { origin: "https://school.example", "content-type": "application/json" },
    payload: { stage: "contacted" }
  });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().stage, "contacted");
  assert.ok(pool.connectCount > 0);
  await app.close();
});

test("health responses include no-store and nosniff security headers", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.headers["cache-control"], "no-store");
  assert.equal(response.headers["x-content-type-options"], "nosniff");
  assert.equal(response.headers["content-security-policy"], "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  assert.equal(response.headers["x-frame-options"], "DENY");
  assert.ok(response.headers["x-request-id"]);
  await app.close();
});

test("database identity guard accepts only the intended login and effective role", async () => {
  const good = { async query() { return { rows: [{ login_role: "school_runtime", effective_role: "school_runtime" }] }; } };
  assert.equal(await assertDatabaseLoginRole(good, "school_runtime", "DATABASE_URL"), true);

  const wrongLogin = { async query() { return { rows: [{ login_role: "school_owner", effective_role: "school_owner" }] }; } };
  await assert.rejects(assertDatabaseLoginRole(wrongLogin, "school_runtime", "DATABASE_URL"), /school_runtime/);

  const changedRole = { async query() { return { rows: [{ login_role: "school_runtime", effective_role: "school_owner" }] }; } };
  await assert.rejects(assertDatabaseLoginRole(changedRole, "school_runtime", "DATABASE_URL"), /school_runtime/);
});

test("readiness requires the runtime role and reports migration state without exposing data", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/readyz" });
  assert.equal(response.statusCode, 200);
  assert.deepEqual(response.json(), {
    ok: true,
    database: "ready",
    database_role: "school_runtime",
    migrations: { count: 23, latest: "023-readiness-migration-metadata.sql" }
  });
  await app.close();
});

test("readiness fails closed when migration metadata is missing", async () => {
  const pool = fakePool();
  const originalQuery = pool.query;
  pool.query = async (sql) => {
    if (String(sql).includes("FROM school.schema_migrations")) return { rowCount: 1, rows: [{ migration_count: 0, latest_migration: null }] };
    return originalQuery(sql);
  };
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/readyz" });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { ok: false, database: "unavailable" });
  await app.close();
});

test("readiness fails closed when the runtime database login role is wrong", async () => {
  const pool = fakePool();
  pool.query = async () => ({ rows: [{ login_role: "school_owner", effective_role: "school_owner" }] });
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/readyz" });
  assert.equal(response.statusCode, 503);
  assert.deepEqual(response.json(), { ok: false, database: "unavailable" });
  await app.close();
});

test("security headers include anti-framing, referrer and permissions policies", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/healthz" });
  assert.equal(response.headers["x-frame-options"], "DENY");
  assert.equal(response.headers["referrer-policy"], "strict-origin-when-cross-origin");
  assert.equal(response.headers["permissions-policy"], "camera=(), microphone=(), geolocation=()");
  await app.close();
});
