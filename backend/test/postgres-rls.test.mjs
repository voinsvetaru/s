import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { setIdentityContext } from "../src/db.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

test("PostgreSQL RLS isolates synthetic parent and owner access and resets transaction context", { skip: !enabled, timeout: 45_000 }, async () => {
  const mark = (message) => process.stdout.write("[rls-integration] " + message + "\n");
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must point to school_runtime");
  assert.ok(process.env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL must point to school_owner");

  const poolOptions = { max: 2, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 5_000, statement_timeout: 8_000, query_timeout: 10_000 };
  const adminPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...poolOptions });
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...poolOptions });
  const ownerId = "synthetic-owner-" + randomUUID();
  const parentId = "synthetic-parent-" + randomUUID();
  const leadKey = randomUUID();
  const requestId = randomUUID();
  let leadId = null;
  const client = await runtimePool.connect();

  try {
    mark("begin; verify database roles");
    const operatorFlags = await adminPool.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    assert.equal(operatorFlags.rows[0]?.rolsuper, false, "Migration/operator connection must not be superuser");
    assert.equal(operatorFlags.rows[0]?.rolbypassrls, false, "Migration/operator connection must not bypass RLS");
    const runtimeFlags = await runtimePool.query("SELECT rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    assert.equal(runtimeFlags.rows[0]?.rolsuper, false, "Runtime connection must not be superuser");
    assert.equal(runtimeFlags.rows[0]?.rolbypassrls, false, "Runtime connection must not bypass RLS");

    mark("create synthetic owner and parent role assignments");
    await adminPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES " +
      "($1, 'owner', 'school', 'ci-fixture'), ($2, 'parent', 'school', 'ci-fixture')",
      [ownerId, parentId]
    );

    mark("insert public lead and audit event under public policy");
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.access_mode', $1, true)", ["public_lead"]);
    const context = await client.query(
      "SELECT current_user AS current_user, session_user AS session_user, current_setting('app.access_mode', true) AS access_mode"
    );
    mark("runtime transaction context " + JSON.stringify(context.rows[0]));
    assert.equal(context.rows[0]?.current_user, "school_runtime", "Public route must use the restricted runtime role");
    assert.equal(context.rows[0]?.session_user, "school_runtime", "Runtime session identity must be preserved");
    assert.equal(context.rows[0]?.access_mode, "public_lead", "Transaction-local public lead context must be set");
    leadId = randomUUID();
    await client.query("SAVEPOINT lead_without_consent");
    await assert.rejects(
      client.query(
        "INSERT INTO school.leads (lead_id, idempotency_key, contact_name, phone, product_id, source_channel) " +
        "VALUES ($1, $2, 'Synthetic no-consent test', '+7 900 000-00-00', 'P1', 'website')",
        [randomUUID(), randomUUID()]
      ),
      /row-level security/i,
      "Public RLS policy must reject lead writes without consent evidence"
    );
    await client.query("ROLLBACK TO SAVEPOINT lead_without_consent");
    await client.query("RELEASE SAVEPOINT lead_without_consent");
    const inserted = await client.query(
      "INSERT INTO school.leads (lead_id, idempotency_key, contact_name, phone, product_id, source_channel, consent_version, consent_at, consent_source, utm_source, landing_path) " +
      "VALUES ($1, $2, 'Synthetic RLS test', '+7 900 000-00-00', 'P1', 'website', 'ci-consent-v1', now(), 'website_form', 'ci', '#/contacts')",
      [leadId, leadKey]
    );
    assert.equal(inserted.rowCount, 1, "Public write-only role must create one lead without SELECT access");
    await client.query(
      "INSERT INTO school.audit_events (action, resource_type, resource_id, request_id, outcome) " +
      "VALUES ('lead.created', 'lead', $1, $2, 'success')",
      [leadId, requestId]
    );
    await client.query("COMMIT");

    mark("verify parent cannot read or update the lead");
    await client.query("BEGIN");
    await setIdentityContext(client, parentId, randomUUID());
    // A parent cannot impersonate the real owner by setting the legacy caller-writable GUC.
    await client.query("SELECT set_config('app.user_id', $1, true)", [ownerId]);
    const verifiedPrincipal = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(verifiedPrincipal.rows[0].user_id, parentId, "Signed parent identity must override a forged legacy owner GUC");
    const forgedOwnerRoles = await client.query("SELECT role FROM school.user_role_assignments WHERE user_id = $1", [ownerId]);
    assert.equal(forgedOwnerRoles.rowCount, 0, "Parent must not read owner roles by forging app.user_id");
    const parentRead = await client.query("SELECT lead_id FROM school.leads WHERE lead_id = $1", [leadId]);
    assert.equal(parentRead.rowCount, 0, "Parent must not read the synthetic lead");
    const parentUpdate = await client.query(
      "UPDATE school.leads SET stage = 'paid' WHERE lead_id = $1 RETURNING lead_id",
      [leadId]
    );
    assert.equal(parentUpdate.rowCount, 0, "Parent must not update the synthetic lead");
    await client.query("COMMIT");

    mark("verify owner read, update and staff audit insert");
    await client.query("BEGIN");
    await setIdentityContext(client, ownerId, randomUUID());
    const ownerRead = await client.query("SELECT lead_id FROM school.leads WHERE lead_id = $1", [leadId]);
    assert.equal(ownerRead.rowCount, 1, "Owner must read the synthetic lead");
    await client.query("UPDATE school.leads SET stage = 'contacted' WHERE lead_id = $1", [leadId]);
    await client.query("SAVEPOINT audit_actor_mismatch");
    // The public policy must not be an alternate path for attributed staff events.
    await client.query("SELECT set_config('app.access_mode', 'public_lead', true)");
    await assert.rejects(
      client.query(
        "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
        "VALUES ($1, 'lead.stage_changed', 'lead', $2, $3, 'success')",
        [parentId, leadId, randomUUID()]
      ),
      (error) => error.code === "42501",
      "Staff audit policy must reject an actor_user_id different from the signed principal"
    );
    await client.query("ROLLBACK TO SAVEPOINT audit_actor_mismatch");
    await client.query("RELEASE SAVEPOINT audit_actor_mismatch");

    await client.query("SELECT set_config('app.access_mode', 'public_lead', true)");
    await client.query("SAVEPOINT audit_public_scope");
    await assert.rejects(
      client.query(
        "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
        "VALUES (NULL, 'admin.secret_exported', 'system', $1, $2, 'success')",
        [leadId, randomUUID()]
      ),
      (error) => error.code === "42501",
      "Public lead mode must not authorize arbitrary unattributed audit events"
    );
    await client.query("ROLLBACK TO SAVEPOINT audit_public_scope");
    await client.query("RELEASE SAVEPOINT audit_public_scope");

    await client.query(
      "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
      "VALUES ($1, 'lead.stage_changed', 'lead', $2, $3, 'success')",
      [ownerId, leadId, randomUUID()]
    );
    await client.query("COMMIT");

    mark("verify transaction context reset and runtime least privilege");
    await client.query("BEGIN");
    const afterCommit = await client.query("SELECT lead_id FROM school.leads WHERE lead_id = $1", [leadId]);
    assert.equal(afterCommit.rowCount, 0, "Transaction-local identity must not leak through the pooled connection");
    await client.query("COMMIT");

    await assert.rejects(
      runtimePool.query("UPDATE school.user_role_assignments SET role = 'owner' WHERE user_id = $1", [parentId]),
      /permission denied/i
    );
    await assert.rejects(
      runtimePool.query("CREATE TABLE school.runtime_must_not_ddl (id integer)"),
      /permission denied/i
    );
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Keep the originating assertion/DB error. */ }
    throw error;
  } finally {
    mark("cleanup synthetic records and close pools");
    client.release();
    if (leadId) {
      await adminPool.query("DELETE FROM school.audit_events WHERE resource_id = $1", [leadId]);
      await adminPool.query("DELETE FROM school.bookings WHERE lead_id = $1", [leadId]);
      await adminPool.query("DELETE FROM school.leads WHERE lead_id = $1", [leadId]);
    }
    await adminPool.query("DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])", [[ownerId, parentId]]);
    await runtimePool.end();
    await adminPool.end();
  }
});
