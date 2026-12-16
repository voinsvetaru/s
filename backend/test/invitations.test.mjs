import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { buildApp } from "../src/server.mjs";

const invitationId = "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const familyId = "a6c99578-249c-4d77-9eab-996f1d9b18a5";
const userId = "synthetic-invitee-123456";
const email = "synthetic@example.invalid";

function authAs(id = userId, address = email) {
  return {
    api: {
      async getSession() {
        return {
          user: { id, name: "Synthetic invitation user", email: address },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

function invitationPool({
  roles = ["owner"],
  accountAllowed = true,
  duplicate = false,
  acceptResult = [{ invitation_id: invitationId, role: "parent" }],
  acceptError = null,
  listRows = [{ invitation_id: invitationId, email, role: "parent", target_type: "family", target_id: familyId, status: "pending" }]
} = {}) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      const q = String(sql);
      calls.push({ q, params });
      if (q.includes("SELECT pg_current_xact_id()::text AS transaction_id")) return { rowCount: 1, rows: [{ transaction_id: "424242" }] };
      if (q.includes("set_config('app.identity_user_b64'")) return { rowCount: 1, rows: [{}] };
      if (q.includes("SELECT role FROM school.user_role_assignments")) {
        return { rowCount: roles.length, rows: roles.map((role) => ({ role })) };
      }
      if (q.includes("FROM school.user_invitations ORDER BY created_at DESC")) {
        return { rowCount: listRows.length, rows: listRows };
      }
      if (q.includes("SELECT family_id FROM school.families")) {
        return { rowCount: 1, rows: [{ family_id: params[0] }] };
      }
      if (q.includes("SELECT group_id FROM school.training_groups")) {
        return { rowCount: 1, rows: [{ group_id: params[0] }] };
      }
      if (q.includes("SELECT pupil_id FROM school.pupils")) {
        return { rowCount: 1, rows: [{ pupil_id: params[0] }] };
      }
      if (q.includes("school.has_active_auth_email")) {
        return { rowCount: 1, rows: [{ allowed: accountAllowed }] };
      }
      if (q.includes("SELECT invitation_id FROM school.user_invitations")) {
        return { rowCount: duplicate ? 1 : 0, rows: duplicate ? [{ invitation_id: randomUUID() }] : [] };
      }
      if (q.includes("INSERT INTO school.user_invitations")) {
        return {
          rowCount: 1,
          rows: [{
            invitation_id: invitationId,
            email: params[0],
            role: params[1],
            target_type: params[2],
            target_id: params[3],
            expires_at: params[6],
            created_at: new Date().toISOString()
          }]
        };
      }
      if (q.includes("UPDATE school.user_invitations")) {
        return { rowCount: 1, rows: [{ invitation_id: invitationId }] };
      }
      if (q.includes("school.accept_user_invitation")) {
        if (acceptError) throw acceptError;
        return { rowCount: acceptResult.length, rows: acceptResult };
      }
      if (q.includes("INSERT INTO school.audit_events")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  return {
    calls,
    async connect() { return client; },
    async query() { return { rowCount: 1, rows: [] }; },
    async end() {}
  };
}

test("owner can list invitation states without exposing token hashes", async () => {
  const pool = invitationPool({
    roles: ["owner"],
    listRows: [
      { invitation_id: invitationId, email, role: "parent", target_type: "family", target_id: familyId, status: "pending" },
      { invitation_id: randomUUID(), email: "other@example.invalid", role: "admin", target_type: "school", target_id: null, status: "accepted" }
    ]
  });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-123456"), enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/admin/invitations" });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().items.length, 2);
  assert.equal(response.json().items[0].status, "pending");
  assert.equal(response.json().items[1].status, "accepted");
  assert.doesNotMatch(response.body, /token_hash/);
  await app.close();
});

test("owner creates a pre-provisioned parent invitation; raw token is returned once and only hash is stored", async () => {
  const pool = invitationPool({ roles: ["owner"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-123456"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/invitations",
    payload: { email, role: "parent", target_id: familyId, expires_in_hours: 48 }
  });
  assert.equal(response.statusCode, 201, response.body);
  const body = response.json();
  assert.equal(body.item.invitation_id, invitationId);
  assert.equal(body.item.role, "parent");
  assert.equal(body.item.target_type, "family");
  assert.equal(body.delivery, "NOT_SENT_MANUAL_SECURE_HANDOFF_REQUIRED");
  assert.match(body.token, /^[A-Za-z0-9_-]{43}$/);
  const insert = pool.calls.find((call) => call.q.includes("INSERT INTO school.user_invitations"));
  assert.equal(insert.params[0], email);
  assert.equal(insert.params[4], createHash("sha256").update(body.token).digest("hex"));
  assert.notEqual(insert.params[4], body.token);
  const audit = pool.calls.find((call) => call.q.includes("INSERT INTO school.audit_events"));
  assert.ok(audit);
  assert.ok(!JSON.stringify(audit.params).includes(body.token));
  await app.close();
});

test("admin cannot create an owner or admin invitation", async () => {
  const pool = invitationPool({ roles: ["admin"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-admin-123456"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/invitations",
    payload: { email, role: "owner" }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(response.json().error.code, "OWNER_APPROVAL_REQUIRED");
  assert.equal(pool.calls.some((call) => call.q.includes("INSERT INTO school.user_invitations")), false);
  await app.close();
});

test("invitation creation refuses an account that does not exist or is banned", async () => {
  const pool = invitationPool({ accountAllowed: false });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-123456"), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/invitations",
    payload: { email, role: "admin" }
  });
  assert.equal(response.statusCode, 404);
  assert.equal(response.json().error.code, "ACCOUNT_NOT_FOUND");
  await app.close();
});

test("authenticated invitee accepts using the session email and token hash", async () => {
  const pool = invitationPool({ roles: [] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const token = "A".repeat(43);
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/invitations/accept",
    payload: { token }
  });
  assert.equal(response.statusCode, 200, response.body + " calls=" + JSON.stringify(pool.calls));
  assert.deepEqual(response.json(), { accepted: true, invitation_id: invitationId, role: "parent" });
  const accept = pool.calls.find((call) => call.q.includes("school.accept_user_invitation"));
  assert.deepEqual(accept.params.slice(0, 3), [
    createHash("sha256").update(token).digest("hex"),
    userId,
    email
  ]);
  assert.ok(accept.params[3], "request ID must be passed for transactional audit");
  await app.close();
});

test("invalid, expired, revoked, replayed or wrong-account invitation errors are generic", async () => {
  const pool = invitationPool({ roles: [], acceptError: Object.assign(new Error("specific token state"), { code: "22023" }) });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/invitations/accept",
    payload: { token: "B".repeat(43) }
  });
  assert.equal(response.statusCode, 400);
  assert.equal(response.json().error.code, "INVITATION_INVALID");
  assert.doesNotMatch(response.body, /specific token state/);
  await app.close();
});

test("owner can revoke a pending invitation and the mutation is audited", async () => {
  const pool = invitationPool({ roles: ["owner"] });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-owner-123456"), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/admin/invitations/" + invitationId + "/revoke",
    payload: {}
  });
  assert.equal(response.statusCode, 200, response.body + " calls=" + JSON.stringify(pool.calls));
  assert.deepEqual(response.json(), { revoked: true });
  assert.ok(pool.calls.some((call) => call.q.includes("UPDATE school.user_invitations")));
  assert.ok(pool.calls.some((call) => call.q.includes("INSERT INTO school.audit_events")));
  await app.close();
});

test("anonymous invite acceptance is denied before database access", async () => {
  const pool = invitationPool({ roles: [] });
  const app = await buildApp({ dbPool: pool, enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/invitations/accept",
    payload: { token: "C".repeat(43) }
  });
  assert.equal(response.statusCode, 401);
  assert.equal(pool.calls.length, 0);
  await app.close();
});
