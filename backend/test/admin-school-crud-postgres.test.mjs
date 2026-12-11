import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildApp } from "../src/server.mjs";
import { createPool } from "../src/db.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

function authAs(userId) {
  return {
    api: {
      async getSession() {
        return {
          user: { id: userId, name: "Synthetic operator", email: "operator@example.invalid" },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

test("owner/admin school directory creation is audited and denied to parent", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assert.ok(process.env.DATABASE_URL);
  assert.ok(process.env.MIGRATION_DATABASE_URL);
  const runtimePool = createPool(process.env.DATABASE_URL, { max: 3 });
  const operatorPool = new Pool({
    connectionString: process.env.MIGRATION_DATABASE_URL,
    max: 2,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 5_000,
    statement_timeout: 8_000
  });
  const adminId = "synthetic-school-admin-" + randomUUID();
  const parentId = "synthetic-school-parent-" + randomUUID();
  const trainerId = "synthetic-school-trainer-" + randomUUID();
  const studentId = "synthetic-school-student-" + randomUUID();
  let adminApp = null;
  let parentApp = null;
  const created = {
    familyId: null,
    pupilId: null,
    familyPupilLinkId: null,
    guardianLinkId: null,
    trainerAssignmentId: null,
    studentLinkId: null,
    groupId: null,
    groupMembershipId: null,
    sessionId: null
  };

  const cleanup = async () => {
    await operatorPool.query(
      "DELETE FROM school.audit_events WHERE actor_user_id = ANY($1::text[])",
      [[adminId, parentId, trainerId, studentId]]
    );
    if (created.sessionId) {
      await operatorPool.query("DELETE FROM school.group_sessions WHERE session_id = $1", [created.sessionId]);
    }
    if (created.groupMembershipId) {
      await operatorPool.query("DELETE FROM school.group_memberships WHERE group_membership_id = $1", [created.groupMembershipId]);
    }
    if (created.familyPupilLinkId) {
      await operatorPool.query("DELETE FROM school.family_pupils WHERE family_pupil_link_id = $1", [created.familyPupilLinkId]);
    }
    if (created.guardianLinkId) {
      await operatorPool.query("DELETE FROM school.family_guardians WHERE guardian_link_id = $1", [created.guardianLinkId]);
    }
    if (created.trainerAssignmentId) {
      await operatorPool.query("DELETE FROM school.group_trainer_assignments WHERE trainer_assignment_id = $1", [created.trainerAssignmentId]);
    }
    if (created.studentLinkId) {
      await operatorPool.query("DELETE FROM school.student_identity_links WHERE student_link_id = $1", [created.studentLinkId]);
    }
    if (created.groupId) {
      await operatorPool.query("DELETE FROM school.training_groups WHERE group_id = $1", [created.groupId]);
    }
    if (created.familyId) {
      await operatorPool.query("DELETE FROM school.families WHERE family_id = $1", [created.familyId]);
    }
    if (created.pupilId) {
      await operatorPool.query("DELETE FROM school.pupils WHERE pupil_id = $1", [created.pupilId]);
    }
    await operatorPool.query(
      "DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])",
      [[adminId, parentId, trainerId, studentId]]
    );
  };

  try {
    await operatorPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES " +
      "($1, 'admin', 'school', 'ci-admin-crud'), ($2, 'parent', 'school', 'ci-admin-crud'), " +
      "($3, 'trainer', 'school', 'ci-admin-crud'), ($4, 'student', 'school', 'ci-admin-crud')",
      [adminId, parentId, trainerId, studentId]
    );

    adminApp = await buildApp({
      dbPool: runtimePool,
      authInstance: authAs(adminId),
      trustedOrigins: [],
      enableRateLimit: false
    });

    const family = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/families",
      payload: { family_label: "Synthetic integration family" }
    });
    assert.equal(family.statusCode, 201, family.body);
    created.familyId = family.json().item.family_id;

    const diagnosticClient = await runtimePool.connect();
    let diagnostic;
    try {
      await diagnosticClient.query("BEGIN");
      await diagnosticClient.query("SELECT set_config('app.user_id', $1, true)", [adminId]);
      const roleCheck = await diagnosticClient.query(
        "SELECT current_setting('app.user_id', true) AS current_user_id, " +
        "school.has_school_role(ARRAY['owner', 'admin']::text[]) AS has_school_role"
      );
      const familyCheck = await diagnosticClient.query(
        "SELECT family_id, status FROM school.families WHERE family_id = $1",
        [created.familyId]
      );
      const operatorFamily = await operatorPool.query(
        "SELECT family_id, family_label, status FROM school.families WHERE family_id = $1",
        [created.familyId]
      );
      const familyPolicies = await diagnosticClient.query(
        "SELECT policyname, roles, cmd, qual, with_check FROM pg_policies " +
        "WHERE schemaname = 'school' AND tablename = 'families' ORDER BY policyname"
      );
      diagnostic = {
        familyId: created.familyId,
        role: roleCheck.rows[0],
        family: familyCheck.rows,
        operatorFamily: operatorFamily.rows,
        policies: familyPolicies.rows
      };
      await diagnosticClient.query("COMMIT");
    } catch (error) {
      await diagnosticClient.query("ROLLBACK");
      throw error;
    } finally {
      diagnosticClient.release();
    }
    assert.equal(diagnostic.role.current_user_id, adminId);
    assert.equal(diagnostic.role.has_school_role, true, JSON.stringify(diagnostic));
    assert.equal(diagnostic.family.length, 1, JSON.stringify(diagnostic));

    const pupil = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/pupils",
      payload: { display_name: "Synthetic integration pupil" }
    });
    assert.equal(pupil.statusCode, 201, pupil.body);
    created.pupilId = pupil.json().item.pupil_id;

    const familyPupil = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/family-pupils",
      payload: {
        family_id: created.familyId,
        pupil_id: created.pupilId,
        relationship_label: "child"
      }
    });
    assert.equal(familyPupil.statusCode, 201, familyPupil.body);
    created.familyPupilLinkId = familyPupil.json().item.family_pupil_link_id;

    const group = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/groups",
      payload: { group_name: "Synthetic integration group" }
    });
    assert.equal(group.statusCode, 201, group.body);
    created.groupId = group.json().item.group_id;

    const wrongRoleGuardian = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/family-guardians",
      payload: { family_id: created.familyId, guardian_user_id: studentId, relationship_label: "parent" }
    });
    assert.equal(wrongRoleGuardian.statusCode, 404, wrongRoleGuardian.body);
    const guardian = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/family-guardians",
      payload: { family_id: created.familyId, guardian_user_id: parentId, relationship_label: "parent" }
    });
    assert.equal(guardian.statusCode, 201, guardian.body);
    created.guardianLinkId = guardian.json().item.guardian_link_id;

    const trainerAssignment = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-trainer-assignments",
      payload: { group_id: created.groupId, trainer_user_id: trainerId }
    });
    assert.equal(trainerAssignment.statusCode, 201, trainerAssignment.body);
    created.trainerAssignmentId = trainerAssignment.json().item.trainer_assignment_id;

    const studentIdentity = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/student-identities",
      payload: { user_id: studentId, pupil_id: created.pupilId }
    });
    assert.equal(studentIdentity.statusCode, 201, studentIdentity.body);
    created.studentLinkId = studentIdentity.json().item.student_link_id;

    const membership = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-memberships",
      payload: {
        group_id: created.groupId,
        pupil_id: created.pupilId,
        starts_on: "2026-12-15"
      }
    });
    assert.equal(membership.statusCode, 201, membership.body);
    created.groupMembershipId = membership.json().item.group_membership_id;

    const adminMembershipList = await adminApp.inject({
      method: "GET",
      url: "/api/v1/me/group-memberships"
    });
    assert.equal(adminMembershipList.statusCode, 200);
    assert.ok(adminMembershipList.json().items.some((row) => row.group_membership_id === created.groupMembershipId));

    const impossibleDate = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-memberships",
      payload: {
        group_id: created.groupId,
        pupil_id: created.pupilId,
        starts_on: "2026-02-31"
      }
    });
    assert.equal(impossibleDate.statusCode, 400);
    assert.equal(impossibleDate.json().error.code, "INVALID_DATE");

    const session = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-sessions",
      payload: {
        group_id: created.groupId,
        starts_at: "2026-12-16T18:00:00+03:00",
        ends_at: "2026-12-16T19:00:00+03:00",
        location_label: "Synthetic test hall"
      }
    });
    assert.equal(session.statusCode, 201, session.body);
    created.sessionId = session.json().item.session_id;

    const familyUpdate = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/families/" + created.familyId,
      payload: { family_label: "Synthetic integration family updated" }
    });
    assert.equal(familyUpdate.statusCode, 200, familyUpdate.body);
    assert.equal(familyUpdate.json().item.family_label, "Synthetic integration family updated");

    const pupilUpdate = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/pupils/" + created.pupilId,
      payload: { display_name: "Synthetic integration pupil updated" }
    });
    assert.equal(pupilUpdate.statusCode, 200, pupilUpdate.body);

    const groupUpdate = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/groups/" + created.groupId,
      payload: { group_name: "Synthetic integration group updated" }
    });
    assert.equal(groupUpdate.statusCode, 200, groupUpdate.body);

    const membershipUpdate = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/group-memberships/" + created.groupMembershipId,
      payload: {
        status: "paused",
        starts_on: "2026-12-16",
        ends_on: "2027-01-16"
      }
    });
    assert.equal(membershipUpdate.statusCode, 200, membershipUpdate.body);
    assert.equal(membershipUpdate.json().item.status, "paused");
    assert.equal(String(membershipUpdate.json().item.starts_on).slice(0, 10), "2026-12-16");
    assert.equal(String(membershipUpdate.json().item.ends_on).slice(0, 10), "2027-01-16");

    const sessionUpdate = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/group-sessions/" + created.sessionId,
      payload: {
        starts_at: "2026-12-16T18:15:00+03:00",
        ends_at: "2026-12-16T19:15:00+03:00",
        location_label: "Synthetic updated training hall"
      }
    });
    assert.equal(sessionUpdate.statusCode, 200, sessionUpdate.body);
    assert.equal(new Date(sessionUpdate.json().item.starts_at).toISOString(), "2026-12-16T15:15:00.000Z");
    assert.equal(new Date(sessionUpdate.json().item.ends_at).toISOString(), "2026-12-16T16:15:00.000Z");
    assert.equal(sessionUpdate.json().item.location_label, "Synthetic updated training hall");

    const [familyPupils, guardians, trainerAssignments, studentIdentities] = await Promise.all([
      adminApp.inject({ method: "GET", url: "/api/v1/me/family-pupils" }),
      adminApp.inject({ method: "GET", url: "/api/v1/me/family-guardians" }),
      adminApp.inject({ method: "GET", url: "/api/v1/me/group-trainer-assignments" }),
      adminApp.inject({ method: "GET", url: "/api/v1/me/student-identities" })
    ]);
    assert.ok(familyPupils.json().items.some((row) => row.family_pupil_link_id === created.familyPupilLinkId));
    assert.ok(guardians.json().items.some((row) => row.guardian_link_id === created.guardianLinkId));
    assert.ok(trainerAssignments.json().items.some((row) => row.trainer_assignment_id === created.trainerAssignmentId));
    assert.ok(studentIdentities.json().items.some((row) => row.student_link_id === created.studentLinkId));

    const relationRevoke = await adminApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/family-pupils/" + created.familyPupilLinkId + "/revoke",
      payload: {}
    });
    assert.equal(relationRevoke.statusCode, 200, relationRevoke.body);
    assert.equal(relationRevoke.json().revoked, true);

    for (const [url, resultId] of [
      ["/api/v1/admin/family-guardians/" + created.guardianLinkId + "/revoke", created.guardianLinkId],
      ["/api/v1/admin/group-trainer-assignments/" + created.trainerAssignmentId + "/revoke", created.trainerAssignmentId],
      ["/api/v1/admin/student-identities/" + created.studentLinkId + "/revoke", created.studentLinkId]
    ]) {
      const revoked = await adminApp.inject({ method: "PATCH", url, payload: {} });
      assert.equal(revoked.statusCode, 200, revoked.body);
      assert.equal(revoked.json().revoked, true);
    }

    const [guardiansAfterRevoke, trainerAfterRevoke, studentsAfterRevoke] = await Promise.all([
      adminApp.inject({ method: "GET", url: "/api/v1/me/family-guardians" }),
      adminApp.inject({ method: "GET", url: "/api/v1/me/group-trainer-assignments" }),
      adminApp.inject({ method: "GET", url: "/api/v1/me/student-identities" })
    ]);
    assert.ok(!guardiansAfterRevoke.json().items.some((row) => row.guardian_link_id === created.guardianLinkId));
    assert.ok(!trainerAfterRevoke.json().items.some((row) => row.trainer_assignment_id === created.trainerAssignmentId));
    assert.ok(!studentsAfterRevoke.json().items.some((row) => row.student_link_id === created.studentLinkId));

    const invalidSession = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-sessions",
      payload: {
        group_id: created.groupId,
        starts_at: "2026-02-31T18:00:00+03:00",
        ends_at: "2026-02-31T19:00:00+03:00"
      }
    });
    assert.equal(invalidSession.statusCode, 400);
    assert.equal(invalidSession.json().error.code, "INVALID_SESSION_TIME");

    const missingOffset = await adminApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-sessions",
      payload: {
        group_id: created.groupId,
        starts_at: "2026-12-16T18:00:00",
        ends_at: "2026-12-16T19:00:00"
      }
    });
    assert.equal(missingOffset.statusCode, 400);

    const audit = await operatorPool.query(
      "SELECT action FROM school.audit_events WHERE actor_user_id = $1 ORDER BY action",
      [adminId]
    );
    assert.deepEqual(audit.rows.map((row) => row.action).sort(), [
      "school.family.created",
      "school.family.updated",
      "school.family_guardian.linked",
      "school.family_pupil.linked",
      "school.family_guardian.revoked",
      "school.family_pupil.revoked",
      "school.group.created",
      "school.group_trainer_assignment.linked",
      "school.group_trainer_assignment.revoked",
      "school.group.updated",
      "school.group_membership.created",
      "school.group_membership.updated",
      "school.group_session.created",
      "school.group_session.updated",
      "school.pupil.created",
      "school.pupil.updated",
      "school.student_identity.linked",
      "school.student_identity.revoked"
    ].sort());

    parentApp = await buildApp({
      dbPool: runtimePool,
      authInstance: authAs(parentId),
      trustedOrigins: [],
      enableRateLimit: false
    });
    const denied = await parentApp.inject({
      method: "POST",
      url: "/api/v1/admin/families",
      payload: { family_label: "Must not exist" }
    });
    assert.equal(denied.statusCode, 403);
    const noInsert = await operatorPool.query(
      "SELECT count(*)::int AS count FROM school.families WHERE family_label = 'Must not exist'"
    );
    assert.equal(noInsert.rows[0].count, 0);

    const deniedUpdate = await parentApp.inject({
      method: "PATCH",
      url: "/api/v1/admin/families/" + created.familyId,
      payload: { family_label: "Parent must not edit" }
    });
    assert.equal(deniedUpdate.statusCode, 403);
    const parentMembershipList = await parentApp.inject({
      method: "GET",
      url: "/api/v1/me/group-memberships"
    });
    assert.equal(parentMembershipList.statusCode, 200);
    assert.deepEqual(parentMembershipList.json().items, []);

    const parentClient = await runtimePool.connect();
    try {
      await parentClient.query("BEGIN");
      await parentClient.query("SELECT set_config('app.user_id', $1, true)", [parentId]);
      const forgedRoleCheck = await parentClient.query(
        "SELECT school.can_assign_active_school_role($1, 'trainer') AS allowed",
        [trainerId]
      );
      assert.equal(forgedRoleCheck.rows[0].allowed, false,
        "A parent must not use the role-check function to assign relationships.");
      await parentClient.query("SAVEPOINT deny_parent_insert");
      await assert.rejects(
        parentClient.query(
          "INSERT INTO school.families (family_label, status) VALUES ('RLS denied synthetic family', 'active')"
        ),
        /row-level security/i,
        "A parent must be denied by PostgreSQL RLS even if the route check is bypassed"
      );
      await parentClient.query("ROLLBACK TO SAVEPOINT deny_parent_insert");

      await parentClient.query("SAVEPOINT deny_parent_guardian_insert");
      await assert.rejects(
        parentClient.query(
          "INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label) VALUES ($1, $2, 'parent')",
          [created.familyId, parentId]
        ),
        /row-level security/i,
        "A parent must not grant guardian links through direct SQL"
      );
      await parentClient.query("ROLLBACK TO SAVEPOINT deny_parent_guardian_insert");

      await parentClient.query("SAVEPOINT deny_parent_trainer_insert");
      await assert.rejects(
        parentClient.query(
          "INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id) VALUES ($1, $2)",
          [created.groupId, trainerId]
        ),
        /row-level security/i,
        "A parent must not create trainer assignments through direct SQL"
      );
      await parentClient.query("ROLLBACK TO SAVEPOINT deny_parent_trainer_insert");

      await parentClient.query("SAVEPOINT deny_parent_student_insert");
      await assert.rejects(
        parentClient.query(
          "INSERT INTO school.student_identity_links (user_id, pupil_id) VALUES ($1, $2)",
          [studentId, created.pupilId]
        ),
        /row-level security/i,
        "A parent must not create student identity links through direct SQL"
      );
      await parentClient.query("ROLLBACK TO SAVEPOINT deny_parent_student_insert");

      const directUpdate = await parentClient.query(
        "UPDATE school.families SET family_label = 'Parent must not edit' WHERE family_id = $1 RETURNING family_id",
        [created.familyId]
      );
      assert.equal(directUpdate.rowCount, 0, "RLS must hide owner-only UPDATE rows from parents");
      await parentClient.query("ROLLBACK");
    } finally {
      parentClient.release();
    }
  } finally {
    if (adminApp) await adminApp.close();
    if (parentApp) await parentApp.close();
    await cleanup();
    await runtimePool.end();
    await operatorPool.end();
  }
});
