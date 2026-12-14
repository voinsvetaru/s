import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildApp } from "../src/server.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";
const { Pool } = pg;

test("PostgreSQL booking capacity serializes concurrent confirmations and ledger remains append-only", {
  skip: !enabled,
  timeout: 60_000
}, async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must use school_runtime");
  assert.ok(process.env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL must use school_owner");
  const options = { max: 4, connectionTimeoutMillis: 5_000, statement_timeout: 10_000 };
  const ownerPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...options });
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...options });
  const ownerId = "synthetic-pass8-owner-" + randomUUID();
  const outsiderId = "synthetic-pass8-outsider-" + randomUUID();
  const trainerId = "synthetic-pass8-trainer-" + randomUUID();
  let app;
  let ledgerEntryId;
  try {
    await ownerPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES ($1, 'owner', 'school', 'pass8-ci'), ($2, 'student', 'school', 'pass8-ci'), ($3, 'trainer', 'school', 'pass8-ci')",
      [ownerId, outsiderId, trainerId]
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

    const confirmations = await Promise.all(bookingIds.map((id) =>
      app.inject({ method: "POST", url: "/api/v1/admin/session-bookings/" + id + "/confirm", payload: {} })
    ));
    const successCount = confirmations.filter((response) => response.statusCode === 200).length;
    const fullCount = confirmations.filter((response) =>
      response.statusCode === 409 && response.json().error.code === "SESSION_FULL"
    ).length;
    assert.equal(successCount, 1, "exactly one confirmation may consume the only seat; responses=" + JSON.stringify(confirmations.map((response) => ({ status: response.statusCode, body: response.body }))));
    assert.equal(fullCount, 1, "the competing confirmation must receive SESSION_FULL");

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
      await integrityClient.query("SELECT set_config('app.user_id', $1, true)", [ownerId]);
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
      await ledgerCheckClient.query("SELECT set_config('app.user_id', $1, true)", [ownerId]);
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
      await client.query("SELECT set_config('app.user_id', $1, true)", [ownerId]);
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
      await client.query("SELECT set_config('app.user_id', $1, true)", [outsiderId]);
      const hidden = await client.query(
        "SELECT ledger_entry_id FROM school.membership_ledger_entries WHERE ledger_entry_id = $1",
        [ledgerEntryId]
      );
      assert.equal(hidden.rowCount, 0, "unrelated student must not read another pupil's ledger");
      await client.query("COMMIT");

      await client.query("BEGIN");
      await client.query("SELECT set_config('app.user_id', $1, true)", [trainerId]);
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
    if (app) await app.close();
    await ownerPool.query("DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])", [[ownerId, outsiderId, trainerId]]);
    await runtimePool.end();
    await ownerPool.end();
  }
});
