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

    const ledgerResponse = await app.inject({
      method: "POST", url: "/api/v1/admin/membership-ledger-entries",
      payload: {
        membership_id: membershipIds[0], pupil_id: pupilIds[0], entry_type: "payment",
        amount_minor: 12500, currency: "RUB", effective_at: "2027-01-01T12:00:00+03:00",
        idempotency_key: randomUUID(), description: "Synthetic CI ledger row"
      }
    });
    assert.equal(ledgerResponse.statusCode, 201, ledgerResponse.body);
    ledgerEntryId = ledgerResponse.json().item.ledger_entry_id;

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
