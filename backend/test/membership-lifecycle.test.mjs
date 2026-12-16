import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { buildApp } from "../src/server.mjs";

const groupId = "11111111-1111-4111-8111-111111111111";
const pupilId = "22222222-2222-4222-8222-222222222222";
const membershipId = "33333333-3333-4333-8333-333333333333";
const userId = "synthetic-membership-owner-123456";

function authAs(id = userId) {
  return {
    api: {
      async getSession() {
        return {
          user: { id, name: "Synthetic membership owner", email: "membership-owner@example.invalid" },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

function membershipPool({ roles = ["owner"], current = null, projectionRows = [], eventRows = [] } = {}) {
  const calls = [];
  let active = current ? { ...current } : null;
  let createdCount = 0;
  const client = {
    async query(sql, params = []) {
      const q = String(sql);
      calls.push({ q, params });
      if (q.includes("SELECT pg_current_xact_id()::text AS transaction_id")) return { rowCount: 1, rows: [{ transaction_id: "424242" }] };
      if (q.includes("set_config('app.identity_user_b64'")) return { rowCount: 1, rows: [{}] };
      if (q.includes("SELECT role FROM school.user_role_assignments")) {
        return { rowCount: roles.length, rows: roles.map((role) => ({ role })) };
      }
      if (q.includes("SELECT group_id FROM school.training_groups")) return { rowCount: 1, rows: [{ group_id: params[0] }] };
      if (q.includes("SELECT pupil_id FROM school.pupils")) return { rowCount: 1, rows: [{ pupil_id: params[0] }] };
      if (q.includes("SELECT group_membership_id, group_id, pupil_id, status, starts_on, ends_on, cancelled_at")) {
        return active ? { rowCount: 1, rows: [{ ...active }] } : { rowCount: 0, rows: [] };
      }
      if (q.includes("UPDATE school.group_memberships SET status = 'completed'")) {
        if (active) active.status = "completed";
        return { rowCount: active ? 1 : 0, rows: [] };
      }
      if (q.includes("UPDATE school.group_memberships SET status = $1")) {
        if (active) {
          active = {
            ...active,
            status: params[0],
            starts_on: params[1],
            ends_on: params[2],
            cancelled_at: params[0] === "cancelled" ? new Date() : active.cancelled_at
          };
          return { rowCount: 1, rows: [{ ...active }] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (q.includes("INSERT INTO school.group_memberships")) {
        createdCount += 1;
        const renewal = q.includes("VALUES ($1, $2, 'active', $3, $4)");
        const row = renewal
          ? { group_membership_id: randomUUID(), group_id: params[0], pupil_id: params[1], status: "active", starts_on: params[2], ends_on: params[3], cancelled_at: null, created_at: new Date() }
          : { group_membership_id: membershipId, group_id: params[0], pupil_id: params[1], status: params[2] || "active", starts_on: params[3], ends_on: params[4], cancelled_at: null, created_at: new Date() };
        if (renewal) active = row;
        return { rowCount: 1, rows: [row] };
      }
      if (q.includes("school.membership_ledger_projection")) return { rowCount: projectionRows.length, rows: projectionRows };
      if (q.includes("school.get_membership_lifecycle_events")) {
        const isAdmin = roles.some((role) => ["owner", "admin"].includes(role));
        const rows = isAdmin ? eventRows : eventRows.map(({ reason, actor_user_id, request_id, ...safe }) => safe);
        return { rowCount: rows.length, rows };
      }
      if (q.includes("INSERT INTO school.membership_lifecycle_events")) return { rowCount: 1, rows: [] };
      if (q.includes("INSERT INTO school.audit_events")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  return {
    calls,
    get active() { return active; },
    get createdCount() { return createdCount; },
    async connect() { return client; },
    async query() { return { rowCount: 1, rows: [] }; },
    async end() {}
  };
}

test("creates active membership and append-only created event", async () => {
  const pool = membershipPool();
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/group-memberships",
    payload: { group_id: groupId, pupil_id: pupilId, starts_on: "2026-12-14", ends_on: "2027-06-30" }
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().item.status, "active");
  const event = pool.calls.find((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events"));
  assert.equal(event.params[1], "created");
  assert.equal(event.params[3], "active");
  assert.ok(pool.calls.some((call) => call.q.includes("INSERT INTO school.audit_events")));
  await app.close();
});

test("active membership can be paused and resumed with distinct lifecycle events", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "active", starts_on: "2026-01-01", ends_on: "2027-01-01", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const pause = await app.inject({
    method: "PATCH", url: "/api/v1/admin/group-memberships/" + membershipId,
    payload: { status: "paused", reason: "Temporary pause" }
  });
  assert.equal(pause.statusCode, 200, pause.body);
  assert.equal(pause.json().item.status, "paused");
  let event = pool.calls.find((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events"));
  assert.equal(event.params[1], "paused");

  const resume = await app.inject({
    method: "PATCH", url: "/api/v1/admin/group-memberships/" + membershipId,
    payload: { status: "active", reason: "Resume" }
  });
  assert.equal(resume.statusCode, 200, resume.body);
  event = pool.calls.filter((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events")).at(-1);
  assert.equal(event.params[1], "resumed");
  await app.close();
});

test("cancellation is terminal and records cancelled_at", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "active", starts_on: "2026-01-01", ends_on: "2027-01-01", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const cancel = await app.inject({
    method: "PATCH", url: "/api/v1/admin/group-memberships/" + membershipId,
    payload: { status: "cancelled", reason: "Cancelled by owner" }
  });
  assert.equal(cancel.statusCode, 200, cancel.body);
  assert.equal(cancel.json().item.status, "cancelled");
  assert.ok(cancel.json().item.cancelled_at);
  const event = pool.calls.find((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events"));
  assert.equal(event.params[1], "cancelled");

  const terminal = await app.inject({
    method: "PATCH", url: "/api/v1/admin/group-memberships/" + membershipId,
    payload: { status: "active" }
  });
  assert.equal(terminal.statusCode, 409);
  assert.equal(terminal.json().error.code, "MEMBERSHIP_TERMINAL");
  await app.close();
});

test("expired membership renewal creates a new active term and links both histories", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "active", starts_on: "2025-01-01", ends_on: "2025-12-31", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "POST", url: "/api/v1/admin/group-memberships/" + membershipId + "/renew",
    payload: { starts_on: "2026-12-14", ends_on: "2027-06-30", reason: "New term" }
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().item.status, "active");
  assert.equal(response.json().renewed_from_membership_id, membershipId);
  const events = pool.calls.filter((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events"));
  assert.deepEqual(events.map((event) => event.params[1]), ["expired", "renewed", "created"]);
  assert.equal(pool.active.status, "active");
  await app.close();
});

test("paused membership whose inclusive end date passed is expired and can renew", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "paused", starts_on: "2025-01-01", ends_on: "2025-12-31", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "POST", url: "/api/v1/admin/group-memberships/" + membershipId + "/renew",
    payload: { starts_on: "2026-12-14", ends_on: "2027-06-30" }
  });
  assert.equal(response.statusCode, 201, response.body);
  const expiryEvent = pool.calls.find((call) => call.q.includes("INSERT INTO school.membership_lifecycle_events"));
  assert.equal(expiryEvent.params[1], "expired");
  assert.equal(expiryEvent.params[2], "paused");
  assert.equal(expiryEvent.params[3], "completed");
  await app.close();
});

test("expired paused membership cannot be resumed without extending or renewing", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "paused", starts_on: "2025-01-01", ends_on: "2025-12-31", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "PATCH", url: "/api/v1/admin/group-memberships/" + membershipId,
    payload: { status: "active" }
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "MEMBERSHIP_EXPIRED");
  await app.close();
});

test("unexpired or paused membership cannot be renewed", async () => {
  const pool = membershipPool({ current: {
    group_membership_id: membershipId, group_id: groupId, pupil_id: pupilId,
    status: "active", starts_on: "2026-01-01", ends_on: "2030-01-01", cancelled_at: null
  } });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "POST", url: "/api/v1/admin/group-memberships/" + membershipId + "/renew",
    payload: { starts_on: "2030-01-02", ends_on: "2030-06-30" }
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "MEMBERSHIP_NOT_RENEWABLE");
  await app.close();
});

test("admin ledger reconciliation exposes provisional balance and review flags", async () => {
  const pool = membershipPool({
    projectionRows: [{
      group_membership_id: membershipId,
      currency: "RUB",
      candidate_balance_minor: 700,
      unclassified_adjustments_minor: 50,
      unclassified_adjustment_count: 1,
      needs_review: true,
      balance_basis: "PROVISIONAL_SIGN_RULES"
    }]
  });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({ method: "GET", url: "/api/v1/admin/membership-ledger/reconciliation" });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().items[0].candidate_balance_minor, 700);
  assert.equal(response.json().items[0].needs_review, true);
  assert.match(response.json().balance_note, /PROVISIONAL ONLY/);
  await app.close();
});

test("owner lifecycle history includes operational event details", async () => {
  const pool = membershipPool({
    roles: ["owner"],
    eventRows: [{
      membership_event_id: randomUUID(),
      membership_id: membershipId,
      event_type: "cancelled",
      reason: "Owner-approved cancellation",
      actor_user_id: userId,
      request_id: "request-123"
    }]
  });
  const app = await buildApp({ dbPool: pool, authInstance: authAs(), enableRateLimit: false });
  const response = await app.inject({
    method: "GET", url: "/api/v1/me/group-memberships/" + membershipId + "/events"
  });
  assert.equal(response.statusCode, 200, response.body);
  const eventQuery = pool.calls.find((call) => call.q.includes("school.get_membership_lifecycle_events"));
  assert.ok(eventQuery, "Lifecycle route must use the database privacy function");
  assert.equal(response.json().items[0].reason, "Owner-approved cancellation");
  assert.equal(response.json().items[0].actor_user_id, userId);
  assert.equal(response.json().items[0].request_id, "request-123");
  await app.close();
});

test("membership lifecycle event history is scoped by database RLS", async () => {
  const pool = membershipPool({
    roles: [],
    eventRows: [{ membership_event_id: randomUUID(), membership_id: membershipId, event_type: "paused", reason: null }]
  });
  const app = await buildApp({ dbPool: pool, authInstance: authAs("synthetic-parent-123456"), enableRateLimit: false });
  const response = await app.inject({
    method: "GET", url: "/api/v1/me/group-memberships/" + membershipId + "/events"
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.equal(response.json().items[0].event_type, "paused");
  const eventQuery = pool.calls.find((call) => call.q.includes("school.get_membership_lifecycle_events"));
  assert.ok(eventQuery, "Parent timeline must use the database privacy function");
  assert.equal("reason" in response.json().items[0], false);
  assert.equal("actor_user_id" in response.json().items[0], false);
  assert.equal("request_id" in response.json().items[0], false);
  await app.close();
});
