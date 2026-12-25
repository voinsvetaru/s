import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { auth as operatorAuth, operatorPool } from "../src/auth-operator.mjs";
import { provisionSchoolUser } from "../scripts/provision-school-user.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

test("operator provisioning creates an Auth user and atomic school family link", { skip: !enabled, timeout: 45_000 }, async () => {
  assertDisposablePostgresIntegrationEnv();
  const suffix = randomUUID();
  const actorEmail = "operator-" + suffix + "@example.invalid";
  const parentEmail = "parent-" + suffix + "@example.invalid";
  const actorPassword = randomBytes(32).toString("base64url");
  const parentPassword = randomBytes(32).toString("base64url");
  const actorIdRef = { value: null };
  const parentIdRef = { value: null };
  const familyId = randomUUID();

  const cleanup = async () => {
    const ids = [actorIdRef.value, parentIdRef.value].filter(Boolean);
    if (ids.length) {
      await operatorPool.query(
        "DELETE FROM school.audit_events WHERE actor_user_id = ANY($1::text[])",
        [ids]
      );
      await operatorPool.query(
        "DELETE FROM school.family_guardians WHERE guardian_user_id = ANY($1::text[])",
        [ids]
      );
      await operatorPool.query(
        "DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])",
        [ids]
      );
      await operatorPool.query('DELETE FROM auth."user" WHERE id = ANY($1::text[])', [ids]);
    }
    await operatorPool.query("DELETE FROM school.families WHERE family_id = $1", [familyId]);
  };

  try {
    const actor = await operatorAuth.api.createUser({
      body: { name: "Synthetic operator", email: actorEmail, password: actorPassword, role: "user" }
    });
    actorIdRef.value = actor?.id || actor?.user?.id;
    assert.ok(actorIdRef.value, "Operator Auth user must be created through Better Auth server API");

    await operatorPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) " +
      "VALUES ($1, 'owner', 'school', 'ci-provisioning-fixture')",
      [actorIdRef.value]
    );
    await operatorPool.query(
      "INSERT INTO school.families (family_id, family_label, status) VALUES ($1, 'Synthetic provisioning family', 'active')",
      [familyId]
    );

    const result = await provisionSchoolUser({
      authApi: operatorAuth.api,
      pool: operatorPool,
      input: {
        name: "Synthetic parent",
        email: parentEmail,
        role: "parent",
        relationshipId: familyId,
        actorUserId: actorIdRef.value,
        confirmation: "PROVISION PARENT"
      },
      password: parentPassword
    });
    parentIdRef.value = result.userId;

    assert.equal(result.role, "parent");
    const assignment = await operatorPool.query(
      "SELECT role, scope_type FROM school.user_role_assignments WHERE user_id = $1 AND revoked_at IS NULL",
      [parentIdRef.value]
    );
    assert.deepEqual(assignment.rows, [{ role: "parent", scope_type: "school" }]);

    const guardian = await operatorPool.query(
      "SELECT family_id, guardian_user_id FROM school.family_guardians WHERE guardian_user_id = $1 AND revoked_at IS NULL",
      [parentIdRef.value]
    );
    assert.deepEqual(guardian.rows, [{ family_id: familyId, guardian_user_id: parentIdRef.value }]);

    const audit = await operatorPool.query(
      "SELECT action FROM school.audit_events WHERE actor_user_id = $1 ORDER BY action",
      [actorIdRef.value]
    );
    assert.deepEqual(audit.rows.map((row) => row.action), [
      "school.relationship.linked.parent",
      "school.role.granted.parent"
    ]);
  } finally {
    await cleanup();
  }
});
