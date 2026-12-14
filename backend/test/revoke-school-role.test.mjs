import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { validateRevokeInput, revokeSchoolRole } from "../scripts/revoke-school-role.mjs";

const actor = "synthetic-owner-123456";
const assignmentId = "a6c99578-249c-4d77-9eab-996f1d9b18a5";
const valid = { actorUserId: actor, assignmentId, confirmation: "REVOKE SCHOOL ROLE" };

test("validates explicit owner actor, assignment UUID and exact confirmation", () => {
  assert.equal(validateRevokeInput(valid).assignmentId, assignmentId);
  assert.throws(() => validateRevokeInput({ ...valid, actorUserId: "x" }), /ID действующего owner/);
  assert.throws(() => validateRevokeInput({ ...valid, assignmentId: "not-a-uuid" }), /UUID/);
  assert.throws(() => validateRevokeInput({ ...valid, confirmation: "yes" }), /REVOKE SCHOOL ROLE/);
});

test("refuses privileged database identities before opening a transaction", async () => {
  let connected = false;
  const pool = { async query() { return { rowCount: 1, rows: [{ current_user: "postgres", rolsuper: true, rolbypassrls: true }] }; },
    async connect() { connected = true; } };
  await assert.rejects(revokeSchoolRole({ pool, input: valid }), /school_owner/);
  assert.equal(connected, false);
});

test("revokes a non-owner role and appends an audit event in the same transaction", async () => {
  const seen = [];
  const client = {
    async query(sql, params = []) {
      const q = String(sql); seen.push({ q, params });
      if (q.includes("SELECT assignment_id, user_id FROM school.user_role_assignments")) {
        return { rowCount: 1, rows: [{ assignment_id: randomUUID(), user_id: actor }] };
      }
      if (q.includes("WHERE ura.user_id = $1 AND ura.role = 'owner'")) return { rowCount: 1, rows: [{ assignment_id: randomUUID() }] };
      if (q.includes("WHERE assignment_id = $1 AND scope_type = 'school'")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId, user_id: "synthetic-parent-123456", role: "parent" }] };
      }
      if (q.startsWith("UPDATE school.user_role_assignments")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId, user_id: "synthetic-parent-123456", role: "parent" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const pool = {
    async query() { return { rowCount: 1, rows: [{ current_user: "school_owner", rolsuper: false, rolbypassrls: false }] }; },
    async connect() { return client; }
  };
  const result = await revokeSchoolRole({ pool, input: valid });
  assert.deepEqual(result, { revoked: true, assignmentId, userId: "synthetic-parent-123456", role: "parent" });
  assert.ok(seen.some(x => x.q === "BEGIN"));
  assert.ok(seen.some(x => x.q.includes("pg_advisory_xact_lock")));
  assert.ok(seen.some(x => x.q.startsWith("INSERT INTO school.audit_events") && x.params.includes("school.role.revoked.parent")));
  assert.ok(seen.some(x => x.q === "COMMIT"));
});

test("protects the final active owner and rolls back without writing an audit event", async () => {
  const seen = [];
  const client = {
    async query(sql) {
      const q = String(sql); seen.push(q);
      if (q.includes("SELECT assignment_id, user_id FROM school.user_role_assignments")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId, user_id: "synthetic-last-owner-123456" }] };
      }
      if (q.includes("WHERE ura.user_id = $1 AND ura.role = 'owner'")) return { rowCount: 1, rows: [{ assignment_id: assignmentId }] };
      if (q.includes("WHERE assignment_id = $1 AND scope_type = 'school'")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId, user_id: "synthetic-last-owner-123456", role: "owner" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const pool = {
    async query() { return { rowCount: 1, rows: [{ current_user: "school_owner", rolsuper: false, rolbypassrls: false }] }; },
    async connect() { return client; }
  };
  await assert.rejects(revokeSchoolRole({ pool, input: { ...valid, actorUserId: "synthetic-other-owner-123456" } }), /последнюю активную роль owner/);
  assert.ok(seen.includes("ROLLBACK"));
  assert.ok(!seen.some(q => q.startsWith("INSERT INTO school.audit_events")));
  assert.ok(!seen.some(q => q.startsWith("UPDATE school.user_role_assignments")));
});

test("refuses self-revocation even when another owner exists", async () => {
  const seen = [];
  const client = {
    async query(sql) {
      const q = String(sql); seen.push(q);
      if (q.includes("SELECT assignment_id, user_id FROM school.user_role_assignments")) {
        return { rowCount: 2, rows: [{ assignment_id: assignmentId, user_id: actor }, { assignment_id: randomUUID(), user_id: "another-owner-123456" }] };
      }
      if (q.includes("WHERE ura.user_id = $1 AND ura.role = 'owner'")) return { rowCount: 1, rows: [{ assignment_id: assignmentId }] };
      if (q.includes("WHERE assignment_id = $1 AND scope_type = 'school'")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId, user_id: actor, role: "owner" }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const pool = {
    async query() { return { rowCount: 1, rows: [{ current_user: "school_owner", rolsuper: false, rolbypassrls: false }] }; },
    async connect() { return client; }
  };
  await assert.rejects(revokeSchoolRole({ pool, input: valid }), /собственную роль/);
  assert.ok(seen.includes("ROLLBACK"));
});
