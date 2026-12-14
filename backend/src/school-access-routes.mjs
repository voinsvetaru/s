import { fromNodeHeaders } from "better-auth/node";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { inTransaction } from "./db.mjs";
import { registerBookingLedgerRoutes } from "./booking-ledger-routes.mjs";

class SchoolAccessError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const UUID_PATTERN = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";

const ATTENDANCE_STATUSES = ["not_marked", "present", "absent", "late", "excused"];

function dateOnlyFromDatabase(value) {
  if (value instanceof Date && Number.isFinite(value.getTime())) {
    return value.toISOString().slice(0, 10);
  }
  return value === null || value === undefined ? null : String(value);
}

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

function todayInMoscow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function addDaysToDateOnly(value, days) {
  const date = new Date(value + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function isoTimestampWithOffset(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) return null;
  return date.toISOString().replace(/\.[0-9]{3}Z$/, "+00:00");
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

async function requireAssignableAccount(client, targetUserId, expectedRole) {
  const result = await client.query(
    "SELECT school.can_assign_active_school_role($1, $2) AS allowed",
    [targetUserId, expectedRole]
  );
  if (!result.rows[0]?.allowed) {
    throw new SchoolAccessError(
      404,
      "ACCOUNT_NOT_ASSIGNABLE",
      "Учётная запись не найдена, неактивна или не имеет требуемой школьной роли."
    );
  }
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

async function appendMembershipLifecycleEvent(client, event) {
  await client.query(
    "INSERT INTO school.membership_lifecycle_events " +
    "(membership_id, event_type, old_status, new_status, old_starts_on, new_starts_on, " +
    "old_ends_on, new_ends_on, effective_on, related_membership_id, reason, actor_user_id, request_id) " +
    "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)",
    [
      event.membershipId, event.eventType, event.oldStatus ?? null, event.newStatus ?? null,
      event.oldStartsOn ?? null, event.newStartsOn ?? null, event.oldEndsOn ?? null,
      event.newEndsOn ?? null, event.effectiveOn, event.relatedMembershipId ?? null,
      event.reason ?? null, event.actorUserId, event.requestId
    ]
  );
}


function registerAdminRevokeRoute(app, { path, paramName, table, idColumn, resourceType, action }, { dbPool, authInstance }) {
  const allowed = new Set([
    "family_pupils:family_pupil_link_id",
    "family_guardians:guardian_link_id",
    "group_trainer_assignments:trainer_assignment_id",
    "student_identity_links:student_link_id"
  ]);
  if (!allowed.has(table + ":" + idColumn)) throw new Error("Invalid relationship revocation target.");
  app.patch(path, {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: [paramName],
        properties: { [paramName]: { type: "string", pattern: UUID_PATTERN } }
      },
      body: { type: "object", additionalProperties: false, maxProperties: 0 }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const id = request.params[paramName];
      const result = await client.query(
        "UPDATE school." + table + " SET revoked_at = now() WHERE " + idColumn + " = $1 AND revoked_at IS NULL RETURNING " + idColumn,
        [id]
      );
      if (!result.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Активная связь не найдена.");
      await appendSchoolAdminAudit(client, identity, action, resourceType, id, request.id);
      return { revoked: true };
    })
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
      const familyLabel = request.body.family_label.trim();
      if (familyLabel.length < 2) throw new SchoolAccessError(400, "INVALID_LABEL", "Название семьи слишком короткое.");
      const result = await client.query(
        "INSERT INTO school.families (family_label, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING family_id, family_label, status, created_at",
        [familyLabel, request.body.status || null]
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
      const displayName = request.body.display_name.trim();
      if (displayName.length < 2) throw new SchoolAccessError(400, "INVALID_NAME", "Имя ученика слишком короткое.");
      const result = await client.query(
        "INSERT INTO school.pupils (display_name, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING pupil_id, display_name, status, created_at",
        [displayName, request.body.status || null]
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
      const relationshipLabel = request.body.relationship_label === undefined ? "child" : request.body.relationship_label.trim();
      if (!relationshipLabel) throw new SchoolAccessError(400, "INVALID_RELATIONSHIP", "Укажите тип родственной связи.");
      const result = await client.query(
        "INSERT INTO school.family_pupils (family_id, pupil_id, relationship_label) " +
        "VALUES ($1, $2, $3) RETURNING family_pupil_link_id, family_id, pupil_id, relationship_label, created_at",
        [request.body.family_id, request.body.pupil_id, relationshipLabel]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.family_pupil.linked", "family_pupil", item.family_pupil_link_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/family-guardians", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["family_id", "guardian_user_id"],
        properties: {
          family_id: { type: "string", pattern: UUID_PATTERN },
          guardian_user_id: { type: "string", pattern: "^[A-Za-z0-9_-]{8,128}$" },
          relationship_label: { type: "string", minLength: 1, maxLength: 40 }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "families", "family_id", request.body.family_id, "Семья");
      await requireAssignableAccount(client, request.body.guardian_user_id, "parent");
      const relationshipLabel = request.body.relationship_label === undefined ? "parent" : request.body.relationship_label.trim();
      if (!relationshipLabel) throw new SchoolAccessError(400, "INVALID_RELATIONSHIP", "Укажите тип родственной связи.");
      const result = await client.query(
        "INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label) " +
        "VALUES ($1, $2, $3) ON CONFLICT DO NOTHING " +
        "RETURNING guardian_link_id, family_id, guardian_user_id, relationship_label, created_at",
        [request.body.family_id, request.body.guardian_user_id, relationshipLabel]
      );
      if (!result.rowCount) throw new SchoolAccessError(409, "DUPLICATE_RELATIONSHIP", "Эта учётная запись уже связана с семьёй.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.family_guardian.linked", "family_guardian", item.guardian_link_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/group-trainer-assignments", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["group_id", "trainer_user_id"],
        properties: {
          group_id: { type: "string", pattern: UUID_PATTERN },
          trainer_user_id: { type: "string", pattern: "^[A-Za-z0-9_-]{8,128}$" }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "training_groups", "group_id", request.body.group_id, "Группа");
      await requireAssignableAccount(client, request.body.trainer_user_id, "trainer");
      const result = await client.query(
        "INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id) " +
        "VALUES ($1, $2) ON CONFLICT DO NOTHING " +
        "RETURNING trainer_assignment_id, group_id, trainer_user_id, created_at",
        [request.body.group_id, request.body.trainer_user_id]
      );
      if (!result.rowCount) throw new SchoolAccessError(409, "DUPLICATE_RELATIONSHIP", "Этот тренер уже назначен в группу.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group_trainer_assignment.linked", "group_trainer_assignment", item.trainer_assignment_id, request.id);
      return reply.code(201).send({ item });
    })
  );

  app.post("/api/v1/admin/student-identities", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["user_id", "pupil_id"],
        properties: {
          user_id: { type: "string", pattern: "^[A-Za-z0-9_-]{8,128}$" },
          pupil_id: { type: "string", pattern: UUID_PATTERN }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      await requireActiveRow(client, "pupils", "pupil_id", request.body.pupil_id, "Ученик");
      await requireAssignableAccount(client, request.body.user_id, "student");
      const result = await client.query(
        "INSERT INTO school.student_identity_links (user_id, pupil_id) " +
        "VALUES ($1, $2) ON CONFLICT DO NOTHING " +
        "RETURNING student_link_id, user_id, pupil_id, created_at",
        [request.body.user_id, request.body.pupil_id]
      );
      if (!result.rowCount) throw new SchoolAccessError(409, "DUPLICATE_RELATIONSHIP", "У этой учётной записи уже есть активная связь с учеником.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.student_identity.linked", "student_identity", item.student_link_id, request.id);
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
      const groupName = request.body.group_name.trim();
      if (groupName.length < 2) throw new SchoolAccessError(400, "INVALID_NAME", "Название группы слишком короткое.");
      const result = await client.query(
        "INSERT INTO school.training_groups (group_name, status) VALUES ($1, COALESCE($2, 'active')) " +
        "RETURNING group_id, group_name, status, created_at",
        [groupName, request.body.status || null]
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
          status: { type: "string", enum: ["active", "paused"] },
          starts_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          ends_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          reason: { type: "string", maxLength: 240 }
        }
      }
    }
  }, async (request, reply) => {
    try {
      return await withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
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
        "RETURNING group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at, created_at",
        [request.body.group_id, request.body.pupil_id, request.body.status || null, request.body.starts_on || null, request.body.ends_on || null]
      );
      const item = result.rows[0];
      const startsOn = dateOnlyFromDatabase(item.starts_on);
      const endsOn = dateOnlyFromDatabase(item.ends_on);
      await appendMembershipLifecycleEvent(client, {
        membershipId: item.group_membership_id,
        eventType: "created",
        newStatus: item.status,
        newStartsOn: startsOn,
        newEndsOn: endsOn,
        effectiveOn: startsOn || todayInMoscow(),
        reason: request.body.reason?.trim() || null,
        actorUserId: identity.id,
        requestId: request.id
      });
      await appendSchoolAdminAudit(client, identity, "school.group_membership.created", "group_membership", item.group_membership_id, request.id);
      return reply.code(201).send({ item });
      });
    } catch (error) {
      if (error?.code === "23505" && error?.constraint === "group_memberships_current_unique_idx") {
        throw new SchoolAccessError(409, "MEMBERSHIP_ALREADY_CURRENT", "Для этого ученика в группе уже есть активный или приостановленный абонемент.");
      }
      throw error;
    }
  });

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


  app.patch("/api/v1/admin/families/:familyId", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["familyId"],
        properties: { familyId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          family_label: { type: "string", minLength: 2, maxLength: 80 },
          status: { type: "string", enum: ["active", "archived"] }
        }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const label = request.body.family_label === undefined ? null : request.body.family_label.trim();
      if (label !== null && label.length < 2) throw new SchoolAccessError(400, "INVALID_LABEL", "Название семьи слишком короткое.");
      const result = await client.query(
        "UPDATE school.families SET family_label = COALESCE($1, family_label), status = COALESCE($2, status) " +
        "WHERE family_id = $3 RETURNING family_id, family_label, status, created_at",
        [label, request.body.status || null, request.params.familyId]
      );
      if (!result.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Семья не найдена.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.family.updated", "family", item.family_id, request.id);
      return { item };
    })
  );

  app.patch("/api/v1/admin/pupils/:pupilId", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["pupilId"],
        properties: { pupilId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          display_name: { type: "string", minLength: 2, maxLength: 120 },
          status: { type: "string", enum: ["active", "paused", "archived"] }
        }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const name = request.body.display_name === undefined ? null : request.body.display_name.trim();
      if (name !== null && name.length < 2) throw new SchoolAccessError(400, "INVALID_NAME", "Имя ученика слишком короткое.");
      const result = await client.query(
        "UPDATE school.pupils SET display_name = COALESCE($1, display_name), status = COALESCE($2, status) " +
        "WHERE pupil_id = $3 RETURNING pupil_id, display_name, status, created_at",
        [name, request.body.status || null, request.params.pupilId]
      );
      if (!result.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Ученик не найден.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.pupil.updated", "pupil", item.pupil_id, request.id);
      return { item };
    })
  );

  app.patch("/api/v1/admin/groups/:groupId", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["groupId"],
        properties: { groupId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          group_name: { type: "string", minLength: 2, maxLength: 100 },
          status: { type: "string", enum: ["active", "paused", "archived"] }
        }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const name = request.body.group_name === undefined ? null : request.body.group_name.trim();
      if (name !== null && name.length < 2) throw new SchoolAccessError(400, "INVALID_NAME", "Название группы слишком короткое.");
      const result = await client.query(
        "UPDATE school.training_groups SET group_name = COALESCE($1, group_name), status = COALESCE($2, status) " +
        "WHERE group_id = $3 RETURNING group_id, group_name, status, created_at",
        [name, request.body.status || null, request.params.groupId]
      );
      if (!result.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Группа не найдена.");
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group.updated", "group", item.group_id, request.id);
      return { item };
    })
  );

  app.patch("/api/v1/admin/group-memberships/:membershipId", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["membershipId"],
        properties: { membershipId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          status: { type: "string", enum: ["active", "paused", "completed", "cancelled"] },
          starts_on: { type: ["string", "null"], pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          ends_on: { type: ["string", "null"], pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          effective_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          reason: { type: "string", maxLength: 240 }
        }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const current = await client.query(
        "SELECT group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at " +
        "FROM school.group_memberships WHERE group_membership_id = $1 FOR UPDATE",
        [request.params.membershipId]
      );
      if (!current.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Членство не найдено.");
      const before = current.rows[0];
      if (["completed", "cancelled"].includes(before.status)) {
        throw new SchoolAccessError(409, "MEMBERSHIP_TERMINAL", "Завершённое или отменённое членство нельзя изменить. Создайте новое через продление.");
      }
      const startsOn = request.body.starts_on === undefined
        ? dateOnlyFromDatabase(before.starts_on)
        : request.body.starts_on;
      const endsOn = request.body.ends_on === undefined
        ? dateOnlyFromDatabase(before.ends_on)
        : request.body.ends_on;
      const nextStatus = request.body.status || before.status;
      if (!["active", "paused"].includes(before.status) ||
          !({ active: ["active", "paused", "completed", "cancelled"], paused: ["paused", "active", "completed", "cancelled"] }[before.status] || []).includes(nextStatus)) {
        throw new SchoolAccessError(409, "INVALID_MEMBERSHIP_TRANSITION", "Недопустимый переход состояния членства.");
      }
      if ((startsOn && !isValidDateOnly(startsOn)) || (endsOn && !isValidDateOnly(endsOn))) {
        throw new SchoolAccessError(400, "INVALID_DATE", "Укажите существующую дату в формате ГГГГ-ММ-ДД.");
      }
      if (startsOn && endsOn && endsOn < startsOn) {
        throw new SchoolAccessError(400, "INVALID_DATE_RANGE", "Дата окончания раньше даты начала.");
      }
      if (["active", "paused"].includes(nextStatus) && endsOn && endsOn < todayInMoscow()) {
        throw new SchoolAccessError(409, "MEMBERSHIP_EXPIRED", "Истёкшее членство нельзя возобновить или оставить действующим. Продлите его или завершите/отмените.");
      }
      const oldStartsOn = dateOnlyFromDatabase(before.starts_on);
      const oldEndsOn = dateOnlyFromDatabase(before.ends_on);
      const changedDates = startsOn !== oldStartsOn || endsOn !== oldEndsOn;
      const changedStatus = nextStatus !== before.status;
      if (!changedDates && !changedStatus) {
        throw new SchoolAccessError(400, "NO_MEMBERSHIP_CHANGE", "Нет изменений для сохранения.");
      }
      const effectiveOn = request.body.effective_on || todayInMoscow();
      if (!isValidDateOnly(effectiveOn)) {
        throw new SchoolAccessError(400, "INVALID_EFFECTIVE_DATE", "Укажите корректную дату вступления изменения в силу.");
      }
      const result = await client.query(
        "UPDATE school.group_memberships SET status = $1, starts_on = $2, ends_on = $3, " +
        "cancelled_at = CASE WHEN $1 = 'cancelled' THEN COALESCE(cancelled_at, now()) ELSE cancelled_at END " +
        "WHERE group_membership_id = $4 " +
        "RETURNING group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at",
        [nextStatus, startsOn, endsOn, request.params.membershipId]
      );
      const item = result.rows[0];
      const eventType = changedStatus
        ? ({ paused: "paused", active: "resumed", completed: "completed", cancelled: "cancelled" }[nextStatus])
        : "date_adjusted";
      await appendMembershipLifecycleEvent(client, {
        membershipId: item.group_membership_id,
        eventType,
        oldStatus: before.status,
        newStatus: item.status,
        oldStartsOn,
        newStartsOn: dateOnlyFromDatabase(item.starts_on),
        oldEndsOn,
        newEndsOn: dateOnlyFromDatabase(item.ends_on),
        effectiveOn,
        reason: request.body.reason?.trim() || null,
        actorUserId: identity.id,
        requestId: request.id
      });
      await appendSchoolAdminAudit(client, identity, "school.group_membership." + eventType, "group_membership", item.group_membership_id, request.id);
      return { item };
    })
  );

  app.post("/api/v1/admin/group-memberships/:membershipId/renew", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["membershipId"],
        properties: { membershipId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false,
        required: ["starts_on", "ends_on"],
        properties: {
          starts_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          ends_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          effective_on: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}$" },
          reason: { type: "string", maxLength: 240 }
        }
      }
    }
  }, async (request, reply) => {
    try {
      return await withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const startsOn = request.body.starts_on;
      const endsOn = request.body.ends_on;
      if (!isValidDateOnly(startsOn) || !isValidDateOnly(endsOn)) {
        throw new SchoolAccessError(400, "INVALID_DATE", "Укажите существующую дату в формате ГГГГ-ММ-ДД.");
      }
      if (endsOn < startsOn) {
        throw new SchoolAccessError(400, "INVALID_DATE_RANGE", "Дата окончания раньше даты начала.");
      }
      const current = await client.query(
        "SELECT group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at " +
        "FROM school.group_memberships WHERE group_membership_id = $1 FOR UPDATE",
        [request.params.membershipId]
      );
      if (!current.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Членство не найдено.");
      const before = current.rows[0];
      const oldStartsOn = dateOnlyFromDatabase(before.starts_on);
      const oldEndsOn = dateOnlyFromDatabase(before.ends_on);
      const expired = ["active", "paused"].includes(before.status) && oldEndsOn !== null && oldEndsOn < todayInMoscow();
      if (!["completed", "cancelled"].includes(before.status) && !expired) {
        throw new SchoolAccessError(409, "MEMBERSHIP_NOT_RENEWABLE", "Продлить можно только завершённое, отменённое или истёкшее членство. Приостановленное сначала возобновите или завершите.");
      }
      await requireActiveRow(client, "training_groups", "group_id", before.group_id, "Группа");
      await requireActiveRow(client, "pupils", "pupil_id", before.pupil_id, "Ученик");

      let oldFinalStatus = before.status;
      if (expired) {
        oldFinalStatus = "completed";
        await client.query(
          "UPDATE school.group_memberships SET status = 'completed' " +
          "WHERE group_membership_id = $1 AND status IN ('active', 'paused')",
          [before.group_membership_id]
        );
        await appendMembershipLifecycleEvent(client, {
          membershipId: before.group_membership_id,
          eventType: "expired",
          oldStatus: before.status,
          newStatus: "completed",
          oldStartsOn,
          newStartsOn: oldStartsOn,
          oldEndsOn,
          newEndsOn: oldEndsOn,
          effectiveOn: addDaysToDateOnly(oldEndsOn, 1),
          reason: request.body.reason?.trim() || "Срок членства истёк перед продлением",
          actorUserId: identity.id,
          requestId: request.id
        });
        await appendSchoolAdminAudit(client, identity, "school.group_membership.expired", "group_membership", before.group_membership_id, request.id);
      }

      const created = await client.query(
        "INSERT INTO school.group_memberships (group_id, pupil_id, status, starts_on, ends_on) " +
        "VALUES ($1, $2, 'active', $3, $4) " +
        "RETURNING group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at, created_at",
        [before.group_id, before.pupil_id, startsOn, endsOn]
      );
      const item = created.rows[0];
      const effectiveOn = request.body.effective_on || startsOn;
      if (!isValidDateOnly(effectiveOn)) {
        throw new SchoolAccessError(400, "INVALID_EFFECTIVE_DATE", "Укажите корректную дату вступления продления в силу.");
      }
      await appendMembershipLifecycleEvent(client, {
        membershipId: before.group_membership_id,
        eventType: "renewed",
        oldStatus: before.status,
        newStatus: oldFinalStatus,
        oldStartsOn,
        newStartsOn: oldStartsOn,
        oldEndsOn,
        newEndsOn: oldEndsOn,
        effectiveOn,
        relatedMembershipId: item.group_membership_id,
        reason: request.body.reason?.trim() || null,
        actorUserId: identity.id,
        requestId: request.id
      });
      await appendMembershipLifecycleEvent(client, {
        membershipId: item.group_membership_id,
        eventType: "created",
        newStatus: "active",
        newStartsOn: startsOn,
        newEndsOn: endsOn,
        effectiveOn: startsOn,
        relatedMembershipId: before.group_membership_id,
        reason: request.body.reason?.trim() || null,
        actorUserId: identity.id,
        requestId: request.id
      });
      await appendSchoolAdminAudit(client, identity, "school.group_membership.renewed", "group_membership", before.group_membership_id, request.id);
      await appendSchoolAdminAudit(client, identity, "school.group_membership.created", "group_membership", item.group_membership_id, request.id);
      return reply.code(201).send({ item, renewed_from_membership_id: before.group_membership_id });
      });
    } catch (error) {
      if (error?.code === "23505" && error?.constraint === "group_memberships_current_unique_idx") {
        throw new SchoolAccessError(409, "MEMBERSHIP_ALREADY_CURRENT", "Для этого ученика в группе уже есть активный или приостановленный абонемент.");
      }
      throw error;
    }
  });

  app.get("/api/v1/admin/membership-ledger/reconciliation", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) {
        throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав для финансовой сверки.");
      }
      const result = await client.query(
        "SELECT gm.group_membership_id, gm.group_id, g.group_name, gm.pupil_id, p.display_name, " +
        "gm.status, CASE WHEN gm.status IN ('active', 'paused') AND gm.ends_on IS NOT NULL " +
        "AND gm.ends_on < (now() AT TIME ZONE 'Europe/Moscow')::date THEN 'expired' ELSE gm.status END AS effective_status, " +
        "gm.starts_on, gm.ends_on, lp.currency, COALESCE(lp.entry_count, 0) AS entry_count, " +
        "lp.charges_minor, lp.payments_minor, lp.credits_minor, lp.refunds_minor, lp.adjustments_minor, " +
        "lp.reversal_effect_minor, lp.unclassified_adjustments_minor, lp.unclassified_adjustment_count, " +
        "lp.candidate_balance_minor, lp.balance_basis, COALESCE(lp.needs_review, false) AS needs_review " +
        "FROM school.group_memberships gm " +
        "JOIN school.training_groups g ON g.group_id = gm.group_id " +
        "JOIN school.pupils p ON p.pupil_id = gm.pupil_id " +
        "LEFT JOIN school.membership_ledger_projection lp ON lp.membership_id = gm.group_membership_id " +
        "ORDER BY gm.ends_on NULLS LAST, g.group_name, p.display_name, lp.currency LIMIT 500"
      );
      return {
        items: result.rows,
        balance_note: "PROVISIONAL ONLY: charge/refund increase the candidate balance; payment/credit reduce it; adjustments and their reversals are excluded from the candidate balance and shown as gross unclassified movements for review. Results are grouped by currency and are not a confirmed amount due."
      };
    })
  );

  app.patch("/api/v1/admin/group-sessions/:sessionId", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["sessionId"],
        properties: { sessionId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: {
        type: "object", additionalProperties: false, minProperties: 1,
        properties: {
          starts_at: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" },
          ends_at: { type: "string", pattern: "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$" },
          location_label: { type: ["string", "null"], maxLength: 120 },
          status: { type: "string", enum: ["scheduled", "cancelled", "completed"] }
        }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав.");
      const current = await client.query(
        "SELECT starts_at, ends_at, location_label FROM school.group_sessions WHERE session_id = $1 FOR UPDATE",
        [request.params.sessionId]
      );
      if (!current.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Занятие не найдено.");
      const startsAt = request.body.starts_at || isoTimestampWithOffset(current.rows[0].starts_at);
      const endsAt = request.body.ends_at || isoTimestampWithOffset(current.rows[0].ends_at);
      if (!isValidIsoDateTimeWithOffset(startsAt) || !isValidIsoDateTimeWithOffset(endsAt) ||
          Date.parse(endsAt) <= Date.parse(startsAt)) {
        throw new SchoolAccessError(400, "INVALID_SESSION_TIME", "Проверьте начало и окончание занятия.");
      }
      const location = request.body.location_label === undefined ? current.rows[0].location_label : request.body.location_label;
      const result = await client.query(
        "UPDATE school.group_sessions SET starts_at = $1, ends_at = $2, location_label = $3, status = COALESCE($4, status) " +
        "WHERE session_id = $5 RETURNING session_id, group_id, starts_at, ends_at, location_label, status",
        [startsAt, endsAt, location, request.body.status || null, request.params.sessionId]
      );
      const item = result.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.group_session.updated", "group_session", item.session_id, request.id);
      return { item };
    })
  );

  registerAdminRevokeRoute(app, {
    path: "/api/v1/admin/family-pupils/:linkId/revoke",
    paramName: "linkId",
    table: "family_pupils",
    idColumn: "family_pupil_link_id",
    resourceType: "family_pupil",
    action: "school.family_pupil.revoked"
  }, { dbPool, authInstance });
  registerAdminRevokeRoute(app, {
    path: "/api/v1/admin/family-guardians/:linkId/revoke",
    paramName: "linkId",
    table: "family_guardians",
    idColumn: "guardian_link_id",
    resourceType: "family_guardian",
    action: "school.family_guardian.revoked"
  }, { dbPool, authInstance });
  registerAdminRevokeRoute(app, {
    path: "/api/v1/admin/group-trainer-assignments/:assignmentId/revoke",
    paramName: "assignmentId",
    table: "group_trainer_assignments",
    idColumn: "trainer_assignment_id",
    resourceType: "group_trainer_assignment",
    action: "school.group_trainer_assignment.revoked"
  }, { dbPool, authInstance });
  registerAdminRevokeRoute(app, {
    path: "/api/v1/admin/student-identities/:linkId/revoke",
    paramName: "linkId",
    table: "student_identity_links",
    idColumn: "student_link_id",
    resourceType: "student_identity",
    action: "school.student_identity.revoked"
  }, { dbPool, authInstance });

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
        "gm.status AS membership_status, CASE WHEN gm.status IN ('active', 'paused') AND gm.ends_on IS NOT NULL " +
        "AND gm.ends_on < (now() AT TIME ZONE 'Europe/Moscow')::date THEN 'expired' ELSE gm.status END AS effective_membership_status, " +
        "gm.starts_on, gm.ends_on " +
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
        "SELECT session_id, group_id, starts_at, ends_at, location_label, status, capacity " +
        "FROM school.group_sessions ORDER BY starts_at DESC LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/group-memberships", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT gm.group_membership_id, gm.group_id, gm.pupil_id, " +
        "g.group_name, p.display_name, gm.status, CASE WHEN gm.status IN ('active', 'paused') AND gm.ends_on IS NOT NULL " +
        "AND gm.ends_on < (now() AT TIME ZONE 'Europe/Moscow')::date THEN 'expired' ELSE gm.status END AS effective_status, " +
        "gm.starts_on, gm.ends_on " +
        "FROM school.group_memberships gm " +
        "JOIN school.training_groups g ON g.group_id = gm.group_id " +
        "JOIN school.pupils p ON p.pupil_id = gm.pupil_id " +
        "ORDER BY g.group_name, p.display_name LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/group-memberships/:membershipId/events", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["membershipId"],
        properties: { membershipId: { type: "string", pattern: UUID_PATTERN } }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      const canSeeAdminDetails = roles.some((role) => ["owner", "admin"].includes(role));
      const adminColumns = canSeeAdminDetails ? ", reason, actor_user_id, request_id" : "";
      const result = await client.query(
        "SELECT membership_event_id, membership_id, event_type, old_status, new_status, " +
        "old_starts_on, new_starts_on, old_ends_on, new_ends_on, effective_on, related_membership_id, created_at" +
        adminColumns + " FROM school.membership_lifecycle_events WHERE membership_id = $1 " +
        "ORDER BY created_at DESC LIMIT 100",
        [request.params.membershipId]
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/family-pupils", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT fp.family_pupil_link_id, fp.family_id, f.family_label, fp.pupil_id, " +
        "p.display_name, fp.relationship_label, fp.created_at " +
        "FROM school.family_pupils fp " +
        "JOIN school.families f ON f.family_id = fp.family_id " +
        "JOIN school.pupils p ON p.pupil_id = fp.pupil_id " +
        "WHERE fp.revoked_at IS NULL ORDER BY f.family_label, p.display_name LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/family-guardians", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT fg.guardian_link_id, fg.family_id, f.family_label, fg.guardian_user_id, " +
        "fg.relationship_label, fg.created_at " +
        "FROM school.family_guardians fg " +
        "JOIN school.families f ON f.family_id = fg.family_id " +
        "WHERE fg.revoked_at IS NULL ORDER BY f.family_label, fg.guardian_user_id LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/group-trainer-assignments", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT gta.trainer_assignment_id, gta.group_id, g.group_name, " +
        "gta.trainer_user_id, gta.created_at " +
        "FROM school.group_trainer_assignments gta " +
        "JOIN school.training_groups g ON g.group_id = gta.group_id " +
        "WHERE gta.revoked_at IS NULL ORDER BY g.group_name, gta.trainer_user_id LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/me/student-identities", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT sil.student_link_id, sil.user_id, sil.pupil_id, p.display_name, sil.created_at " +
        "FROM school.student_identity_links sil " +
        "JOIN school.pupils p ON p.pupil_id = sil.pupil_id " +
        "WHERE sil.revoked_at IS NULL ORDER BY p.display_name, sil.user_id LIMIT 100"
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
        "SELECT gs.session_id, gs.status FROM school.group_sessions gs " +
        "JOIN school.group_memberships gm ON gm.group_id = gs.group_id " +
        "WHERE gs.session_id = $1 AND gm.pupil_id = $2 AND gm.status = 'active' LIMIT 1",
        [request.body.session_id, request.body.pupil_id]
      );
      if (!target.rowCount) {
        throw new SchoolAccessError(404, "NOT_FOUND", "Участник или занятие не найдены в доступной группе.");
      }
      if (target.rows[0].status === "cancelled" && !canManageSchoolRecords(roles)) {
        throw new SchoolAccessError(409, "SESSION_CANCELLED", "Тренер не может изменять посещаемость отменённого занятия.");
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

  app.get("/api/v1/admin/invitations", async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) {
        throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав для просмотра приглашений.");
      }
      const result = await client.query(
        "SELECT invitation_id, email, role, target_type, target_id, created_by_user_id, " +
        "created_at, expires_at, accepted_at, accepted_by_user_id, revoked_at, " +
        "CASE WHEN accepted_at IS NOT NULL THEN 'accepted' " +
        "WHEN revoked_at IS NOT NULL THEN 'revoked' " +
        "WHEN expires_at <= now() THEN 'expired' ELSE 'pending' END AS status " +
        "FROM school.user_invitations ORDER BY created_at DESC LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.post("/api/v1/admin/invitations", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["email", "role"],
        properties: {
          email: { type: "string", minLength: 5, maxLength: 254 },
          role: { type: "string", enum: ["owner", "admin", "trainer", "parent", "student"] },
          target_id: { type: "string", pattern: UUID_PATTERN },
          expires_in_hours: { type: "integer", minimum: 1, maximum: 168 }
        }
      }
    }
  }, async (request, reply) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) {
        throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав для создания приглашения.");
      }
      const email = request.body.email.trim().toLowerCase();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        throw new SchoolAccessError(400, "INVALID_EMAIL", "Проверьте адрес электронной почты.");
      }
      const role = request.body.role;
      if ((role === "owner" || role === "admin") && !roles.includes("owner")) {
        throw new SchoolAccessError(403, "OWNER_APPROVAL_REQUIRED", "Приглашение owner/admin может создать только действующий owner.");
      }

      let targetType = "school";
      let targetId = null;
      if (role === "parent") {
        targetType = "family";
        targetId = request.body.target_id;
        if (!targetId) throw new SchoolAccessError(400, "TARGET_REQUIRED", "Для родителя требуется семья.");
        await requireActiveRow(client, "families", "family_id", targetId, "Семья");
      } else if (role === "trainer") {
        targetType = "group";
        targetId = request.body.target_id;
        if (!targetId) throw new SchoolAccessError(400, "TARGET_REQUIRED", "Для тренера требуется группа.");
        await requireActiveRow(client, "training_groups", "group_id", targetId, "Группа");
      } else if (role === "student") {
        targetType = "pupil";
        targetId = request.body.target_id;
        if (!targetId) throw new SchoolAccessError(400, "TARGET_REQUIRED", "Для ученика требуется ученик.");
        await requireActiveRow(client, "pupils", "pupil_id", targetId, "Ученик");
      } else if (request.body.target_id) {
        throw new SchoolAccessError(400, "UNEXPECTED_TARGET", "Для школьной роли связь с объектом не задаётся.");
      }

      const account = await client.query(
        "SELECT school.has_active_auth_email($1) AS allowed",
        [email]
      );
      if (!account.rows[0]?.allowed) {
        throw new SchoolAccessError(404, "ACCOUNT_NOT_FOUND", "Активная учётная запись с таким e-mail не найдена.");
      }

      await client.query(
        "SELECT pg_advisory_xact_lock(hashtext($1))",
        [email + ":" + role + ":" + targetType + ":" + (targetId || "school")]
      );
      const duplicate = await client.query(
        "SELECT invitation_id FROM school.user_invitations " +
        "WHERE lower(email) = $1 AND role = $2 AND target_type = $3 " +
        "AND target_id IS NOT DISTINCT FROM $4::uuid " +
        "AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > now() LIMIT 1",
        [email, role, targetType, targetId]
      );
      if (duplicate.rowCount) {
        throw new SchoolAccessError(409, "INVITATION_ALREADY_PENDING", "Для этой учётной записи уже есть действующее приглашение.");
      }

      const token = randomBytes(32).toString("base64url");
      const tokenHash = createHash("sha256").update(token).digest("hex");
      const expiresInHours = request.body.expires_in_hours || 168;
      const expiresAt = new Date(Date.now() + expiresInHours * 60 * 60 * 1000).toISOString();
      const created = await client.query(
        "INSERT INTO school.user_invitations " +
        "(email, role, target_type, target_id, token_hash, created_by_user_id, expires_at) " +
        "VALUES ($1, $2, $3, $4, $5, $6, $7) " +
        "RETURNING invitation_id, email, role, target_type, target_id, expires_at, created_at",
        [email, role, targetType, targetId, tokenHash, identity.id, expiresAt]
      );
      const item = created.rows[0];
      await appendSchoolAdminAudit(client, identity, "school.invitation.created", "user_invitation", item.invitation_id, request.id);
      // The raw token is returned once. Only its SHA-256 hash is stored; no email is sent.
      return reply.code(201).send({ item, token, delivery: "NOT_SENT_MANUAL_SECURE_HANDOFF_REQUIRED" });
    })
  );

  app.patch("/api/v1/admin/invitations/:invitationId/revoke", {
    schema: {
      params: {
        type: "object",
        additionalProperties: false,
        required: ["invitationId"],
        properties: { invitationId: { type: "string", pattern: UUID_PATTERN } }
      },
      body: { type: "object", additionalProperties: false, maxProperties: 0 }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!canManageSchoolRecords(roles)) {
        throw new SchoolAccessError(403, "FORBIDDEN", "Недостаточно прав для отзыва приглашения.");
      }
      const revoked = await client.query(
        "UPDATE school.user_invitations SET revoked_at = now() " +
        "WHERE invitation_id = $1 AND accepted_at IS NULL AND revoked_at IS NULL " +
        "RETURNING invitation_id",
        [request.params.invitationId]
      );
      if (!revoked.rowCount) throw new SchoolAccessError(404, "NOT_FOUND", "Действующее приглашение не найдено.");
      await appendSchoolAdminAudit(client, identity, "school.invitation.revoked", "user_invitation", request.params.invitationId, request.id);
      return { revoked: true };
    })
  );

  app.post("/api/v1/invitations/accept", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["token"],
        properties: { token: { type: "string", pattern: "^[A-Za-z0-9_-]{43}$" } }
      }
    }
  }, async (request) =>
    withSchoolIdentity(request, dbPool, authInstance, async (client, identity) => {
      const tokenHash = createHash("sha256").update(request.body.token).digest("hex");
      try {
        const accepted = await client.query(
          "SELECT invitation_id, role FROM school.accept_user_invitation($1, $2, $3, $4)",
          [tokenHash, identity.id, identity.email, request.id]
        );
        if (!accepted.rowCount) throw new SchoolAccessError(400, "INVITATION_INVALID", "Приглашение недействительно или уже использовано.");
        return { accepted: true, invitation_id: accepted.rows[0].invitation_id, role: accepted.rows[0].role };
      } catch (error) {
        if (error.code === "22023" || error.code === "42501") {
          throw new SchoolAccessError(400, "INVITATION_INVALID", "Приглашение недействительно, истекло, отозвано или не соответствует этой учётной записи.");
        }
        if (error.code === "23505") {
          throw new SchoolAccessError(409, "ROLE_ALREADY_ASSIGNED", "Для этой учётной записи такая роль или связь уже активна.");
        }
        throw error;
      }
    })
  );

  await registerBookingLedgerRoutes(app, { dbPool, authInstance });

  return app;
}
