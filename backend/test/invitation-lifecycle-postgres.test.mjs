import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { auth as operatorAuth, operatorPool } from "../src/auth-operator.mjs";
import { config } from "../src/config.mjs";
import { createPool, setIdentityContext } from "../src/db.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

test("invitation acceptance atomically grants role, relationship and audit; token is single-use", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(config.databaseUrl, "DATABASE_URL must be configured");
  assert.ok(config.migrationDatabaseUrl, "MIGRATION_DATABASE_URL must be configured");

  const suffix = randomUUID();
  const ownerEmail = "invite-owner-" + suffix + "@example.invalid";
  const inviteeEmail = "invite-parent-" + suffix + "@example.invalid";
  const password = randomBytes(32).toString("base64url");
  const createdUsers = [];
  const invitationIds = [];
  const familyId = randomUUID();
  let runtimePool;
  let familyCreated = false;

  const createAuthUser = async (name, email) => {
    const created = await operatorAuth.api.createUser({
      body: { name, email, password, role: "user" }
    });
    const id = created?.user?.id || created?.id;
    assert.ok(id, "Better Auth must return a synthetic user ID");
    createdUsers.push(id);
    return id;
  };

  const callAsRuntime = async (userId, email, tokenHash, requestId) => {
    const client = await runtimePool.connect();
    try {
      await client.query("BEGIN");
      await setIdentityContext(client, userId, randomUUID());
      const result = await client.query(
        "SELECT invitation_id, role FROM school.accept_user_invitation($1, $2, $3, $4)",
        [tokenHash, userId, email, requestId]
      );
      await client.query("COMMIT");
      return result;
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* preserve original error */ }
      throw error;
    } finally {
      client.release();
    }
  };

  try {
    const ownerId = await createAuthUser("Synthetic invitation owner", ownerEmail);
    const inviteeId = await createAuthUser("Synthetic invitation parent", inviteeEmail);

    await operatorPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) " +
      "VALUES ($1, 'owner', 'school', 'ci-invitation-fixture')",
      [ownerId]
    );
    await operatorPool.query(
      "INSERT INTO school.families (family_id, family_label, status) VALUES ($1, 'Synthetic invitation family', 'active')",
      [familyId]
    );
    familyCreated = true;

    const token = randomBytes(32).toString("base64url");
    const tokenHash = createHash("sha256").update(token).digest("hex");
    const invitation = await operatorPool.query(
      "INSERT INTO school.user_invitations " +
      "(email, role, target_type, target_id, token_hash, created_by_user_id, expires_at) " +
      "VALUES ($1, 'parent', 'family', $2, $3, $4, now() + interval '2 days') " +
      "RETURNING invitation_id",
      [inviteeEmail, familyId, tokenHash, ownerId]
    );
    const invitationId = invitation.rows[0].invitation_id;
    invitationIds.push(invitationId);

    runtimePool = createPool(config.databaseUrl, { max: 2 });
    const accepted = await callAsRuntime(inviteeId, inviteeEmail, tokenHash, randomUUID());
    assert.deepEqual(accepted.rows, [{ invitation_id: invitationId, role: "parent" }]);

    const state = await operatorPool.query(
      "SELECT ui.accepted_at, ui.accepted_by_user_id, " +
      "(SELECT count(*)::int FROM school.user_role_assignments ura WHERE ura.user_id = $2 AND ura.role = 'parent' AND ura.scope_type = 'school' AND ura.revoked_at IS NULL) AS role_count, " +
      "(SELECT count(*)::int FROM school.family_guardians fg WHERE fg.family_id = $3 AND fg.guardian_user_id = $2 AND fg.revoked_at IS NULL) AS guardian_count, " +
      "(SELECT count(*)::int FROM school.audit_events ae WHERE ae.resource_id = ui.invitation_id AND ae.action = 'school.invitation.accepted' AND ae.actor_user_id = $2) AS audit_count " +
      "FROM school.user_invitations ui WHERE ui.invitation_id = $1",
      [invitationId, inviteeId, familyId]
    );
    assert.ok(state.rows[0].accepted_at);
    assert.equal(state.rows[0].accepted_by_user_id, inviteeId);
    assert.equal(state.rows[0].role_count, 1);
    assert.equal(state.rows[0].guardian_count, 1);
    assert.equal(state.rows[0].audit_count, 1);

    await assert.rejects(
      callAsRuntime(inviteeId, inviteeEmail, tokenHash, randomUUID()),
      (error) => error.code === "22023"
    );
  } finally {
    if (runtimePool) await runtimePool.end();
    if (invitationIds.length) {
      await operatorPool.query("DELETE FROM school.audit_events WHERE resource_id = ANY($1::uuid[])", [invitationIds]);
      await operatorPool.query("DELETE FROM school.user_invitations WHERE invitation_id = ANY($1::uuid[])", [invitationIds]);
    }
    if (createdUsers.length) {
      await operatorPool.query("DELETE FROM school.family_guardians WHERE guardian_user_id = ANY($1::text[])", [createdUsers]);
      await operatorPool.query("DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])", [createdUsers]);
      await operatorPool.query('DELETE FROM auth."session" WHERE "userId" = ANY($1::text[])', [createdUsers]);
      await operatorPool.query('DELETE FROM auth."account" WHERE "userId" = ANY($1::text[])', [createdUsers]);
      await operatorPool.query('DELETE FROM auth."user" WHERE id = ANY($1::text[])', [createdUsers]);
    }
    if (familyCreated) await operatorPool.query("DELETE FROM school.families WHERE family_id = $1", [familyId]);
  }
});
