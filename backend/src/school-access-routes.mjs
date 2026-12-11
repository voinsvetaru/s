import { fromNodeHeaders } from "better-auth/node";
import { randomUUID } from "node:crypto";
import { inTransaction } from "./db.mjs";

class SchoolAccessError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";

const ATTENDANCE_STATUSES = ["not_marked", "present", "absent", "late", "excused"];

function isValidDateOnly(value) {
  const match = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/.exec(String(value || ""));
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day;
}

function isValidIsoDateTimeWithOffset(value) {
  const match = /^([0-9]{4}-[0-9]{2}-[0-9]{2})T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$/.exec(String(value || ""));
  return Boolean(match && isValidDateOnly(match[1]) && Number.isFinite(Date.parse(value)));
}

async function identityFromRequest(request, authInstance) {
  if (!authInstance) return null;
  const session = await authInstance.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session?.user?.id) return null;
  return {
    id: String(session.user.id),
    name: String(session.user.name || ""),
    email: String(session.user.email || "")
  };
}

async function withSchoolIdentity(request, dbPool, authInstance, callback) {
  const identity = await identityFromRequest(request, authInstance);
  if (!identity) throw new SchoolAccessError(401, "AUTH_REQUIRED", "Требуется вход.");
  return inTransaction(dbPool, async (client) => {
    await client.query("SELECT set_config('app.user_id', $1, true)", [identity.id]);
    const rolesResult = await client.query(
      "SELECT role FROM school.user_role_assignments " +
      "WHERE user_id = $1 AND scope_type = 'school' AND revoked_at IS NULL ORDER BY role",
      [identity.id]
    );
    const roles = rolesResult.rows.map((row) => row.role);
    return callback(client, identity, roles);
  });
}

function canManageAttendance(roles) {
  return roles.some((role) => ["owner", "admin", "trainer"].includes(role));
}

function appendAttendanceAudit(client, identity, attendanceId, requestId) {
  return client.query(
    "INSERT INTO school.audit_events " +
    "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
    "VALUES ($1, 'attendance.updated', 'attendance', $2, $3, 'success')",
    [identity.id, attendanceId, requestId]
  );
}


function canManageSchoolRecords(roles) {
  return roles.includes("owner") || roles.includes("admin");
}

async function requireActiveRow(client, table, idColumn, id, label) {
  const allowedTables = new Set(["families", "pupils", "training_groups"]);
  if (!allowedTables.has(table)) throw new Error("Internal table allowlist violation.");
  const result = await client.query(
    "SELECT " + idColumn + " FROM school." + table + " WHERE " + idColumn + " = $1 AND status = 'active'",
    [id]
  );
  if (!result.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", label + " не найден(а) или недоступен(на).");
}

async function appendSchoolAdminAudit(client, identity, action, resourceType, resourceId, requestId) {
  await client.query(
    "INSERT INTO school.audit_events " +
    "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
    "VALUES ($1, $2, $3, $4, $5, 'success')",
    [identity.id, action, resourceType, resourceId, requestId]
  );
}

export async function registerSchoolAccessRoutes(app, { dbPool, authInstance }) {

  app.post("/api/v1/admin/families", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["family_label"],
        properties: {
          family_label: { type: "string", minLength: 2, maxLength: 80 },
          status: { type: "string", enum: ["active", "archived"] }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "INSERT INTO school.families (family_label, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING family_id, family_label, status, created_at",
        [request.body.family_label.trim(), request.body.status || null]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.family.created", "family", item.family_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/pupils", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["display_name"],
        properties: {
          display_name: { type: "string", minLength: 2, maxLength: 120 },
          status: { type: "string", enum: ["active", "paused", "archived"] }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "INSERT INTO school.pupils (display_name, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING pupil_id, display_name, status, created_at",
        [request.body.display_name.trim(), request.body.status || null]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.pupil.created", "pupil", item.pupil_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/family-pupils", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["family_id", "pupil_id"],
        properties: {
          family_id: { type: "string", pattern: UUID_PATTERN },
          pupil_id: { type: "string", pattern: UUID_PATTERN },
          relationship_label: { type: "string", minLength: 1, maxLength: 40 }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "families", "family_id", request.body.family_id, "Семья");
      await requireActiveRow(client, "pupils", "pupil_id", request.body.pupil_id, "Ученик");
      const result = await client.query(
        "INSERT INTO school.family_pupils (family_id, pupil_id, relationship_label) " +
        "VALUES ($1, $2, $3) RETURNING family_pupil_link_id, family_id, pupil_id, relationship_label, created_at",
        [request.body.family_id, request.body.pupil_id, request.body.relationship_label || "child"]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.family_pupil.linked", "family_pupil", item.family_pupil_link_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/groups", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["group_name"],
        properties: {
          group_name: { type: "string", minLength: 2, maxLength: 100 },
          status: { type: "string", enum: ["active", "paused", "archived"] }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "INSERT INTO school.training_groups (group_name, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING group_id, group_name, status, created_at",
        [request.body.group_name.trim(), request.body.status || null]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group.created", "group", item.group_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/group-memberships", {
    schema: {
      body: {
        type: "object", additionalProperties: false, required: ["group_id", "pupil_id"],
        properties: {
          group_id: { type: "string", pattern: UUID_PATTERN },
          pupil_id: { type: "string", pattern: UUID_PATTERN },
          status: { type: "string", enum: ["active", "paused", "completed"] },
          starts_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          ends_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "training_groups", "group_id", request.body.group_id, "Группа");
      await requireActiveRow(client, "pupils", "pupil_id", request.body.pupil_id, "Ученик");
      if ((request.body.starts_on && !isValidDateOnly(request.body.starts_on)) ||
          (request.body.ends_on && !isValidDateOnly(request.body.ends_on))) {
        throw new SchoolAccessError(400, "INVALID_DATE", "Укажите существующую дату в формате ГГГГ-ММ-ДД.");
      }
      if (request.body.starts_on && request.body.ends_on && request.body.ends_on < request.body.starts_on) {
        throw new SchoolAccessError(400, "INVALID_DATE_RANGE", "Дата окончания раньше даты начала.");
      }
      const result = await client.query(
        "INSERT INTO school.group_memberships (group_id, pupil_id, status, starts_on, ends_on) " +
        "VALUES ($1, $2, COALESCE($3, 'active'), $4, $5) " +
        "RETURNING group_membership_id, group_id, pupil_id, status, starts_on, ends_on, created_at",
        [request.body.group_id, request.body.pupil_id, request.body.status || null, request.body.starts_on || null, request.body.ends_on || null]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group_membership.created", "group_membership", item.group_membership_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/group-sessions", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["group_id", "starts_at", "ends_at"],
        properties: {
          group_id: { type: "string", pattern: UUID_PATTERN },
          starts_at: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" },
          ends_at: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" },
          location_label: { type: "string", maxLength: 120 },
          status: { type: "string", enum: ["scheduled", "cancelled", "completed"] }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "training_groups", "group_id", request.body.group_id, "Группа");
      const start = Date.parse(request.body.starts_at);
      const end = Date.parse(request.body.ends_at);
      if (!isValidIsoDateTimeWithOffset(request.body.starts_at) ||
          !isValidIsoDateTimeWithOffset(request.body.ends_at) ||
          !Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
        throw new SchoolAccessError(400, "INVALID_SESSION_TIME", "Проверьте начало и окончание занятия.");
      }
      const result = await client.query(
        "INSERT INTO school.group_sessions (group_id, starts_at, ends_at, location_label, status) " +
        "VALUES ($1, $2, $3, $4, COALESCE($5, 'scheduled')) " +
        "RETURNING session_id, group_id, starts_at, ends_at, location_label, status",
        [request.body.group_id, request.body.starts_at, request.body.ends_at, request.body.location_label || null, request.body.status || null]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group_session.created", "group_session", item.session_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.get("/api/v1/me/pupils", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT pupil_id, display_name, status FROM school.pupils ORDER BY display_name LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/families", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT family_id, family_label, status FROM school.families ORDER BY family_label LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/groups", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT group_id, group_name, status FROM school.training_groups ORDER BY group_name LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/groups/:groupId/members", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["groupId"],
        properties: { groupId: { type: "string", pattern: UUID_PATTERN } }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT gm.group_id, gm.pupil_id, p.display_name, p.status AS pupil_status, " +
        "gm.status AS membership_status, gm.starts_on, gm.ends_on " +
        "FROM school.group_memberships gm " +
        "JOIN school.pupils p ON p.pupil_id = gm.pupil_id " +
        "WHERE gm.group_id = $1 ORDER BY p.display_name LIMIT 100",
        [request.params.groupId]
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/sessions", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT session_id, group_id, starts_at, ends_at, location_label, status " +
        "FROM school.group_sessions ORDER BY starts_at DESC LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/attendance", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT attendance_id, session_id, pupil_id, status, recorded_at " +
        "FROM school.attendance_records ORDER BY recorded_at DESC LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.patch("/api/v1/trainer/attendance", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["session_id", "pupil_id", "status"],
        properties: {
          session_id: { type: "string", pattern: UUID_PATTERN },
          pupil_id: { type: "string", pattern: UUID_PATTERN },
          status: { type: "string", enum: ATTENDANCE_STATUSES }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageAttendance(roles)) {
        throw new SchoolAccessError(403, "FORBIDDEN", "Эта учётная запись не может отмечать посещаемость.");
      }
      const target = await client.query(
        "SELECT gs.session_id FROM school.group_sessions gs " +
        "JOIN school.group_memberships gm ON gm.group_id = gs.group_id " +
        "WHERE gs.session_id = $1 AND gm.pupil_id = $2 AND gm.status = 'active' LIMIT 1",
        [request.body.session_id, request.body.pupil_id]
      );
      if (!target.rowCount) {
        throw new SchoolAccessError(404, "NOT_FOUND", "Участник или занятие не найдены в доступной группе.");
      }

      const saved = await client.query(
        "INSERT INTO school.attendance_records " +
        "(session_id, pupil_id, status, recorded_by_user_id, recorded_at) " +
        "VALUES ($1, $2, $3, $4, now()) " +
        "ON CONFLICT (session_id, pupil_id) DO UPDATE SET " +
        "status = EXCLUDED.status, recorded_by_user_id = EXCLUDED.recorded_by_user_id, recorded_at = now() " +
        "RETURNING attendance_id",
        [request.body.session_id, request.body.pupil_id, request.body.status, identity.id]
      );
      if (!saved.rowCount) {
        throw new SchoolAccessError(404, "NOT_FOUND", "Запись посещаемости не найдена в доступной группе.");
      }
      await appendAttendanceAudit(client, identity, saved.rows[0].attendance_id, request.id);
      return reply.code(200).send({ saved: true });
    })
  );

  return app;
}
