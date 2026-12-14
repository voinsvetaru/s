import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server.mjs";

function fakePool({ roles = [], pupils = [], attendanceUpdateRows = 0, sessionStatus = "scheduled", assignableAccount = true, failAudit = false } = {}) {
  const calls = [];
  let connectCount = 0;
  const client = {
    async query(sql, params = []) {
      const text = String(sql);
      if (text.includes("SELECT gs.session_id")) {
        return { rowCount: attendanceUpdateRows, rows: attendanceUpdateRows ? [{ session_id: "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94", status: sessionStatus }] : [] };
      }
      calls.push({ sql: text, params });
      if (text.includes("SELECT pg_current_xact_id()::text AS transaction_id")) return { rowCount: 1, rows: [{ transaction_id: "424242" }] };
      if (text.includes("set_config('app.identity_user_b64'")) return { rowCount: 1, rows: [{}] };
      if (text.includes("INSERT INTO school.families")) return { rowCount: 1, rows: [{ family_id: "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823", family_label: params[0], status: params[1] || "active", created_at: "2026-12-11T00:00:00.000Z" }] };
      if (text.includes("INSERT INTO school.pupils")) return { rowCount: 1, rows: [{ pupil_id: "a2dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", display_name: params[0], status: params[1] || "active", created_at: "2026-12-11T00:00:00.000Z" }] };
      if (text.includes("INSERT INTO school.family_pupils")) return { rowCount: 1, rows: [{ family_pupil_link_id: "b1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", family_id: params[0], pupil_id: params[1], relationship_label: params[2], created_at: "2026-12-11T00:00:00.000Z" }] };
      if (text.includes("INSERT INTO school.training_groups")) return { rowCount: 1, rows: [{ group_id: "c1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", group_name: params[0], status: params[1] || "active", created_at: "2026-12-11T00:00:00.000Z" }] };
      if (text.includes("INSERT INTO school.group_memberships")) return { rowCount: 1, rows: [{ group_membership_id: "d1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", group_id: params[0], pupil_id: params[1], status: params[2] || "active", starts_on: params[3], ends_on: params[4] }] };
      if (text.includes("INSERT INTO school.group_sessions")) return { rowCount: 1, rows: [{ session_id: "e1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", group_id: params[0], starts_at: params[1], ends_at: params[2], location_label: params[3], status: params[4] || "scheduled" }] };
      if (text.includes("SELECT family_id FROM school.families")) return { rowCount: 1, rows: [{ family_id: params[0] }] };
      if (text.includes("SELECT pupil_id FROM school.pupils")) return { rowCount: 1, rows: [{ pupil_id: params[0] }] };
      if (text.includes("SELECT group_id FROM school.training_groups")) return { rowCount: 1, rows: [{ group_id: params[0] }] };
      if (text.includes("school.can_assign_active_school_role")) {
        return { rowCount: 1, rows: [{ allowed: assignableAccount }] };
      }
      if (text.includes("INSERT INTO school.family_guardians")) {
        return { rowCount: 1, rows: [{ guardian_link_id: "f1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", family_id: params[0], guardian_user_id: params[1], relationship_label: params[2] }] };
      }
      if (text.includes("INSERT INTO school.group_trainer_assignments")) {
        return { rowCount: 1, rows: [{ trainer_assignment_id: "f2dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", group_id: params[0], trainer_user_id: params[1] }] };
      }
      if (text.includes("INSERT INTO school.student_identity_links")) {
        return { rowCount: 1, rows: [{ student_link_id: "f3dfe7eb-30b2-4e8b-9c3e-88cce8607fbf", user_id: params[0], pupil_id: params[1] }] };
      }
      if (text.includes("SELECT role FROM school.user_role_assignments")) {
        return { rowCount: roles.length, rows: roles.map((role) => ({ role })) };
      }
      if (text.includes("SELECT pupil_id, display_name, status FROM school.pupils")) {
        return { rowCount: pupils.length, rows: pupils };
      }
      if (text.includes("INSERT INTO school.attendance_records")) {
        return { rowCount: 1, rows: [{ attendance_id: "c5f96d33-310c-4a80-86d8-c3e0e62e5e09" }] };
      }
      if (text.includes("INSERT INTO school.audit_events") && failAudit) throw new Error("synthetic audit storage failure");
      if (text.includes("INSERT INTO school.audit_events")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  return {
    calls,
    get connectCount() { return connectCount; },
    async connect() { connectCount += 1; return client; },
    async query() { return { rowCount: 1, rows: [{ ok: 1 }] }; },
    async end() {}
  };
}

function authAs(id) {
  return {
    api: {
      async getSession() {
        return {
          user: { id, name: "Synthetic user", email: "synthetic@example.invalid" },
          session: { expiresAt: "2026-12-11T10:00:00.000Z" }
        };
      }
    }
  };
}

const groupId = "a6c99578-249c-4d77-9eab-996f1d9b18a5";
const pupilId = "a2dfe7eb-30b2-4e8b-9c3e-88cce8607fbf";
const sessionId = "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94";

test("authenticated parent reads only RLS-filtered pupil rows through the server identity", async () => {
  const pool = fakePool({
    roles: ["parent"],
    pupils: [{ pupil_id: pupilId, display_name: "Synthetic pupil", status: "active" }]
  });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-parent-id"), enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/me/pupils" });
  assert.equal(response.statusCode, 200);
  assert.equal(response.json().items.length, 1);
  const identity = pool.calls.find((call) => call.sql.includes("set_config('app.identity_user_b64'"));
  assert.equal(Buffer.from(identity.params[0], "base64url").toString("utf8"), "synthetic-parent-id");
  assert.equal(identity.params.length, 6);
  await app.close();
});

test("anonymous requests cannot read private pupils", async () => {
  const pool = fakePool();
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/me/pupils" });
  assert.equal(response.statusCode, 401);
  assert.equal(pool.connectCount, 0);
  await app.close();
});

test("parent cannot submit attendance updates", async () => {
  const pool = fakePool({ roles: ["parent"], attendanceUpdateRows: 1 });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-parent-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "present" }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.attendance_records")), false);
  await app.close();
});

test("assigned trainer can create or update attendance and writes audit event", async () => {
  const pool = fakePool({ roles: ["trainer"], attendanceUpdateRows: 1 });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-trainer-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "present" }
  });
  assert.equal(response.statusCode, 200);
  const upsert = pool.calls.find((call) => call.sql.includes("INSERT INTO school.attendance_records"));
  assert.ok(upsert.sql.includes("ON CONFLICT (session_id, pupil_id) DO UPDATE"));
  assert.deepEqual(upsert.params, [sessionId, pupilId, "present", "synthetic-trainer-id"]);
  const audit = pool.calls.find((call) => call.sql.includes("INSERT INTO school.audit_events"));
  assert.ok(audit);
  assert.equal(audit.params[0], "synthetic-trainer-id");
  await app.close();
});


test("trainer cannot change attendance for a cancelled session", async () => {
  const pool = fakePool({ roles: ["trainer"], attendanceUpdateRows: 1, sessionStatus: "cancelled" });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-trainer-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "present" }
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "SESSION_CANCELLED");
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.attendance_records")), false);
  await app.close();
});

test("owner can make a controlled attendance correction for a cancelled session", async () => {
  const pool = fakePool({ roles: ["owner"], attendanceUpdateRows: 1, sessionStatus: "cancelled" });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "excused" }
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.ok(pool.calls.some((call) => call.sql.includes("INSERT INTO school.attendance_records")));
  await app.close();
});

test("attendance route rejects unexpected client-controlled fields", async () => {
  const pool = fakePool({ roles: ["trainer"], attendanceUpdateRows: 1 });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-trainer-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "present", recorded_by_user_id: "admin" }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.attendance_records")), false);
  await app.close();
});

test("trainer with no visible attendance cannot distinguish another group's record", async () => {
  const pool = fakePool({ roles: ["trainer"], attendanceUpdateRows: 0 });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-trainer-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/trainer/attendance",
    payload: { session_id: sessionId, pupil_id: pupilId, status: "absent" }
  });
  assert.equal(response.statusCode, 404);
  await app.close();
});


test("admin can create a family with server-derived identity and audit", async () => {
  const pool = fakePool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/families",
    payload: { family_label: "Synthetic family" }
  });
  assert.equal(response.statusCode, 201);
  assert.equal(response.json().item.family_label, "Synthetic family");
  const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO school.families"));
  assert.deepEqual(insert.params, ["Synthetic family", null]);
  const audit = pool.calls.find((call) => call.sql.includes("INSERT INTO school.audit_events"));
  assert.equal(audit.params[0], "synthetic-admin-id");
  assert.equal(audit.params[1], "school.family.created");
  await app.close();
});

test("parent cannot create school records and request remains write-free", async () => {
  const pool = fakePool({ roles: ["parent"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-parent-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/pupils",
    payload: { display_name: "Synthetic pupil" }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.pupils")), false);
  await app.close();
});

test("admin membership route validates dates and links only existing active records", async () => {
  const pool = fakePool({ roles: ["owner"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/group-memberships",
    payload: {
      group_id: groupId,
      pupil_id: pupilId,
      starts_on: "2026-12-15",
      ends_on: "2026-12-10"
    }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.group_memberships")), false);
  await app.close();
});

test("admin session route enforces end after start", async () => {
  const pool = fakePool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/group-sessions",
    payload: {
      group_id: groupId,
      starts_at: "2026-12-12T18:00:00Z",
      ends_at: "2026-12-12T17:00:00Z"
    }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.group_sessions")), false);
  await app.close();
});


test("admin relationship lists use scoped SQL and expose only the relation identifiers required to manage them", async () => {
  const pool = fakePool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  for (const [url, marker] of [
    ["/api/v1/me/family-pupils", "FROM school.family_pupils fp"],
    ["/api/v1/me/family-guardians", "FROM school.family_guardians fg"],
    ["/api/v1/me/group-trainer-assignments", "FROM school.group_trainer_assignments gta"],
    ["/api/v1/me/student-identities", "FROM school.student_identity_links sil"]
  ]) {
    const response = await app.inject({ method: "GET", url });
    assert.equal(response.statusCode, 200, response.body);
    assert.deepEqual(response.json().items, []);
    assert.ok(pool.calls.some((call) => call.sql.includes(marker)));
  }
  await app.close();
});


test("admin links a pre-provisioned parent account to a family and audits the grant", async () => {
  const pool = fakePool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/family-guardians",
    payload: { family_id: "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823", guardian_user_id: "synthetic-parent-user-12345", relationship_label: "parent" }
  });
  assert.equal(response.statusCode, 201, response.body);
  const roleCheck = pool.calls.find((call) => call.sql.includes("school.can_assign_active_school_role"));
  assert.deepEqual(roleCheck.params, ["synthetic-parent-user-12345", "parent"]);
  const insert = pool.calls.find((call) => call.sql.includes("INSERT INTO school.family_guardians"));
  assert.deepEqual(insert.params, ["36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823", "synthetic-parent-user-12345", "parent"]);
  const audit = pool.calls.find((call) => call.sql.includes("INSERT INTO school.audit_events"));
  assert.equal(audit.params[1], "school.family_guardian.linked");
  await app.close();
});

test("admin can assign trainer and student accounts only after role check", async () => {
  const pool = fakePool({ roles: ["owner"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-id"), enableRateLimit: false });
  const trainer = await app.inject({
    method: "POST",
    url: "/api/v1/admin/group-trainer-assignments",
    payload: { group_id: groupId, trainer_user_id: "synthetic-trainer-user-12345" }
  });
  assert.equal(trainer.statusCode, 201, trainer.body);
  const student = await app.inject({
    method: "POST",
    url: "/api/v1/admin/student-identities",
    payload: { user_id: "synthetic-student-user-12345", pupil_id: pupilId }
  });
  assert.equal(student.statusCode, 201, student.body);
  const roleChecks = pool.calls.filter((call) => call.sql.includes("school.can_assign_active_school_role"));
  assert.deepEqual(roleChecks.map((call) => call.params).sort((a,b)=>a[1].localeCompare(b[1])), [
    ["synthetic-student-user-12345", "student"],
    ["synthetic-trainer-user-12345", "trainer"]
  ]);
  await app.close();
});

test("admin cannot link an account without the expected active school role", async () => {
  const pool = fakePool({ roles: ["admin"], assignableAccount: false });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/family-guardians",
    payload: { family_id: "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823", guardian_user_id: "synthetic-student-user-12345" }
  });
  assert.equal(response.statusCode, 404);
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.family_guardians")), false);
  await app.close();
});

test("parent cannot create account relationships", async () => {
  const pool = fakePool({ roles: ["parent"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-parent-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/student-identities",
    payload: { user_id: "synthetic-student-user-12345", pupil_id: pupilId }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(pool.calls.some((call) => call.sql.includes("school.can_assign_active_school_role")), false);
  await app.close();
});


test("school directory creation rejects whitespace-only names after normalization", async () => {
  const pool = fakePool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const cases = [
    { url: "/api/v1/admin/families", payload: { family_label: "  " }, code: "INVALID_LABEL", insert: "INSERT INTO school.families" },
    { url: "/api/v1/admin/pupils", payload: { display_name: "  " }, code: "INVALID_NAME", insert: "INSERT INTO school.pupils" },
    { url: "/api/v1/admin/groups", payload: { group_name: "  " }, code: "INVALID_NAME", insert: "INSERT INTO school.training_groups" }
  ];
  for (const item of cases) {
    const response = await app.inject({ method: "POST", url: item.url, payload: item.payload });
    assert.equal(response.statusCode, 400, response.body);
    assert.equal(response.json().error.code, item.code);
    assert.equal(pool.calls.some((call) => call.sql.includes(item.insert)), false);
  }
  await app.close();
});

test("family relationship creation rejects whitespace-only relationship labels", async () => {
  const pool = fakePool({ roles: ["owner"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/family-pupils",
    payload: {
      family_id: "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823",
      pupil_id: pupilId,
      relationship_label: " "
    }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVALID_RELATIONSHIP");
  assert.equal(pool.calls.some((call) => call.sql.includes("INSERT INTO school.family_pupils")), false);
  await app.close();
});


test("school mutation rolls back when its audit insert fails", async () => {
  const pool = fakePool({ roles: ["admin"], failAudit: true });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-id"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/families",
    payload: { family_label: "Synthetic atomicity family" }
  });
  assert.equal(response.statusCode, 500);
  assert.equal(response.json().error.code, "INTERNAL_ERROR");
  assert.ok(pool.calls.some((call) => call.sql === "BEGIN"));
  assert.ok(pool.calls.some((call) => call.sql.includes("INSERT INTO school.families")));
  assert.ok(pool.calls.some((call) => call.sql.includes("INSERT INTO school.audit_events")));
  assert.ok(pool.calls.some((call) => call.sql === "ROLLBACK"));
  assert.equal(pool.calls.some((call) => call.sql === "COMMIT"), false);
  await app.close();
});


test("parent, trainer and student cannot invoke owner/admin create, update or revoke routes", async () => {
  const familyId = "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823";
  const linkId = "b1dfe7eb-30b2-4e8b-9c3e-88cce8607fbf";
  for (const role of ["parent", "trainer", "student"]) {
    const pool = fakePool({ roles: [role] });
    const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-" + role + "-id"), enableRateLimit: false });
    const [create, update, revoke] = await Promise.all([
      app.inject({ method: "POST", url: "/api/v1/admin/families", payload: { family_label: "Must be denied" } }),
      app.inject({ method: "PATCH", url: "/api/v1/admin/families/" + familyId, payload: { family_label: "Must not change" } }),
      app.inject({ method: "PATCH", url: "/api/v1/admin/family-pupils/" + linkId + "/revoke", payload: {} })
    ]);
    for (const response of [create, update, revoke]) {
      assert.equal(response.statusCode, 403, role + " must be denied: " + response.body);
    }
    assert.equal(pool.calls.some((call) =>
      call.sql.includes("INSERT INTO school.families") ||
      call.sql.includes("UPDATE school.families") ||
      call.sql.includes("UPDATE school.family_pupils")
    ), false);
    await app.close();
  }
});

test("parent, trainer and student cannot mutate any admin resource by guessed object ID", async () => {
  const id = "36d45d1c-b2c0-4d8d-9e6c-9d490e5ba823";
  const requests = [
    { method: "PATCH", url: "/api/v1/admin/families/" + id, payload: { family_label: "Forbidden" } },
    { method: "PATCH", url: "/api/v1/admin/pupils/" + id, payload: { display_name: "Forbidden" } },
    { method: "PATCH", url: "/api/v1/admin/groups/" + id, payload: { group_name: "Forbidden" } },
    { method: "PATCH", url: "/api/v1/admin/group-memberships/" + id, payload: { status: "paused" } },
    { method: "PATCH", url: "/api/v1/admin/group-sessions/" + id, payload: { status: "cancelled" } },
    { method: "PATCH", url: "/api/v1/admin/family-pupils/" + id + "/revoke", payload: {} },
    { method: "PATCH", url: "/api/v1/admin/family-guardians/" + id + "/revoke", payload: {} },
    { method: "PATCH", url: "/api/v1/admin/group-trainer-assignments/" + id + "/revoke", payload: {} },
    { method: "PATCH", url: "/api/v1/admin/student-identities/" + id + "/revoke", payload: {} }
  ];
  for (const role of ["parent", "trainer", "student"]) {
    const pool = fakePool({ roles: [role] });
    const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-" + role + "-id"), enableRateLimit: false });
    const responses = await Promise.all(requests.map((request) => app.inject(request)));
    for (const response of responses) {
      assert.equal(response.statusCode, 403, role + " must be denied: " + response.body);
    }
    assert.equal(pool.calls.some((call) =>
      /^(INSERT INTO|UPDATE school\.)/.test(call.sql.trim())
    ), false, role + " must not reach a school mutation query");
    await app.close();
  }
});
