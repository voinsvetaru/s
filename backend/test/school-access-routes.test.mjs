import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server.mjs";

function fakePool({ roles = [], pupils = [], attendanceUpdateRows = 0 } = {}) {
  const calls = [];
  let connectCount = 0;
  const client = {
    async query(sql, params = []) {
      const text = String(sql);
      if (text.includes("SELECT gs.session_id")) {
        return { rowCount: attendanceUpdateRows, rows: attendanceUpdateRows ? [{ session_id: "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94" }] : [] };
      }
      calls.push({ sql: text, params });
      if (text.includes("SELECT role FROM school.user_role_assignments")) {
        return { rowCount: roles.length, rows: roles.map((role) => ({ role })) };
      }
      if (text.includes("SELECT pupil_id, display_name, status FROM school.pupils")) {
        return { rowCount: pupils.length, rows: pupils };
      }
      if (text.includes("INSERT INTO school.attendance_records")) {
        return { rowCount: 1, rows: [{ attendance_id: "c5f96d33-310c-4a80-86d8-c3e0e62e5e09" }] };
      }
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
  const identity = pool.calls.find((call) => call.sql.includes("set_config('app.user_id'"));
  assert.deepEqual(identity.params, ["synthetic-parent-id"]);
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
