import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildApp } from "../src/server.mjs";
import { setIdentityContext } from "../src/db.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";
const { Pool } = pg;

test("PostgreSQL booking capacity serializes concurrent confirmations and ledger remains append-only", {
  skip: !enabled,
  timeout: 60_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must use school_runtime");
  assert.ok(process.env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL must use school_owner");
  const options = { max: 4, connectionTimeoutMillis: 5_000, statement_timeout: 10_000 };
  const ownerPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...options });
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...options });
  const ownerId = "synthetic-pass8-owner-" + randomUUID();
  const outsiderId = "synthetic-pass8-outsider-" + randomUUID();
  const trainerId = "synthetic-pass8-trainer-" + randomUUID();
  const parentId = "synthetic-pass8-parent-" + randomUUID();
  const studentId = "synthetic-pass62-student-" + randomUUID();
  let app;
  let outsiderApp;
  let ledgerEntryId;
  try {
    await ownerPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES ($1, 'owner', 'school', 'pass8-ci'), ($2, 'student', 'school', 'pass8-ci'), ($3, 'trainer', 'school', 'pass8-ci'), ($4, 'parent', 'school', 'pass8-ci'), ($5, 'student', 'school', 'pass62-ci')",
      [ownerId, outsiderId, trainerId, parentId, studentId]
    );
    const authInstance = { api: { async getSession() {
      return { user: { id: ownerId, name: "Synthetic Pass 8 owner", email: "pass8@example.invalid" } };
    } } };
    app = await buildApp({ dbPool: runtimePool, authInstance, enableRateLimit: false });

    const groupResponse = await app.inject({ method: "POST", url: "/api/v1/admin/groups", payload: { group_name: "Pass 8 concurrency fixture" } });
    assert.equal(groupResponse.statusCode, 201, groupResponse.body);
    const groupId = groupResponse.json().item.group_id;

    const pupilIds = [];
    const membershipIds = [];
    for (const label of ["A", "B"]) {
      const pupilResponse = await app.inject({ method: "POST", url: "/api/v1/admin/pupils", payload: { display_name: "Synthetic Pass 8 " + label } });
      assert.equal(pupilResponse.statusCode, 201, pupilResponse.body);
      const pupilId = pupilResponse.json().item.pupil_id;
      pupilIds.push(pupilId);
      const membershipResponse = await app.inject({
        method: "POST", url: "/api/v1/admin/group-memberships",
        payload: { group_id: groupId, pupil_id: pupilId, status: "active", starts_on: "2026-12-01", ends_on: "2027-12-31" }
      });
      assert.equal(membershipResponse.statusCode, 201, membershipResponse.body);
      membershipIds.push(membershipResponse.json().item.group_membership_id);
    }

    // A real family relation exists for pupil A; unrelated identities must not inherit access.
    const familyId = randomUUID();
    await ownerPool.query(
      "INSERT INTO school.families (family_id, family_label, status) VALUES ($1, 'Synthetic Pass 60 privacy family', 'active')",
      [familyId]
    );
    await ownerPool.query(
      "INSERT INTO school.family_pupils (family_id, pupil_id, relationship_label) VALUES ($1, $2, 'child')",
      [familyId, pupilIds[0]]
    );
    await ownerPool.query(
      "INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label) VALUES ($1, $2, 'parent')",
      [familyId, parentId]
    );
    await ownerPool.query(
      "INSERT INTO school.student_identity_links (user_id, pupil_id) VALUES ($1, $2)",
      [studentId, pupilIds[1]]
    );

    const trainerAssignment = await app.inject({
      method: "POST", url: "/api/v1/admin/group-trainer-assignments",
      payload: { group_id: groupId, trainer_user_id: trainerId }
    });
    assert.equal(trainerAssignment.statusCode, 201, trainerAssignment.body);

    const sessionResponse = await app.inject({
      method: "POST", url: "/api/v1/admin/group-sessions",
      payload: { group_id: groupId, starts_at: "2027-01-01T10:00:00+03:00", ends_at: "2027-01-01T11:00:00+03:00" }
    });
    assert.equal(sessionResponse.statusCode, 201, sessionResponse.body);
    const sessionId = sessionResponse.json().item.session_id;
    const capacityResponse = await app.inject({
      method: "PATCH", url: "/api/v1/admin/group-sessions/" + sessionId + "/capacity",
      payload: { capacity: 1 }
    });
    assert.equal(capacityResponse.statusCode, 200, capacityResponse.body);

    const bookingIds = [];
    for (const pupilId of pupilIds) {
      const response = await app.inject({
        method: "POST", url: "/api/v1/me/session-bookings",
        payload: { session_id: sessionId, pupil_id: pupilId, idempotency_key: randomUUID() }
      });
      assert.equal(response.statusCode, 201, response.body);
      bookingIds.push(response.json().item.session_booking_id);
    }

    const visibleBookingCount = async (userId) => {
      const client = await runtimePool.connect();
      try {
        await client.query("BEGIN");
        await setIdentityContext(client, userId, randomUUID());
        const visible = await client.query(
          "SELECT session_booking_id FROM school.session_bookings WHERE session_id = $1",
          [sessionId]
        );
        await client.query("COMMIT");
        return visible.rowCount;
      } catch (error) {
        try { await client.query("ROLLBACK"); } catch {}
        throw error;
      } finally {
        client.release();
      }
    };
    assert.equal(await visibleBookingCount(parentId), 1,
      "a linked guardian may see only the pupil in their family");
    assert.equal(await visibleBookingCount(studentId), 1,
      "a directly linked student identity may see only its own pupil booking");
    assert.equal(await visibleBookingCount(trainerId), 2,
      "an assigned trainer may see bookings for pupils in the assigned group");
    assert.equal(await visibleBookingCount(outsiderId), 0,
      "an unrelated authenticated user must not read bookings just because the pupil has a family link");

    // RLS must also prevent an unrelated authenticated user from creating
    // a booking for a pupil merely because that pupil belongs to some family.
    const unauthorizedInsertClient = await runtimePool.connect();
    try {
      await unauthorizedInsertClient.query("BEGIN");
      await setIdentityContext(unauthorizedInsertClient, outsiderId, randomUUID());
      await unauthorizedInsertClient.query("SAVEPOINT unauthorized_booking_insert");
      await assert.rejects(
        unauthorizedInsertClient.query(
          "INSERT INTO school.session_bookings " +
          "(session_id, pupil_id, membership_id, status, requested_by_user_id, idempotency_key) " +
          "VALUES ($1, $2, $3, 'requested', $4, $5)",
          [sessionId, pupilIds[0], membershipIds[0], outsiderId, randomUUID()]
        ),
        (error) => error.code === "42501",
        "an unrelated authenticated user must not create a booking for another family's pupil"
      );
      await unauthorizedInsertClient.query("ROLLBACK TO SAVEPOINT unauthorized_booking_insert");
      await unauthorizedInsertClient.query("COMMIT");
    } catch (error) {
      try { await unauthorizedInsertClient.query("ROLLBACK"); } catch { /* Preserve originating failure. */ }
      throw error;
    } finally {
      unauthorizedInsertClient.release();
    }

    // Revoke each relationship at the database layer and prove the booking RLS
    // policy removes access immediately, without relying on route-level filtering.
    await ownerPool.query(
      "UPDATE school.family_guardians SET revoked_at = now() WHERE family_id = $1 AND guardian_user_id = $2",
      [familyId, parentId]
    );
    assert.equal(await visibleBookingCount(parentId), 0,
      "revoked guardian must immediately lose booking visibility");
    await ownerPool.query(
      "UPDATE school.family_guardians SET revoked_at = NULL WHERE family_id = $1 AND guardian_user_id = $2",
      [familyId, parentId]
    );

    await ownerPool.query(
      "UPDATE school.family_pupils SET revoked_at = now() WHERE family_id = $1 AND pupil_id = $2",
      [familyId, pupilIds[0]]
    );
    assert.equal(await visibleBookingCount(parentId), 0,
      "revoked family-pupil link must immediately remove guardian booking visibility");
    await ownerPool.query(
      "UPDATE school.family_pupils SET revoked_at = NULL WHERE family_id = $1 AND pupil_id = $2",
      [familyId, pupilIds[0]]
    );

    await ownerPool.query(
      "UPDATE school.group_trainer_assignments SET revoked_at = now() WHERE group_id = $1 AND trainer_user_id = $2",
      [groupId, trainerId]
    );
    assert.equal(await visibleBookingCount(trainerId), 0,
      "revoked trainer assignment must immediately remove booking visibility");
    await ownerPool.query(
      "UPDATE school.group_trainer_assignments SET revoked_at = NULL WHERE group_id = $1 AND trainer_user_id = $2",
      [groupId, trainerId]
    );

    await ownerPool.query(
      "UPDATE school.student_identity_links SET revoked_at = now() WHERE user_id = $1 AND pupil_id = $2",
      [studentId, pupilIds[1]]
    );
    assert.equal(await visibleBookingCount(studentId), 0,
      "revoked student identity link must immediately remove booking visibility");
    await ownerPool.query(
      "UPDATE school.student_identity_links SET revoked_at = NULL WHERE user_id = $1 AND pupil_id = $2",
      [studentId, pupilIds[1]]
    );

    const confirmations = await Promise.all(bookingIds.map((id) =>
      app.inject({ method: "POST", url: "/api/v1/admin/session-bookings/" + id + "/confirm", payload: {} })
    ));
    const requestedEvents = await ownerPool.query(
      "SELECT count(*)::int AS total FROM school.notification_outbox " +
      "WHERE aggregate_id = ANY($1::uuid[]) AND event_key = 'session_booking.requested'",
      [bookingIds]
    );
    assert.equal(requestedEvents.rows[0].total, 2, "each new booking must enqueue one idempotent request event");
    const successCount = confirmations.filter((response) => response.statusCode === 200).length;
    const fullCount = confirmations.filter((response) =>
      response.statusCode === 409 && response.json().error.code === "SESSION_FULL"
    ).length;
    assert.equal(successCount, 1, "exactly one confirmation may consume the only seat; responses=" + JSON.stringify(confirmations.map((response) => ({ status: response.statusCode, body: response.body }))));
    assert.equal(fullCount, 1, "the competing confirmation must receive SESSION_FULL");

    const unconfirmedId = bookingIds[confirmations.findIndex((response) => response.statusCode === 409)];
    const cancelled = await app.inject({
      method: "POST",
      url: "/api/v1/me/session-bookings/" + unconfirmedId + "/cancel",
      payload: {}
    });
    assert.equal(cancelled.statusCode, 200, cancelled.body);

    // A non-admin identity must not cancel another user's confirmed booking.
    outsiderApp = await buildApp({
      dbPool: runtimePool,
      authInstance: { api: { async getSession() {
        return { user: { id: outsiderId, name: "Synthetic non-admin", email: "outsider@example.invalid" } };
      } } },
      enableRateLimit: false
    });
    const confirmedId = bookingIds[confirmations.findIndex((response) => response.statusCode === 200)];
    const deniedAdminCancel = await outsiderApp.inject({
      method: "POST",
      url: "/api/v1/admin/session-bookings/" + confirmedId + "/cancel",
      payload: {}
    });
    assert.equal(deniedAdminCancel.statusCode, 403, deniedAdminCancel.body);

    // The owner may cancel the confirmed booking; status and audit event must
    // be committed together under the same signed identity transaction.
    const adminCancelled = await app.inject({
      method: "POST",
      url: "/api/v1/admin/session-bookings/" + confirmedId + "/cancel",
      payload: {}
    });
    assert.equal(adminCancelled.statusCode, 200, adminCancelled.body);
    assert.equal(adminCancelled.json().cancelled, true);

    const adminAuditClient = await runtimePool.connect();
    try {
      await adminAuditClient.query("BEGIN");
      await setIdentityContext(adminAuditClient, ownerId, randomUUID());
      const adminAudit = await adminAuditClient.query(
        "SELECT actor_user_id, action, resource_type, resource_id, outcome " +
        "FROM school.audit_events WHERE resource_id = $1 AND action = 'session_booking.admin_cancelled'",
        [confirmedId]
      );
      assert.equal(adminAudit.rowCount, 1, "admin cancellation must append exactly one audit event");
      assert.equal(adminAudit.rows[0].actor_user_id, ownerId);
      assert.equal(adminAudit.rows[0].action, "session_booking.admin_cancelled");
      assert.equal(adminAudit.rows[0].resource_type, "session_booking");
      assert.equal(adminAudit.rows[0].resource_id, confirmedId);
      assert.equal(adminAudit.rows[0].outcome, "success");
      const adminCancelledBooking = await adminAuditClient.query(
        "SELECT status, cancelled_at FROM school.session_bookings WHERE session_booking_id = $1",
        [confirmedId]
      );
      assert.equal(adminCancelledBooking.rows[0].status, "cancelled");
      assert.ok(adminCancelledBooking.rows[0].cancelled_at);
      await adminAuditClient.query("COMMIT");
    } catch (error) {
      try { await adminAuditClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      adminAuditClient.release();
    }

    const outboxRows = await ownerPool.query(
      "SELECT event_key, recipient_user_id, aggregate_id FROM school.notification_outbox " +
      "WHERE aggregate_id = ANY($1::uuid[]) ORDER BY event_key",
      [bookingIds]
    );
    assert.equal(outboxRows.rows.filter((row) => row.event_key === "session_booking.requested").length, 2);
    assert.equal(outboxRows.rows.filter((row) => row.event_key === "session_booking.confirmed").length, 1);
    assert.equal(outboxRows.rows.filter((row) => row.event_key === "session_booking.cancelled").length, 1);
    assert.ok(outboxRows.rows.every((row) => row.recipient_user_id === ownerId),
      "outbox must address only the authenticated account, not store an email address");

    const outboxColumns = await ownerPool.query(
      "SELECT column_name FROM information_schema.columns " +
      "WHERE table_schema = 'school' AND table_name = 'notification_outbox'"
    );
    const outboxColumnNames = outboxColumns.rows.map((row) => row.column_name);
    for (const forbidden of ["recipient_email", "message_body", "payload", "token", "reset_url"]) {
      assert.equal(outboxColumnNames.includes(forbidden), false, "outbox must not store " + forbidden);
    }

    const outboxClient = await runtimePool.connect();
    try {
      await outboxClient.query("BEGIN");
      await setIdentityContext(outboxClient, outsiderId, randomUUID());
      const hiddenOutbox = await outboxClient.query(
        "SELECT notification_id FROM school.notification_outbox WHERE aggregate_id = ANY($1::uuid[])",
        [bookingIds]
      );
      assert.equal(hiddenOutbox.rowCount, 0, "unrelated user must not read another account's notification outbox");
      await outboxClient.query("COMMIT");
    } catch (error) {
      try { await outboxClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      outboxClient.release();
    }

    const adminOutbox = await app.inject({ method: "GET", url: "/api/v1/admin/notifications/outbox" });
    assert.equal(adminOutbox.statusCode, 200, adminOutbox.body);
    assert.ok(adminOutbox.json().items.some((row) => row.event_key === "session_booking.confirmed"));

    const ledgerPayload = {
      membership_id: membershipIds[0], pupil_id: pupilIds[0], entry_type: "payment",
      amount_minor: 12500, currency: "RUB", effective_at: "2027-01-01T12:00:00+03:00",
      external_reference: "synthetic-reference-1",
      idempotency_key: randomUUID(), description: "Synthetic CI ledger row"
    };
    const ledgerCreates = await Promise.all([1, 2].map(() => app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries", payload: ledgerPayload
    })));
    assert.equal(ledgerCreates.filter((response) => response.statusCode === 201).length, 1,
      "concurrent identical ledger writes must create one row; responses=" + JSON.stringify(ledgerCreates.map((response) => ({ status: response.statusCode, body: response.body }))));
    const duplicateLedger = ledgerCreates.find((response) => response.statusCode === 200);
    assert.equal(duplicateLedger?.json().duplicate, true);
    ledgerEntryId = ledgerCreates.find((response) => response.statusCode === 201).json().item.ledger_entry_id;
    const conflictingLedgerReplay = await app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries",
      payload: { ...ledgerPayload, amount_minor: 12501 }
    });
    assert.equal(conflictingLedgerReplay.statusCode, 409);
    assert.equal(conflictingLedgerReplay.json().error.code, "IDEMPOTENCY_CONFLICT");

    const secondLedgerPayload = {
      membership_id: membershipIds[1], pupil_id: pupilIds[1], entry_type: "charge",
      amount_minor: 4000, currency: "RUB", effective_at: "2027-01-01T12:00:00+03:00",
      idempotency_key: randomUUID(), description: "Synthetic reversal race A"
    };
    const thirdLedgerPayload = {
      membership_id: membershipIds[1], pupil_id: pupilIds[1], entry_type: "credit",
      amount_minor: 1500, currency: "RUB", effective_at: "2027-01-01T12:00:00+03:00",
      idempotency_key: randomUUID(), description: "Synthetic reversal race B"
    };
    const [secondLedger, thirdLedger] = await Promise.all([secondLedgerPayload, thirdLedgerPayload].map((payload) =>
      app.inject({ method: "POST", url: "/api/v1/admin/membership-ledger-entries", payload })
    ));
    assert.equal(secondLedger.statusCode, 201, secondLedger.body);
    assert.equal(thirdLedger.statusCode, 201, thirdLedger.body);
    const secondLedgerId = secondLedger.json().item.ledger_entry_id;
    const thirdLedgerId = thirdLedger.json().item.ledger_entry_id;

    const sameSourceKey = randomUUID();
    const sameSourceReversalPayload = {
      idempotency_key: sameSourceKey,
      effective_at: "2027-01-02T12:00:00+03:00",
      description: "Synthetic reversal replay"
    };
    const sameSourceReversals = await Promise.all([1, 2].map(() => app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + ledgerEntryId + "/reverse",
      payload: sameSourceReversalPayload
    })));
    assert.equal(sameSourceReversals.filter((response) => response.statusCode === 201).length, 1,
      "same-source concurrent reversal with one key must append once");
    const duplicateReversal = sameSourceReversals.find((response) => response.statusCode === 200);
    assert.equal(duplicateReversal?.json().duplicate, true);
    const mismatchedReversalTime = await app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + ledgerEntryId + "/reverse",
      payload: { ...sameSourceReversalPayload, effective_at: "2027-01-03T12:00:00+03:00" }
    });
    assert.equal(mismatchedReversalTime.statusCode, 409);
    assert.equal(mismatchedReversalTime.json().error.code, "IDEMPOTENCY_CONFLICT");
    const mismatchedReversalDescription = await app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + ledgerEntryId + "/reverse",
      payload: { ...sameSourceReversalPayload, description: "Different reversal" }
    });
    assert.equal(mismatchedReversalDescription.statusCode, 409);
    assert.equal(mismatchedReversalDescription.json().error.code, "IDEMPOTENCY_CONFLICT");

    const sharedReversalKey = randomUUID();
    const crossSourceReversals = await Promise.all([
      app.inject({ method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + secondLedgerId + "/reverse", payload: { idempotency_key: sharedReversalKey, effective_at: "2027-01-02T12:00:00+03:00" } }),
      app.inject({ method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + thirdLedgerId + "/reverse", payload: { idempotency_key: sharedReversalKey, effective_at: "2027-01-02T12:00:00+03:00" } })
    ]);
    assert.equal(crossSourceReversals.filter((response) => response.statusCode === 201).length, 1,
      "one idempotency key cannot reverse two different source entries");
    const crossSourceConflict = crossSourceReversals.find((response) => response.statusCode === 409);
    assert.equal(crossSourceConflict?.json().error.code, "IDEMPOTENCY_CONFLICT");

    const secondReversalKey = randomUUID();
    const alreadyReversed = await app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries/" + ledgerEntryId + "/reverse",
      payload: { idempotency_key: secondReversalKey, effective_at: "2027-01-04T12:00:00+03:00" }
    });
    assert.equal(alreadyReversed.statusCode, 409);
    assert.equal(alreadyReversed.json().error.code, "LEDGER_ALREADY_REVERSED");

    // Database-level reversal invariants must hold even when a caller bypasses the HTTP route.
    const integrityClient = await runtimePool.connect();
    try {
      await integrityClient.query("BEGIN");
      await setIdentityContext(integrityClient, ownerId, randomUUID());
      const reversalLookup = await integrityClient.query(
        "SELECT ledger_entry_id FROM school.membership_ledger_entries WHERE reverses_entry_id = $1",
        [ledgerEntryId]
      );
      assert.equal(reversalLookup.rowCount, 1);
      const reversalId = reversalLookup.rows[0].ledger_entry_id;

      const assertRejectedByIntegrityTrigger = async (savepoint, values, description) => {
        await integrityClient.query("SAVEPOINT " + savepoint);
        await assert.rejects(
          integrityClient.query(
            "INSERT INTO school.membership_ledger_entries " +
            "(membership_id, pupil_id, entry_type, amount_minor, currency, effective_at, idempotency_key, reverses_entry_id, description, created_by_user_id) " +
            "VALUES ($1, $2, 'reversal', $3, $4, now(), $5, $6, $7, $8)",
            values
          ),
          (error) => {
            assert.equal(error.code, "23514", description + " must be rejected as a check violation");
            assert.equal(error.constraint, "membership_ledger_reversal_integrity");
            return true;
          }
        );
        await integrityClient.query("ROLLBACK TO SAVEPOINT " + savepoint);
        await integrityClient.query("RELEASE SAVEPOINT " + savepoint);
      };

      await assertRejectedByIntegrityTrigger(
        "ledger_wrong_membership_pupil",
        [membershipIds[1], pupilIds[1], 12500, "RUB", randomUUID(), ledgerEntryId, "wrong membership and pupil", ownerId],
        "A reversal with a different membership and pupil"
      );
      await assertRejectedByIntegrityTrigger(
        "ledger_wrong_amount",
        [membershipIds[0], pupilIds[0], 12501, "RUB", randomUUID(), ledgerEntryId, "wrong amount", ownerId],
        "A reversal with a different amount"
      );
      await assertRejectedByIntegrityTrigger(
        "ledger_wrong_currency",
        [membershipIds[0], pupilIds[0], 12500, "USD", randomUUID(), ledgerEntryId, "wrong currency", ownerId],
        "A reversal with a different currency"
      );
      await assertRejectedByIntegrityTrigger(
        "ledger_reverse_reversal",
        [membershipIds[0], pupilIds[0], 12500, "RUB", randomUUID(), reversalId, "reverse a reversal", ownerId],
        "A reversal targeting another reversal"
      );
      await integrityClient.query("COMMIT");
    } catch (error) {
      try { await integrityClient.query("ROLLBACK"); } catch { /* Preserve the original assertion/DB error. */ }
      throw error;
    } finally {
      integrityClient.release();
    }

    // The ledger enforces FORCE ROW LEVEL SECURITY, including for its table owner.
    // Verify through the runtime role with the synthetic owner identity instead of
    // querying through the migration connection, which intentionally has no read policy.
    const ledgerCheckClient = await runtimePool.connect();
    try {
      await ledgerCheckClient.query("BEGIN");
      await setIdentityContext(ledgerCheckClient, ownerId, randomUUID());
      const ledgerKeyCount = await ledgerCheckClient.query(
        "SELECT count(*)::integer AS total FROM school.admin_membership_ledger_lookup(NULL, $1, NULL)",
        [ledgerPayload.idempotency_key]
      );
      const ledgerReversalCount = await ledgerCheckClient.query(
        "SELECT count(*)::integer AS total FROM school.admin_membership_ledger_lookup(NULL, NULL, $1)",
        [ledgerEntryId]
      );
      assert.equal(ledgerKeyCount.rows[0].total, 1);
      assert.equal(ledgerReversalCount.rows[0].total, 1);
      await assert.rejects(
        ledgerCheckClient.query("SELECT idempotency_key FROM school.membership_ledger_entries WHERE ledger_entry_id = $1", [ledgerEntryId]),
        (error) => error.code === "42501",
        "Runtime must not directly read ledger idempotency keys"
      );
      await ledgerCheckClient.query("COMMIT");
    } catch (error) {
      await ledgerCheckClient.query("ROLLBACK");
      throw error;
    } finally {
      ledgerCheckClient.release();
    }

    const client = await runtimePool.connect();
    try {
      await client.query("BEGIN");
      await setIdentityContext(client, ownerId, randomUUID());
      const confirmed = await client.query(
        "SELECT count(*)::integer AS total FROM school.session_bookings WHERE session_id = $1 AND status = 'confirmed'",
        [sessionId]
      );
      assert.equal(confirmed.rows[0].total, 1);
      await client.query("SAVEPOINT ledger_update_denied");
      await assert.rejects(
        client.query("UPDATE school.membership_ledger_entries SET description = 'tampered' WHERE ledger_entry_id = $1", [ledgerEntryId]),
        /permission denied|append-only|row-level security/i
      );
      await client.query("ROLLBACK TO SAVEPOINT ledger_update_denied");
      await client.query("SAVEPOINT ledger_delete_denied");
      await assert.rejects(
        client.query("DELETE FROM school.membership_ledger_entries WHERE ledger_entry_id = $1", [ledgerEntryId]),
        /permission denied|append-only|row-level security/i
      );
      await client.query("ROLLBACK TO SAVEPOINT ledger_delete_denied");
      await client.query("COMMIT");

      await client.query("BEGIN");
      await setIdentityContext(client, outsiderId, randomUUID());
      const hidden = await client.query(
        "SELECT ledger_entry_id FROM school.membership_ledger_entries WHERE ledger_entry_id = $1",
        [ledgerEntryId]
      );
      assert.equal(hidden.rowCount, 0, "unrelated student must not read another pupil's ledger");
      await client.query("COMMIT");

      await client.query("BEGIN");
      await setIdentityContext(client, trainerId, randomUUID());
      const trainerLedger = await client.query(
        "SELECT ledger_entry_id FROM school.membership_ledger_entries WHERE ledger_entry_id = $1",
        [ledgerEntryId]
      );
      assert.equal(trainerLedger.rowCount, 0, "assigned trainer must not read financial ledger");
      await client.query("COMMIT");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve original failure. */ }
      throw error;
    } finally {
      client.release();
    }
  } finally {
    if (outsiderApp) await outsiderApp.close();
    if (app) await app.close();
    // Remove the additional Pass 62 identity fixture before deleting its role.
    await ownerPool.query("DELETE FROM school.student_identity_links WHERE user_id = $1", [studentId]);
    await ownerPool.query("DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])", [[ownerId, outsiderId, trainerId, parentId, studentId]]);
    await runtimePool.end();
    await ownerPool.end();
  }
});
