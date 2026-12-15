import { fromNodeHeaders } from "better-auth/node";
import { withIdentityTransaction } from "./db.mjs";

class BookingLedgerError extends Error {
  constructor(statusCode, code, message) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

const UUID = "^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$";
const ISO_WITH_OFFSET = "^[0-9]{4}-[0-9]{2}-[0-9]{2}T([01][0-9]|2[0-3]):[0-5][0-9]:[0-5][0-9](\\.[0-9]{1,6})?(Z|[+-]([01][0-9]|2[0-3]):[0-5][0-9])$";

async function withIdentity(request, dbPool, authInstance, callback) {
  if (!authInstance) throw new BookingLedgerError(401, "AUTH_REQUIRED", "Требуется вход.");
  const session = await authInstance.api.getSession({ headers: fromNodeHeaders(request.headers) });
  if (!session?.user?.id) throw new BookingLedgerError(401, "AUTH_REQUIRED", "Требуется вход.");
  const identity = { id: String(session.user.id) };
  return withIdentityTransaction(dbPool, identity.id, request.id, async (client) => {
    const result = await client.query(
      "SELECT role FROM school.user_role_assignments WHERE user_id = $1 AND scope_type = 'school' AND revoked_at IS NULL ORDER BY role",
      [identity.id]
    );
    const roles = result.rows.map((row) => row.role);
    return callback(client, identity, roles);
  });
}

const isAdmin = (roles) => roles.includes("owner") || roles.includes("admin");

async function audit(client, identity, action, resourceType, resourceId, requestId) {
  await client.query(
    "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) VALUES ($1, $2, $3, $4, $5, 'success')",
    [identity.id, action, resourceType, resourceId, requestId]
  );
}

async function enqueueNotification(client, { recipientUserId, eventKey, aggregateId, requestId }) {
  const idempotencyKey = [requestId, eventKey, aggregateId, recipientUserId].join(":");
  await client.query(
    "INSERT INTO school.notification_outbox " +
    "(recipient_user_id, event_key, aggregate_type, aggregate_id, idempotency_key) " +
    "VALUES ($1, $2, 'session_booking', $3, $4) ON CONFLICT (idempotency_key) DO NOTHING",
    [recipientUserId, eventKey, aggregateId, idempotencyKey]
  );
}

function registerSchema(app) {
  app.addSchema({
    $id: "bookingLedgerUuid",
    type: "string",
    pattern: UUID
  });
}

export async function registerBookingLedgerRoutes(app, { dbPool, authInstance }) {
  registerSchema(app);

  app.get("/api/v1/me/session-bookings", async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, identity) => {
      const result = await client.query(
        "SELECT sb.session_booking_id, sb.session_id, sb.pupil_id, sb.membership_id, sb.status, sb.created_at, sb.confirmed_at, sb.cancelled_at, " +
        "(sb.requested_by_user_id = $1) AS can_cancel, gs.starts_at, gs.ends_at, gs.status AS session_status, gs.capacity, g.group_name, p.display_name " +
        "FROM school.session_bookings sb " +
        "JOIN school.group_sessions gs ON gs.session_id = sb.session_id " +
        "JOIN school.training_groups g ON g.group_id = gs.group_id " +
        "JOIN school.pupils p ON p.pupil_id = sb.pupil_id " +
        "WHERE true ORDER BY gs.starts_at DESC LIMIT 200",
        [identity.id]
      );
      return { items: result.rows };
    })
  );

  app.post("/api/v1/me/session-bookings", {
    schema: {
      body: {
        type: "object",
        additionalProperties: false,
        required: ["session_id", "pupil_id", "idempotency_key"],
        properties: {
          session_id: { type: "string", pattern: UUID },
          pupil_id: { type: "string", pattern: UUID },
          idempotency_key: { type: "string", pattern: UUID }
        }
      }
    }
  }, async (request, reply) =>
    withIdentity(request, dbPool, authInstance, async (client, identity) => {
      let result;
      try {
        result = await client.query(
        "INSERT INTO school.session_bookings " +
        "(session_id, pupil_id, membership_id, status, requested_by_user_id, idempotency_key) " +
        "SELECT gs.session_id, gm.pupil_id, gm.group_membership_id, 'requested', $3, $4 " +
        "FROM school.group_sessions gs " +
        "JOIN school.group_memberships gm ON gm.group_id = gs.group_id AND gm.pupil_id = $2 " +
        "WHERE gs.session_id = $1 AND gs.status = 'scheduled' AND gm.status = 'active' " +
        "AND (gm.starts_on IS NULL OR gm.starts_on <= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date) " +
        "AND (gm.ends_on IS NULL OR gm.ends_on >= (gs.starts_at AT TIME ZONE 'Europe/Moscow')::date) " +
        "ORDER BY gm.created_at DESC LIMIT 1 " +
        "ON CONFLICT (idempotency_key) DO NOTHING " +
        "RETURNING session_booking_id, session_id, pupil_id, membership_id, status, created_at",
        [request.body.session_id, request.body.pupil_id, identity.id, request.body.idempotency_key]
        );
      } catch (error) {
        if (error?.code === "23505") throw new BookingLedgerError(409, "DUPLICATE_BOOKING", "Для этого ученика уже существует активная запись на занятие.");
        throw error;
      }
      if (!result.rowCount) {
        const duplicate = await client.query(
          "SELECT session_booking_id, session_id, pupil_id, status FROM school.session_bookings WHERE idempotency_key = $1",
          [request.body.idempotency_key]
        );
        if (duplicate.rowCount) {
          const existing = duplicate.rows[0];
          if (existing.session_id !== request.body.session_id || existing.pupil_id !== request.body.pupil_id) {
            throw new BookingLedgerError(409, "IDEMPOTENCY_CONFLICT", "Ключ уже использован для другой записи.");
          }
          return { item: existing, duplicate: true };
        }
        throw new BookingLedgerError(409, "MEMBERSHIP_INACTIVE", "Нет действующего абонемента для выбранного ученика и занятия либо запись недоступна.");
      }
      const item = result.rows[0];
      await audit(client, identity, "session_booking.requested", "session_booking", item.session_booking_id, request.id);
      await enqueueNotification(client, {
        recipientUserId: identity.id,
        eventKey: "session_booking.requested",
        aggregateId: item.session_booking_id,
        requestId: request.id
      });
      return reply.code(201).send({ item, duplicate: false });
    })
  );

  app.post("/api/v1/me/session-bookings/:bookingId/cancel", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["bookingId"],
        properties: { bookingId: { type: "string", pattern: UUID } }
      },
      body: { type: "object", additionalProperties: false, maxProperties: 0 }
    }
  }, async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, identity) => {
      const result = await client.query(
        "UPDATE school.session_bookings SET status = 'cancelled', cancelled_at = now(), updated_at = now() " +
        "WHERE session_booking_id = $1 AND requested_by_user_id = $2 AND status IN ('requested', 'confirmed') " +
        "RETURNING session_booking_id",
        [request.params.bookingId, identity.id]
      );
      if (!result.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Активная запись не найдена или недоступна.");
      await audit(client, identity, "session_booking.cancelled", "session_booking", result.rows[0].session_booking_id, request.id);
      await enqueueNotification(client, {
        recipientUserId: identity.id,
        eventKey: "session_booking.cancelled",
        aggregateId: result.rows[0].session_booking_id,
        requestId: request.id
      });
      return { cancelled: true };
    })
  );

  app.get("/api/v1/admin/notifications/outbox", async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, _identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "SELECT notification_id, recipient_user_id, event_key, aggregate_type, aggregate_id, " +
        "status, attempt_count, available_at, last_error_code, created_at, sent_at " +
        "FROM school.notification_outbox ORDER BY created_at DESC LIMIT 100"
      );
      return { items: result.rows };
    })
  );

  app.get("/api/v1/admin/sessions/:sessionId/bookings", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["sessionId"],
        properties: { sessionId: { type: "string", pattern: UUID } }
      }
    }
  }, async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, _identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Недостаточно прав.");
      const result = await client.query(
        "SELECT sb.session_booking_id, sb.pupil_id, p.display_name, sb.status, sb.created_at, sb.confirmed_at " +
        "FROM school.session_bookings sb JOIN school.pupils p ON p.pupil_id = sb.pupil_id " +
        "WHERE sb.session_id = $1 ORDER BY sb.created_at",
        [request.params.sessionId]
      );
      return { items: result.rows };
    })
  );

  app.post("/api/v1/admin/session-bookings/:bookingId/confirm", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["bookingId"],
        properties: { bookingId: { type: "string", pattern: UUID } }
      },
      body: { type: "object", additionalProperties: false, maxProperties: 0 }
    }
  }, async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Подтверждать запись может только администратор школы.");
      const lookup = await client.query(
        "SELECT session_id FROM school.session_bookings WHERE session_booking_id = $1",
        [request.params.bookingId]
      );
      if (!lookup.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Заявка не найдена.");
      const session = await client.query(
        "SELECT session_id, status, capacity FROM school.group_sessions WHERE session_id = $1 FOR UPDATE",
        [lookup.rows[0].session_id]
      );
      if (!session.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Занятие не найдено.");
      if (session.rows[0].status !== "scheduled") throw new BookingLedgerError(409, "SESSION_CANCELLED", "Нельзя подтвердить запись на отменённое или завершённое занятие.");
      const booking = await client.query(
        "SELECT sb.session_booking_id, sb.status, sb.requested_by_user_id, gm.status AS membership_status, gm.starts_on::text AS starts_on, gm.ends_on::text AS ends_on, " +
        "((gs.starts_at AT TIME ZONE 'Europe/Moscow')::date)::text AS session_date " +
        "FROM school.session_bookings sb " +
        "JOIN school.group_sessions gs ON gs.session_id = sb.session_id " +
        "JOIN school.group_memberships gm ON gm.group_membership_id = sb.membership_id " +
        "AND gm.pupil_id = sb.pupil_id AND gm.group_id = gs.group_id " +
        "WHERE sb.session_booking_id = $1",
        [request.params.bookingId]
      );
      if (!booking.rowCount || booking.rows[0].status !== "requested") {
        throw new BookingLedgerError(409, "DUPLICATE_BOOKING", "Заявка уже обработана или недоступна.");
      }
      const current = booking.rows[0];
      const sessionDate = String(current.session_date).slice(0, 10);
      const startsOn = current.starts_on ? String(current.starts_on).slice(0, 10) : null;
      const endsOn = current.ends_on ? String(current.ends_on).slice(0, 10) : null;
      if (current.membership_status !== "active" ||
          (startsOn && startsOn > sessionDate) ||
          (endsOn && endsOn < sessionDate)) {
        throw new BookingLedgerError(409, "MEMBERSHIP_INACTIVE", "Абонемент больше не действует на дату занятия.");
      }
      const count = await client.query(
        "SELECT count(*)::integer AS confirmed_count FROM school.session_bookings " +
        "WHERE session_id = $1 AND status IN ('confirmed', 'attended', 'no_show')",
        [session.rows[0].session_id]
      );
      const confirmed = count.rows[0].confirmed_count;
      if (session.rows[0].capacity !== null && confirmed >= session.rows[0].capacity) {
        throw new BookingLedgerError(409, "SESSION_FULL", "Свободных мест на занятии больше нет.");
      }
      const saved = await client.query(
        "UPDATE school.session_bookings SET status = 'confirmed', confirmed_at = now(), updated_at = now() " +
        "WHERE session_booking_id = $1 AND status = 'requested' RETURNING session_booking_id, status, confirmed_at",
        [request.params.bookingId]
      );
      if (!saved.rowCount) throw new BookingLedgerError(409, "DUPLICATE_BOOKING", "Заявка уже обработана.");
      await audit(client, identity, "session_booking.confirmed", "session_booking", saved.rows[0].session_booking_id, request.id);
      await enqueueNotification(client, {
        recipientUserId: current.requested_by_user_id,
        eventKey: "session_booking.confirmed",
        aggregateId: saved.rows[0].session_booking_id,
        requestId: request.id
      });
      return { item: saved.rows[0], confirmed_count: confirmed + 1, capacity: session.rows[0].capacity };
    })
  );

  app.post("/api/v1/admin/session-bookings/:bookingId/cancel", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["bookingId"],
        properties: { bookingId: { type: "string", pattern: UUID } }
      },
      body: { type: "object", additionalProperties: false, maxProperties: 0 }
    }
  }, async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Отменять чужие записи может только администратор школы.");
      const result = await client.query(
        "UPDATE school.session_bookings SET status = 'cancelled', cancelled_at = now(), updated_at = now() " +
        "WHERE session_booking_id = $1 AND status IN ('requested', 'confirmed', 'waitlisted') RETURNING session_booking_id",
        [request.params.bookingId]
      );
      if (!result.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Активная запись не найдена.");
      await audit(client, identity, "session_booking.admin_cancelled", "session_booking", result.rows[0].session_booking_id, request.id);
      return { cancelled: true };
    })
  );

  app.patch("/api/v1/admin/group-sessions/:sessionId/capacity", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["sessionId"],
        properties: { sessionId: { type: "string", pattern: UUID } }
      },
      body: {
        type: "object", additionalProperties: false, required: ["capacity"],
        properties: { capacity: { anyOf: [{ type: "integer", minimum: 1 }, { type: "null" }] } }
      }
    }
  }, async (request) =>
    withIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Недостаточно прав.");
      const session = await client.query(
        "SELECT session_id FROM school.group_sessions WHERE session_id = $1 FOR UPDATE",
        [request.params.sessionId]
      );
      if (!session.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Занятие не найдено.");
      const count = await client.query(
        "SELECT count(*)::integer AS confirmed_count FROM school.session_bookings " +
        "WHERE session_id = $1 AND status IN ('confirmed', 'attended', 'no_show')",
        [request.params.sessionId]
      );
      if (request.body.capacity !== null && request.body.capacity < count.rows[0].confirmed_count) {
        throw new BookingLedgerError(409, "CAPACITY_BELOW_CONFIRMED", "Вместимость не может быть меньше числа уже подтверждённых записей.");
      }
      const saved = await client.query(
        "UPDATE school.group_sessions SET capacity = $1 WHERE session_id = $2 RETURNING session_id, capacity",
        [request.body.capacity, request.params.sessionId]
      );
      await audit(client, identity, "session.capacity_changed", "group_session", request.params.sessionId, request.id);
      return { item: saved.rows[0] };
    })
  );

  app.get("/api/v1/me/membership-ledger", async (request) =>
    withIdentity(request, dbPool, authInstance, async (client) => {
      const result = await client.query(
        "SELECT ledger_entry_id, membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, " +
        "external_reference, reverses_entry_id, description, created_at " +
        "FROM school.membership_ledger_entries ORDER BY effective_at DESC LIMIT 300"
      );
      return { items: result.rows };
    })
  );

  app.post("/api/v1/admin/membership-ledger-entries", {
    schema: {
      body: {
        type: "object", additionalProperties: false,
        required: ["membership_id", "pupil_id", "entry_type", "amount_minor", "currency", "effective_at", "idempotency_key"],
        properties: {
          membership_id: { type: "string", pattern: UUID },
          pupil_id: { type: "string", pattern: UUID },
          entry_type: { type: "string", enum: ["charge", "payment", "credit", "refund", "adjustment"] },
          amount_minor: { type: "integer", minimum: 1, maximum: 9007199254740991 },
          currency: { type: "string", pattern: "^[A-Z]{3}$" },
          effective_at: { type: "string", pattern: ISO_WITH_OFFSET },
          external_reference: { type: "string", maxLength: 160 },
          description: { type: "string", maxLength: 240 },
          idempotency_key: { type: "string", pattern: UUID }
        }
      }
    }
  }, async (request, reply) =>
    withIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Финансовые записи может добавлять только администратор школы.");
      let result;
      await client.query("SAVEPOINT membership_ledger_idempotency_insert");
      try {
        result = await client.query(
          "INSERT INTO school.membership_ledger_entries " +
          "(membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, external_reference, idempotency_key, description, created_by_user_id) " +
          "VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) " +
          "RETURNING ledger_entry_id, membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, created_at",
          [request.body.membership_id, request.body.pupil_id, request.body.entry_type, request.body.amount_minor, request.body.currency, request.body.effective_at, request.body.external_reference || null, request.body.idempotency_key, request.body.description?.trim() || null, identity.id]
        );
        await client.query("RELEASE SAVEPOINT membership_ledger_idempotency_insert");
      } catch (error) {
        await client.query("ROLLBACK TO SAVEPOINT membership_ledger_idempotency_insert");
        await client.query("RELEASE SAVEPOINT membership_ledger_idempotency_insert");
        if (error?.code !== "23505" || error?.constraint !== "membership_ledger_entries_idempotency_key_key") throw error;
        // Avoid ON CONFLICT on the private idempotency column: runtime intentionally
        // has no SELECT privilege on that column. Resolve the collision through the
        // administrator-checked SECURITY DEFINER lookup instead.
        const existing = await client.query(
          "SELECT ledger_entry_id, membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, external_reference, description FROM school.admin_membership_ledger_lookup(NULL, $1, NULL)",
          [request.body.idempotency_key]
        );
        if (!existing.rowCount) throw new BookingLedgerError(409, "IDEMPOTENCY_CONFLICT", "Ключ идемпотентности уже использован.");
        const row = existing.rows[0];
        const sameEffectiveAt = new Date(row.effective_at).getTime() === new Date(request.body.effective_at).getTime();
        const expectedExternalReference = request.body.external_reference || null;
        const expectedDescription = request.body.description?.trim() || null;
        if (row.membership_id !== request.body.membership_id || row.pupil_id !== request.body.pupil_id ||
            row.entry_type !== request.body.entry_type || Number(row.amount_minor) !== request.body.amount_minor ||
            row.currency.trim() !== request.body.currency || !sameEffectiveAt ||
            (row.external_reference || null) !== expectedExternalReference ||
            (row.description || null) !== expectedDescription) {
          throw new BookingLedgerError(409, "IDEMPOTENCY_CONFLICT", "Ключ уже использован для другой финансовой операции.");
        }
        return { item: row, duplicate: true };
      }
      await audit(client, identity, "membership_ledger.entry_created", "membership_ledger", result.rows[0].ledger_entry_id, request.id);
      return reply.code(201).send({ item: result.rows[0], duplicate: false });
    })
  );

  app.post("/api/v1/admin/membership-ledger-entries/:entryId/reverse", {
    schema: {
      params: {
        type: "object", additionalProperties: false, required: ["entryId"],
        properties: { entryId: { type: "string", pattern: UUID } }
      },
      body: {
        type: "object", additionalProperties: false,
        required: ["idempotency_key", "effective_at"],
        properties: {
          effective_at: { type: "string", pattern: ISO_WITH_OFFSET },
          description: { type: "string", maxLength: 240 },
          idempotency_key: { type: "string", pattern: UUID }
        }
      }
    }
  }, async (request, reply) =>
    withIdentity(request, dbPool, authInstance, async (client, identity, roles) => {
      if (!isAdmin(roles)) throw new BookingLedgerError(403, "FORBIDDEN", "Недостаточно прав.");
      // The ledger is append-only and runtime has no UPDATE privilege, so a row lock
      // requiring UPDATE would be denied. Serialize reversals with a transaction advisory
      // lock while the unique reversal index remains the database-level final guard.
      await client.query(
        "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
        [request.params.entryId]
      );
      const original = await client.query(
        "SELECT ledger_entry_id, membership_id, pupil_id, amount_minor, currency, entry_type " +
        "FROM school.admin_membership_ledger_lookup($1, NULL, NULL)",
        [request.params.entryId]
      );
      if (!original.rowCount) throw new BookingLedgerError(404, "NOT_FOUND", "Финансовая запись не найдена.");
      if (original.rows[0].entry_type === "reversal") throw new BookingLedgerError(409, "LEDGER_IMMUTABLE", "Нельзя повторно сторнировать сторно.");
      const key = request.body.idempotency_key;
      const row = original.rows[0];
      const prior = await client.query(
        "SELECT ledger_entry_id, reverses_entry_id, amount_minor, currency, effective_at, description FROM school.admin_membership_ledger_lookup(NULL, $1, NULL)",
        [key]
      );
      if (prior.rowCount) {
        const priorReversal = prior.rows[0];
        const sameEffectiveAt = new Date(priorReversal.effective_at).getTime() === new Date(request.body.effective_at).getTime();
        const expectedDescription = request.body.description?.trim() || "Компенсирующая запись";
        if (priorReversal.reverses_entry_id !== row.ledger_entry_id ||
            !sameEffectiveAt || priorReversal.description !== expectedDescription) {
          throw new BookingLedgerError(409, "IDEMPOTENCY_CONFLICT", "Ключ уже использован для другой финансовой операции.");
        }
        return { item: priorReversal, duplicate: true };
      }
      const alreadyReversed = await client.query(
        "SELECT ledger_entry_id FROM school.admin_membership_ledger_lookup(NULL, NULL, $1)",
        [row.ledger_entry_id]
      );
      if (alreadyReversed.rowCount) throw new BookingLedgerError(409, "LEDGER_ALREADY_REVERSED", "Для этой операции уже существует сторно.");
      let reversed;
      try {
        reversed = await client.query(
        "INSERT INTO school.membership_ledger_entries " +
        "(membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, idempotency_key, reverses_entry_id, description, created_by_user_id) " +
        "VALUES ($1, $2, 'reversal', $3, $4, $5::timestamptz, $6, $7, $8, $9) "+
        "RETURNING ledger_entry_id, reverses_entry_id, amount_minor, currency, effective_at, created_at",
        [row.membership_id, row.pupil_id, row.amount_minor, row.currency, request.body.effective_at || null, key, row.ledger_entry_id, request.body.description?.trim() || "Компенсирующая запись", identity.id]
        );
      } catch (error) {
        if (error?.code === "23505" && error?.constraint === "membership_ledger_single_reversal_idx") {
          throw new BookingLedgerError(409, "LEDGER_ALREADY_REVERSED", "Для этой операции уже существует сторно.");
        }
        if (error?.code === "23505" && error?.constraint === "membership_ledger_entries_idempotency_key_key") {
          throw new BookingLedgerError(409, "IDEMPOTENCY_CONFLICT", "Ключ уже использован для другой финансовой операции.");
        }
        throw error;
      }
      await audit(client, identity, "membership_ledger.entry_reversed", "membership_ledger", reversed.rows[0].ledger_entry_id, request.id);
      return reply.code(201).send({ item: reversed.rows[0], duplicate: false });
    })
  );
}
