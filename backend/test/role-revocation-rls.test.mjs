import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildApp } from "../src/server.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

function authAs(userId) {
  return {
    api: {
      async getSession() {
        return {
          user: { id: userId, name: "Synthetic role-revocation user", email: "synthetic@example.invalid" },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

test("revoking a school role immediately disables still-active relationship access", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(process.env.DATABASE_URL);
  assert.ok(process.env.MIGRATION_DATABASE_URL);

  const poolOptions = {
    max: 4,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 5_000,
    statement_timeout: 8_000,
    query_timeout: 10_000
  };
  const operatorPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...poolOptions });
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...poolOptions });

  const parentId = "synthetic-role-revoke-parent-" + randomUUID();
  const trainerId = "synthetic-role-revoke-trainer-" + randomUUID();
  const studentId = "synthetic-role-revoke-student-" + randomUUID();
  const familyId = randomUUID();
  const pupilId = randomUUID();
  const groupId = randomUUID();
  const sessionId = randomUUID();
  const guardianLinkId = randomUUID();
  const familyPupilLinkId = randomUUID();
  const trainerAssignmentId = randomUUID();
  const studentLinkId = randomUUID();
  const apps = [];
  const fixtureClient = await operatorPool.connect();
  let fixturesCreated = false;

  const withApp = async (userId, callback) => {
    const app = await buildApp({
      dbPool: runtimePool,
      authInstance: authAs(userId),
      trustedOrigins: [],
      enableRateLimit: false
    });
    apps.push(app);
    return callback(app);
  };

  try {
    await fixtureClient.query("BEGIN");
    try {
      await fixtureClient.query(
        "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES " +
        "($1, 'parent', 'school', 'ci-role-revocation'), " +
        "($2, 'trainer', 'school', 'ci-role-revocation'), " +
        "($3, 'student', 'school', 'ci-role-revocation')",
        [parentId, trainerId, studentId]
      );
      await fixtureClient.query(
        "INSERT INTO school.families (family_id, family_label) VALUES ($1, 'Synthetic role-revocation family')",
        [familyId]
      );
      await fixtureClient.query(
        "INSERT INTO school.pupils (pupil_id, display_name) VALUES ($1, 'Synthetic role-revocation pupil')",
        [pupilId]
      );
      await fixtureClient.query(
        "INSERT INTO school.family_guardians (guardian_link_id, family_id, guardian_user_id, relationship_label) " +
        "VALUES ($1, $2, $3, 'parent')",
        [guardianLinkId, familyId, parentId]
      );
      await fixtureClient.query(
        "INSERT INTO school.family_pupils (family_pupil_link_id, family_id, pupil_id, relationship_label) " +
        "VALUES ($1, $2, $3, 'child')",
        [familyPupilLinkId, familyId, pupilId]
      );
      await fixtureClient.query(
        "INSERT INTO school.student_identity_links (student_link_id, user_id, pupil_id) VALUES ($1, $2, $3)",
        [studentLinkId, studentId, pupilId]
      );
      await fixtureClient.query(
        "INSERT INTO school.training_groups (group_id, group_name) VALUES ($1, 'Synthetic role-revocation group')",
        [groupId]
      );
      await fixtureClient.query(
        "INSERT INTO school.group_trainer_assignments (trainer_assignment_id, group_id, trainer_user_id) " +
        "VALUES ($1, $2, $3)",
        [trainerAssignmentId, groupId, trainerId]
      );
      await fixtureClient.query(
        "INSERT INTO school.group_memberships (group_id, pupil_id, status) VALUES ($1, $2, 'active')",
        [groupId, pupilId]
      );
      await fixtureClient.query(
        "INSERT INTO school.group_sessions (session_id, group_id, starts_at, ends_at) " +
        "VALUES ($1, $2, '2026-12-12T18:00:00Z', '2026-12-12T19:00:00Z')",
        [sessionId, groupId]
      );
      await fixtureClient.query("COMMIT");
      fixturesCreated = true;
    } catch (error) {
      await operatorPool.query("ROLLBACK");
      throw error;
    }

    await withApp(parentId, async (app) => {
      const [families, pupils] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/families" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" })
      ]);
      assert.equal(families.json().items.length, 1);
      assert.equal(pupils.json().items.length, 1);
    });
    await withApp(trainerId, async (app) => {
      const [groups, pupils, sessions] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/groups" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" })
      ]);
      assert.equal(groups.json().items.length, 1);
      assert.equal(pupils.json().items.length, 1);
      assert.equal(sessions.json().items.length, 1);
    });
    await withApp(studentId, async (app) => {
      const pupils = await app.inject({ method: "GET", url: "/api/v1/me/pupils" });
      assert.equal(pupils.json().items.length, 1);
    });

    // Revoke only the school roles. Relationship rows deliberately remain active.
    await operatorPool.query(
      "UPDATE school.user_role_assignments SET revoked_at = now() " +
      "WHERE (user_id = $1 AND role = 'parent') " +
      "OR (user_id = $2 AND role = 'trainer') " +
      "OR (user_id = $3 AND role = 'student')",
      [parentId, trainerId, studentId]
    );

    const activeLinks = await operatorPool.query(
      "SELECT " +
      "(SELECT count(*)::int FROM school.family_guardians WHERE guardian_link_id = $1 AND revoked_at IS NULL) AS guardian, " +
      "(SELECT count(*)::int FROM school.group_trainer_assignments WHERE trainer_assignment_id = $2 AND revoked_at IS NULL) AS trainer, " +
      "(SELECT count(*)::int FROM school.student_identity_links WHERE student_link_id = $3 AND revoked_at IS NULL) AS student",
      [guardianLinkId, trainerAssignmentId, studentLinkId]
    );
    assert.deepEqual(activeLinks.rows[0], { guardian: 1, trainer: 1, student: 1 },
      "Role revocation must not be confused with relationship-row revocation in this test.");

    await withApp(parentId, async (app) => {
      const [families, pupils, memberships, sessions] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/families" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" })
      ]);
      assert.deepEqual(families.json().items, []);
      assert.deepEqual(pupils.json().items, []);
      assert.deepEqual(memberships.json().items, []);
      assert.deepEqual(sessions.json().items, []);
    });

    await withApp(trainerId, async (app) => {
      const [groups, pupils, sessions, attendance] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/groups" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" }),
        app.inject({ method: "GET", url: "/api/v1/me/attendance" })
      ]);
      assert.deepEqual(groups.json().items, []);
      assert.deepEqual(pupils.json().items, []);
      assert.deepEqual(sessions.json().items, []);
      assert.deepEqual(attendance.json().items, []);
      const denied = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: sessionId, pupil_id: pupilId, status: "present" }
      });
      assert.equal(denied.statusCode, 403, denied.body);
    });

    await withApp(studentId, async (app) => {
      const [pupils, memberships, sessions, attendance] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" }),
        app.inject({ method: "GET", url: "/api/v1/me/attendance" })
      ]);
      assert.deepEqual(pupils.json().items, []);
      assert.deepEqual(memberships.json().items, []);
      assert.deepEqual(sessions.json().items, []);
      assert.deepEqual(attendance.json().items, []);
    });
  } finally {
    for (const app of apps) {
      try { await app.close(); } catch { /* Preserve the originating test failure. */ }
    }
    fixtureClient.release();
    if (fixturesCreated) {
      await operatorPool.query(
        "DELETE FROM school.audit_events WHERE resource_id = ANY($1::uuid[])",
        [[guardianLinkId, trainerAssignmentId, studentLinkId]]
      );
      await operatorPool.query("DELETE FROM school.group_sessions WHERE session_id = $1", [sessionId]);
      await operatorPool.query("DELETE FROM school.group_memberships WHERE group_id = $1", [groupId]);
      await operatorPool.query("DELETE FROM school.group_trainer_assignments WHERE trainer_assignment_id = $1", [trainerAssignmentId]);
      await operatorPool.query("DELETE FROM school.training_groups WHERE group_id = $1", [groupId]);
      await operatorPool.query("DELETE FROM school.student_identity_links WHERE student_link_id = $1", [studentLinkId]);
      await operatorPool.query("DELETE FROM school.family_pupils WHERE family_pupil_link_id = $1", [familyPupilLinkId]);
      await operatorPool.query("DELETE FROM school.family_guardians WHERE guardian_link_id = $1", [guardianLinkId]);
      await operatorPool.query("DELETE FROM school.pupils WHERE pupil_id = $1", [pupilId]);
      await operatorPool.query("DELETE FROM school.families WHERE family_id = $1", [familyId]);
      await operatorPool.query(
        "DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])",
        [[parentId, trainerId, studentId]]
      );
    }
    await runtimePool.end();
    await operatorPool.end();
  }
});
