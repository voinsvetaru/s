import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { buildApp } from "../src/server.mjs";
import { setIdentityContext } from "../src/db.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

function authAs(userId) {
  return {
    api: {
      async getSession() {
        return {
          user: { id: userId, name: "Synthetic integration user", email: "synthetic@example.invalid" },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

test("PostgreSQL RLS isolates family, pupil, student and trainer group scopes", { skip: !enabled, timeout: 45_000 }, async () => {
  assertDisposablePostgresIntegrationEnv();
  const mark = (message) => process.stdout.write("[family-rls] " + message + "\n");
  assert.ok(process.env.DATABASE_URL);
  assert.ok(process.env.MIGRATION_DATABASE_URL);

  const poolOptions = {
    max: 2,
    connectionTimeoutMillis: 5_000,
    idleTimeoutMillis: 5_000,
    statement_timeout: 8_000,
    query_timeout: 10_000
  };
  const adminPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...poolOptions });
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...poolOptions });

  const owner = "synthetic-owner-" + randomUUID();
  const parentOne = "synthetic-parent-one-" + randomUUID();
  const parentTwo = "synthetic-parent-two-" + randomUUID();
  const trainer = "synthetic-trainer-one-" + randomUUID();
  const trainerTwo = "synthetic-trainer-two-" + randomUUID();
  const student = "synthetic-student-" + randomUUID();

  const familyOne = randomUUID();
  const familyTwo = randomUUID();
  const pupilOne = randomUUID();
  const pupilTwo = randomUUID();
  const pupilThree = randomUUID();
  const pupilPaused = randomUUID();
  const pupilCompleted = randomUUID();
  const groupId = randomUUID();
  const groupTwoId = randomUUID();
  const sessionId = randomUUID();
  const sessionTwoId = randomUUID();
  const sessionThreeId = randomUUID();
  const cancelledSessionId = randomUUID();
  const attendanceOne = randomUUID();
  const attendanceTwo = randomUUID();
  const attendanceThree = randomUUID();
  const attendancePaused = randomUUID();
  const attendanceCompleted = randomUUID();
  const attendanceCancelled = randomUUID();
  const guardianLinkOne = randomUUID();
  const guardianLinkTwo = randomUUID();
  const familyPupilLinkOne = randomUUID();
  const familyPupilLinkTwo = randomUUID();
  const sharedFamilyPupilLinkId = randomUUID();
  const studentLinkId = randomUUID();
  const trainerAssignmentOne = randomUUID();
  const trainerAssignmentTwo = randomUUID();
  let attendanceCreatedId = null;

  const runtime = await runtimePool.connect();
  const admin = await adminPool.connect();
  let fixturesCreated = false;
  const scopedRequests = [];

  try {
    mark("provision isolated synthetic family, pupils, group and role links");
    await admin.query("BEGIN");
    try {
      await admin.query(
        "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) VALUES " +
        "($1, 'owner', 'school', 'ci-family-fixture'), " +
        "($2, 'parent', 'school', 'ci-family-fixture'), " +
        "($3, 'parent', 'school', 'ci-family-fixture'), " +
        "($4, 'trainer', 'school', 'ci-family-fixture'), " +
        "($5, 'trainer', 'school', 'ci-family-fixture'), " +
        "($6, 'student', 'school', 'ci-family-fixture')",
        [owner, parentOne, parentTwo, trainer, trainerTwo, student]
      );
      await admin.query(
        "INSERT INTO school.families (family_id, family_label) VALUES ($1, 'Synthetic family one'), ($2, 'Synthetic family two')",
        [familyOne, familyTwo]
      );
      await admin.query(
        "INSERT INTO school.pupils (pupil_id, display_name) VALUES " +
        "($1, 'Synthetic pupil one'), ($2, 'Synthetic pupil two'), ($3, 'Synthetic pupil three'), " +
        "($4, 'Synthetic paused pupil'), ($5, 'Synthetic completed pupil')",
        [pupilOne, pupilTwo, pupilThree, pupilPaused, pupilCompleted]
      );
      await admin.query(
        "INSERT INTO school.family_guardians (guardian_link_id, family_id, guardian_user_id, relationship_label) VALUES " +
        "($1, $2, $3, 'guardian'), ($4, $5, $6, 'guardian')",
        [guardianLinkOne, familyOne, parentOne, guardianLinkTwo, familyTwo, parentTwo]
      );
      await admin.query(
        "INSERT INTO school.family_pupils (family_pupil_link_id, family_id, pupil_id, relationship_label) VALUES " +
        "($1, $2, $3, 'child'), ($4, $5, $6, 'child'), ($7, $5, $8, 'child')",
        [familyPupilLinkOne, familyOne, pupilOne, familyPupilLinkTwo, familyTwo, pupilThree, sharedFamilyPupilLinkId, pupilOne]
      );
      await admin.query(
        "INSERT INTO school.student_identity_links (student_link_id, user_id, pupil_id) VALUES ($1, $2, $3)",
        [studentLinkId, student, pupilOne]
      );
      await admin.query(
        "INSERT INTO school.training_groups (group_id, group_name) VALUES " +
        "($1, 'Synthetic group one'), ($2, 'Synthetic group two')",
        [groupId, groupTwoId]
      );
      await admin.query(
        "INSERT INTO school.group_trainer_assignments (trainer_assignment_id, group_id, trainer_user_id) VALUES " +
        "($1, $2, $3), ($4, $5, $6)",
        [trainerAssignmentOne, groupId, trainer, trainerAssignmentTwo, groupTwoId, trainerTwo]
      );
      await admin.query(
        "INSERT INTO school.group_memberships (group_id, pupil_id, status) VALUES " +
        "($1, $2, 'active'), ($1, $3, 'active'), ($4, $5, 'active'), ($1, $6, 'paused'), ($1, $7, 'completed')",
        [groupId, pupilOne, pupilTwo, groupTwoId, pupilThree, pupilPaused, pupilCompleted]
      );
      await admin.query(
        "INSERT INTO school.group_sessions (session_id, group_id, starts_at, ends_at, status) VALUES " +
        "($1, $2, '2026-12-12T18:00:00Z', '2026-12-12T19:00:00Z', 'scheduled'), " +
        "($3, $4, '2026-12-13T18:00:00Z', '2026-12-13T19:00:00Z', 'scheduled'), " +
        "($5, $2, '2026-12-14T18:00:00Z', '2026-12-14T19:00:00Z', 'scheduled'), " +
        "($6, $2, '2026-12-15T18:00:00Z', '2026-12-15T19:00:00Z', 'cancelled')",
        [sessionId, groupId, sessionTwoId, groupTwoId, sessionThreeId, cancelledSessionId]
      );
      await admin.query(
        "INSERT INTO school.attendance_records (attendance_id, session_id, pupil_id, status) VALUES " +
        "($1, $2, $3, 'present'), ($4, $2, $5, 'absent'), ($6, $7, $8, 'present'), " +
        "($9, $2, $10, 'absent'), ($11, $2, $12, 'late'), ($13, $14, $3, 'present')",
        [attendanceOne, sessionId, pupilOne, attendanceTwo, pupilTwo, attendanceThree, sessionTwoId, pupilThree, attendancePaused, pupilPaused, attendanceCompleted, pupilCompleted, attendanceCancelled, cancelledSessionId]
      );
      await admin.query("COMMIT");
      fixturesCreated = true;
    } catch (error) {
      await admin.query("ROLLBACK");
      throw error;
    }

    const readIds = async (userId, query, valueKey, params = []) => {
      await runtime.query("BEGIN");
      await setIdentityContext(runtime, userId, randomUUID());
      const result = await runtime.query(query, params);
      const foundValues = result.rows.map((row) => row[valueKey]).sort();
      await runtime.query("COMMIT");
      return foundValues;
    };

    mark("verify guardian can see only linked family and pupil");
    const guardianFamilies = await readIds(
      parentOne,
      "SELECT family_id FROM school.families",
      "family_id"
    );
    assert.deepEqual(guardianFamilies, [familyOne]);
    const guardianPupils = await readIds(
      parentOne,
      "SELECT pupil_id FROM school.pupils",
      "pupil_id"
    );
    assert.deepEqual(guardianPupils, [pupilOne]);
    const guardianRoster = await readIds(
      parentOne,
      "SELECT pupil_id FROM school.group_memberships",
      "pupil_id"
    );
    assert.deepEqual(guardianRoster, [pupilOne]);
    const guardianAttendance = await readIds(
      parentOne,
      "SELECT pupil_id FROM school.attendance_records",
      "pupil_id"
    );
    assert.deepEqual([...new Set(guardianAttendance)], [pupilOne]);
    const forbiddenPupil = await readIds(
      parentOne,
      "SELECT pupil_id FROM school.pupils WHERE pupil_id = $1",
      "pupil_id",
      [pupilTwo]
    );
    assert.deepEqual(forbiddenPupil, []);

    mark("verify assigned trainer can see assigned group roster and attendance");
    const trainerPupils = await readIds(
      trainer,
      "SELECT pupil_id FROM school.pupils",
      "pupil_id"
    );
    assert.deepEqual(trainerPupils, [pupilOne, pupilTwo].sort());
    const trainerRoster = await readIds(
      trainer,
      "SELECT pupil_id FROM school.group_memberships",
      "pupil_id"
    );
    assert.deepEqual(trainerRoster, [pupilOne, pupilTwo, pupilPaused, pupilCompleted].sort());
    const trainerAttendance = await readIds(
      trainer,
      "SELECT pupil_id FROM school.attendance_records",
      "pupil_id"
    );
    assert.deepEqual([...new Set(trainerAttendance)].sort(), [pupilOne, pupilTwo].sort());
    const trainerGroups = await readIds(
      trainer,
      "SELECT group_id FROM school.training_groups",
      "group_id"
    );
    assert.deepEqual(trainerGroups, [groupId]);
    const secondTrainerRoster = await readIds(
      trainerTwo,
      "SELECT pupil_id FROM school.group_memberships",
      "pupil_id"
    );
    assert.deepEqual(secondTrainerRoster, [pupilThree]);
    const secondTrainerGroups = await readIds(
      trainerTwo,
      "SELECT group_id FROM school.training_groups",
      "group_id"
    );
    assert.deepEqual(secondTrainerGroups, [groupTwoId]);
    const secondTrainerAttendance = await readIds(
      trainerTwo,
      "SELECT pupil_id FROM school.attendance_records",
      "pupil_id"
    );
    assert.deepEqual(secondTrainerAttendance, [pupilThree]);

    mark("verify student can see only their linked pupil and own attendance");
    const studentPupils = await readIds(
      student,
      "SELECT pupil_id FROM school.pupils",
      "pupil_id"
    );
    assert.deepEqual(studentPupils, [pupilOne]);
    const studentAttendance = await readIds(
      student,
      "SELECT pupil_id FROM school.attendance_records",
      "pupil_id"
    );
    assert.deepEqual([...new Set(studentAttendance)], [pupilOne]);

    mark("verify trainer can upsert attendance only for their group and append scoped audit");
    await runtime.query("BEGIN");
    await setIdentityContext(runtime, trainer, randomUUID());
    const trainerInsert = await runtime.query(
      "INSERT INTO school.attendance_records (session_id, pupil_id, status, recorded_by_user_id) " +
      "VALUES ($1, $2, 'present', $3) " +
      "ON CONFLICT (session_id, pupil_id) DO UPDATE SET status = EXCLUDED.status, recorded_by_user_id = EXCLUDED.recorded_by_user_id, recorded_at = now() " +
      "RETURNING attendance_id",
      [sessionThreeId, pupilOne, trainer]
    );
    assert.equal(trainerInsert.rowCount, 1, "Assigned trainer can create attendance for a pupil in their group");
    attendanceCreatedId = trainerInsert.rows[0].attendance_id;
    await runtime.query(
      "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
      "VALUES ($1, 'attendance.updated', 'attendance', $2, $3, 'success')",
      [trainer, attendanceCreatedId, randomUUID()]
    );

    for (const [pupilId, membershipStatus] of [[pupilPaused, "paused"], [pupilCompleted, "completed"]]) {
      await runtime.query("SAVEPOINT " + membershipStatus + "_attendance");
      await assert.rejects(
        runtime.query(
          "INSERT INTO school.attendance_records (session_id, pupil_id, status, recorded_by_user_id) " +
          "VALUES ($1, $2, 'present', $3)",
          [sessionId, pupilId, trainer]
        ),
        /row-level security/i,
        "RLS must reject attendance inserts for " + membershipStatus + " memberships"
      );
      await runtime.query("ROLLBACK TO SAVEPOINT " + membershipStatus + "_attendance");
    }

    await runtime.query("SAVEPOINT cancelled_session_attendance");
    await assert.rejects(
      runtime.query(
        "INSERT INTO school.attendance_records (session_id, pupil_id, status, recorded_by_user_id) " +
        "VALUES ($1, $2, 'present', $3)",
        [cancelledSessionId, pupilTwo, trainer]
      ),
      /row-level security/i,
      "RLS must reject trainer attendance inserts for cancelled sessions"
    );
    await runtime.query("ROLLBACK TO SAVEPOINT cancelled_session_attendance");
    const cancelledUpdate = await runtime.query(
      "UPDATE school.attendance_records SET status = 'excused' WHERE attendance_id = $1",
      [attendanceCancelled]
    );
    assert.equal(cancelledUpdate.rowCount, 0, "RLS must reject trainer attendance updates for cancelled sessions");

    for (const [attendanceId, membershipStatus] of [[attendancePaused, "paused"], [attendanceCompleted, "completed"]]) {
      const deniedUpdate = await runtime.query(
        "UPDATE school.attendance_records SET status = 'excused' WHERE attendance_id = $1",
        [attendanceId]
      );
      assert.equal(deniedUpdate.rowCount, 0, "RLS must reject attendance updates for " + membershipStatus + " memberships");
    }

    await runtime.query("SAVEPOINT cross_group_attendance");
    await assert.rejects(
      runtime.query(
        "INSERT INTO school.attendance_records (session_id, pupil_id, status, recorded_by_user_id) " +
        "VALUES ($1, $2, 'present', $3)",
        [sessionTwoId, pupilThree, trainer]
      ),
      /row-level security/i,
      "Trainer must not create attendance for another trainer's group"
    );
    await runtime.query("ROLLBACK TO SAVEPOINT cross_group_attendance");

    await runtime.query("SAVEPOINT cross_group_audit");
    await assert.rejects(
      runtime.query(
        "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
        "VALUES ($1, 'attendance.updated', 'attendance', $2, $3, 'success')",
        [trainer, attendanceThree, randomUUID()]
      ),
      /row-level security/i,
      "Trainer must not write audit rows for another trainer's group"
    );
    await runtime.query("ROLLBACK TO SAVEPOINT cross_group_audit");
    await runtime.query("COMMIT");

    mark("verify owner can correct attendance for a cancelled session");
    await runtime.query("BEGIN");
    await setIdentityContext(runtime, owner, randomUUID());
    const ownerCancelledUpdate = await runtime.query(
      "UPDATE school.attendance_records SET status = 'excused' WHERE attendance_id = $1",
      [attendanceCancelled]
    );
    assert.equal(ownerCancelledUpdate.rowCount, 1, "Owner retains controlled correction access");
    await runtime.query("COMMIT");

    await runtime.query("BEGIN");
    await setIdentityContext(runtime, parentOne, randomUUID());
    const parentUpdate = await runtime.query(
      "UPDATE school.attendance_records SET status = 'excused' WHERE attendance_id = $1",
      [attendanceOne]
    );
    assert.equal(parentUpdate.rowCount, 0, "Guardian cannot modify attendance");
    await runtime.query("COMMIT");

    mark("verify HTTP API preserves parent, student and trainer RLS scopes");
    const withApp = async (userId, callback) => {
      const app = await buildApp({
        dbPool: runtimePool,
        authInstance: authAs(userId),
        trustedOrigins: [],
        enableRateLimit: false
      });
      scopedRequests.push(app);
      return callback(app);
    };

    await withApp(owner, async (app) => {
      const corrected = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: cancelledSessionId, pupil_id: pupilOne, status: "excused" }
      });
      assert.equal(corrected.statusCode, 200, corrected.body);
      assert.equal(corrected.json().saved, true);
    });

    await withApp(parentOne, async (app) => {
      const [families, pupils, memberships, groups, sessions, roster] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/families" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/groups" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" }),
        app.inject({ method: "GET", url: "/api/v1/me/groups/" + groupId + "/members" })
      ]);
      for (const response of [families, pupils, memberships, groups, sessions, roster]) {
        assert.equal(response.statusCode, 200, response.body);
      }
      assert.deepEqual(families.json().items.map((row) => row.family_id), [familyOne]);
      assert.deepEqual(pupils.json().items.map((row) => row.pupil_id), [pupilOne]);
      assert.deepEqual(memberships.json().items.map((row) => row.pupil_id), [pupilOne]);
      assert.deepEqual(groups.json().items.map((row) => row.group_id), [groupId]);
      assert.deepEqual(sessions.json().items.map((row) => row.session_id).sort(), [sessionId, sessionThreeId, cancelledSessionId].sort());
      assert.deepEqual(roster.json().items.map((row) => row.pupil_id), [pupilOne]);
    });

    await withApp(parentTwo, async (app) => {
      const [families, pupils, memberships, sessions, attendance, familyPupils] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/families" }),
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" }),
        app.inject({ method: "GET", url: "/api/v1/me/attendance" }),
        app.inject({ method: "GET", url: "/api/v1/me/family-pupils" })
      ]);
      assert.deepEqual(families.json().items.map((row) => row.family_id), [familyTwo]);
      assert.deepEqual(pupils.json().items.map((row) => row.pupil_id).sort(), [pupilOne, pupilThree].sort());
      assert.deepEqual(memberships.json().items.map((row) => row.pupil_id).sort(), [pupilOne, pupilThree].sort());
      assert.deepEqual(sessions.json().items.map((row) => row.session_id).sort(), [sessionId, sessionTwoId, sessionThreeId, cancelledSessionId].sort());
      assert.deepEqual([...new Set(attendance.json().items.map((row) => row.pupil_id))].sort(), [pupilOne, pupilThree].sort());
      assert.deepEqual(familyPupils.json().items.map((row) => row.pupil_id).sort(), [pupilOne, pupilThree].sort());
      assert.ok(familyPupils.json().items.every((row) => row.family_id === familyTwo), "Guardian sees only links belonging to their own family");
    });

    await withApp(student, async (app) => {
      const [pupils, memberships, sessions] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" })
      ]);
      assert.deepEqual(pupils.json().items.map((row) => row.pupil_id), [pupilOne]);
      assert.deepEqual(memberships.json().items.map((row) => row.pupil_id), [pupilOne]);
      assert.deepEqual(sessions.json().items.map((row) => row.session_id).sort(), [sessionId, sessionThreeId, cancelledSessionId].sort());
    });

    await withApp(trainer, async (app) => {
      const foreignGroupRoster = await app.inject({
        method: "GET",
        url: "/api/v1/me/groups/" + groupTwoId + "/members"
      });
      assert.equal(foreignGroupRoster.statusCode, 200, foreignGroupRoster.body);
      assert.deepEqual(foreignGroupRoster.json().items, [], "Trainer must not read another trainer's group roster");

      const [pupils, groups, sessions, roster] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/groups" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" }),
        app.inject({ method: "GET", url: "/api/v1/me/groups/" + groupId + "/members" })
      ]);
      assert.deepEqual(pupils.json().items.map((row) => row.pupil_id).sort(), [pupilOne, pupilTwo].sort());
      assert.deepEqual(groups.json().items.map((row) => row.group_id), [groupId]);
      assert.deepEqual(sessions.json().items.map((row) => row.session_id).sort(), [sessionId, sessionThreeId, cancelledSessionId].sort());
      assert.deepEqual(roster.json().items.map((row) => row.pupil_id).sort(), [pupilOne, pupilTwo].sort());

      const crossGroupAttendance = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: sessionTwoId, pupil_id: pupilThree, status: "present" }
      });
      assert.equal(crossGroupAttendance.statusCode, 404, crossGroupAttendance.body);
      assert.equal(crossGroupAttendance.json().error.code, "NOT_FOUND");

      const cancelledAttendance = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: cancelledSessionId, pupil_id: pupilOne, status: "absent" }
      });
      assert.equal(cancelledAttendance.statusCode, 409, cancelledAttendance.body);
      assert.equal(cancelledAttendance.json().error.code, "SESSION_CANCELLED");

      for (const [pupilId, membershipStatus] of [[pupilPaused, "paused"], [pupilCompleted, "completed"]]) {
        const denied = await app.inject({
          method: "PATCH",
          url: "/api/v1/trainer/attendance",
          payload: { session_id: sessionId, pupil_id: pupilId, status: "present" }
        });
        assert.equal(denied.statusCode, 404, membershipStatus + " membership must not be writable: " + denied.body);
        assert.equal(denied.json().error.code, "NOT_FOUND");
      }
    });

    await withApp(trainerTwo, async (app) => {
      const groups = await app.inject({ method: "GET", url: "/api/v1/me/groups" });
      assert.deepEqual(groups.json().items.map((row) => row.group_id), [groupTwoId]);
      const crossGroupAttendance = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: sessionId, pupil_id: pupilOne, status: "absent" }
      });
      assert.equal(crossGroupAttendance.statusCode, 404, crossGroupAttendance.body);
    });

    mark("verify owner revocation immediately removes guardian, trainer and student access");
    await withApp(owner, async (app) => {
      for (const [url, id] of [
        ["/api/v1/admin/family-guardians/" + guardianLinkOne + "/revoke", guardianLinkOne],
        ["/api/v1/admin/group-trainer-assignments/" + trainerAssignmentOne + "/revoke", trainerAssignmentOne],
        ["/api/v1/admin/student-identities/" + studentLinkId + "/revoke", studentLinkId]
      ]) {
        const revoked = await app.inject({ method: "PATCH", url, payload: {} });
        assert.equal(revoked.statusCode, 200, revoked.body);
        assert.equal(revoked.json().revoked, true);
      }
    });

    await withApp(parentOne, async (app) => {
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

    await withApp(trainer, async (app) => {
      const [pupils, groups, sessions] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/groups" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" })
      ]);
      assert.deepEqual(pupils.json().items, []);
      assert.deepEqual(groups.json().items, []);
      assert.deepEqual(sessions.json().items, []);
      const attendanceAfterRevoke = await app.inject({
        method: "PATCH",
        url: "/api/v1/trainer/attendance",
        payload: { session_id: sessionId, pupil_id: pupilOne, status: "absent" }
      });
      assert.equal(attendanceAfterRevoke.statusCode, 404, attendanceAfterRevoke.body);
    });

    await withApp(student, async (app) => {
      const [pupils, memberships, sessions] = await Promise.all([
        app.inject({ method: "GET", url: "/api/v1/me/pupils" }),
        app.inject({ method: "GET", url: "/api/v1/me/group-memberships" }),
        app.inject({ method: "GET", url: "/api/v1/me/sessions" })
      ]);
      assert.deepEqual(pupils.json().items, []);
      assert.deepEqual(memberships.json().items, []);
      assert.deepEqual(sessions.json().items, []);
    });

    await withApp(parentTwo, async (app) => {
      const families = await app.inject({ method: "GET", url: "/api/v1/me/families" });
      assert.deepEqual(families.json().items.map((row) => row.family_id), [familyTwo]);
    });
    await withApp(trainerTwo, async (app) => {
      const groups = await app.inject({ method: "GET", url: "/api/v1/me/groups" });
      assert.deepEqual(groups.json().items.map((row) => row.group_id), [groupTwoId]);
    });

    mark("verify transaction-local identity does not leak between pooled requests");
    await runtime.query("BEGIN");
    const afterCommit = await runtime.query("SELECT pupil_id FROM school.pupils");
    assert.equal(afterCommit.rowCount, 0);
    await runtime.query("COMMIT");
  } catch (error) {
    try { await runtime.query("ROLLBACK"); } catch { /* Keep originating failure. */ }
    throw error;
  } finally {
    mark("cleanup synthetic relational fixtures");
    for (const app of scopedRequests) {
      try { await app.close(); } catch { /* Preserve the originating test failure. */ }
    }
    runtime.release();
    admin.release();
    if (fixturesCreated) {
      await adminPool.query("DELETE FROM school.audit_events WHERE resource_id = ANY($1::uuid[])", [[attendanceOne, attendanceTwo, attendanceThree, attendancePaused, attendanceCompleted, attendanceCancelled, guardianLinkOne, trainerAssignmentOne, studentLinkId, ...(attendanceCreatedId ? [attendanceCreatedId] : [])]]);
      await adminPool.query("DELETE FROM school.attendance_records WHERE session_id = ANY($1::uuid[])", [[sessionId, sessionTwoId, sessionThreeId, cancelledSessionId]]);
      await adminPool.query("DELETE FROM school.group_sessions WHERE session_id = ANY($1::uuid[])", [[sessionId, sessionTwoId, sessionThreeId, cancelledSessionId]]);
      await adminPool.query("DELETE FROM school.group_memberships WHERE group_id = ANY($1::uuid[])", [[groupId, groupTwoId]]);
      await adminPool.query("DELETE FROM school.group_trainer_assignments WHERE group_id = ANY($1::uuid[])", [[groupId, groupTwoId]]);
      await adminPool.query("DELETE FROM school.training_groups WHERE group_id = ANY($1::uuid[])", [[groupId, groupTwoId]]);
      await adminPool.query("DELETE FROM school.student_identity_links WHERE pupil_id = ANY($1::uuid[])", [[pupilOne, pupilTwo, pupilThree]]);
      await adminPool.query("DELETE FROM school.family_pupils WHERE pupil_id = ANY($1::uuid[])", [[pupilOne, pupilTwo, pupilThree]]);
      await adminPool.query("DELETE FROM school.family_guardians WHERE family_id = ANY($1::uuid[])", [[familyOne, familyTwo]]);
      await adminPool.query("DELETE FROM school.pupils WHERE pupil_id = ANY($1::uuid[])", [[pupilOne, pupilTwo, pupilThree, pupilPaused, pupilCompleted]]);
      await adminPool.query("DELETE FROM school.families WHERE family_id = ANY($1::uuid[])", [[familyOne, familyTwo]]);
      await adminPool.query(
        "DELETE FROM school.user_role_assignments WHERE user_id = ANY($1::text[])",
        [[owner, parentOne, parentTwo, trainer, trainerTwo, student]]
      );
    }
    await runtimePool.end();
    await adminPool.end();
  }
});
