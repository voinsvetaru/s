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

export async function registerSchoolAccessRoutes(app, { dbPool, authInstance }) {
  app.setErrorHandler((error, request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        error: { code: "VALIDATION_ERROR", message: "Проверьте поля запроса.", request_id: request.id }
      });
    }
    const status = Number(error.statusCode) >= 400 && Number(error.statusCode) < 500
      ? Number(error.statusCode) : 500;
    if (status >= 500) {
      request.log.error({ request_id: request.id, error_code: error.code || "INTERNAL_ERROR" }, "School access request failed");
    }
    return reply.code(status).send({
      error: {
        code: error.code || (status === 500 ? "INTERNAL_ERROR" : "REQUEST_FAILED"),
        message: status === 500 ? "Внутренняя ошибка сервера." : error.message,
        request_id: request.id
      }
    });
  });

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
      const updated = await client.query(
        "UPDATE school.attendance_records " +
        "SET status = $1, recorded_by_user_id = $2, recorded_at = now() " +
        "WHERE session_id = $3 AND pupil_id = $4 RETURNING attendance_id",
        [request.body.status, identity.id, request.body.session_id, request.body.pupil_id]
      );
      if (!updated.rowCount) {
        throw new SchoolAccessError(404, "NOT_FOUND", "Запись посещаемости не найдена в доступной группе.");
      }
      await appendAttendanceAudit(client, identity, updated.rows[0].attendance_id, request.id);
      return reply.code(200).send({ updated: true });
    })
  );

  return app;
}
