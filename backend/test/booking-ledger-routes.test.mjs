import test from "node:test";
import assert from "node:assert/strict";
import { buildApp } from "../src/server.mjs";

const bookingId = "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const sessionId = "c4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const pupilId = "d4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const membershipId = "e4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const ledgerId = "f4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
const key = "a4c9c463-139c-4b88-b31e-9e1c8d0d6f94";

function harness({ role = "owner", capacity = 2, confirmed = 0, membershipStatus = "active" } = {}) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      const q = String(sql).replace(/\s+/g, " ").trim();
      calls.push({ sql: q, params });
      if (q.includes("SELECT pg_current_xact_id()::text AS transaction_id")) return { rowCount: 1, rows: [{ transaction_id: "424242" }] };
      if (q.includes("set_config('app.identity_user_b64'")) return { rowCount: 1, rows: [{}] };
      if (q === "SELECT role FROM school.user_role_assignments WHERE user_id = $1 AND scope_type = 'school' AND revoked_at IS NULL ORDER BY role") {
        return { rowCount: 1, rows: [{ role }] };
      }
      if (q.includes("INSERT INTO school.session_bookings")) {
        return { rowCount: 1, rows: [{ session_booking_id: bookingId, session_id: sessionId, pupil_id: pupilId, membership_id: membershipId, status: "requested", created_at: "2026-12-12T00:00:00.000Z" }] };
      }
      if (q.includes("SELECT session_id FROM school.session_bookings")) return { rowCount: 1, rows: [{ session_id: sessionId }] };
      if (q.includes("FROM school.group_sessions WHERE session_id = $1 FOR UPDATE")) {
        return { rowCount: 1, rows: [{ session_id: sessionId, status: "scheduled", capacity }] };
      }
      if (q.includes("membership_status") && q.includes("FROM school.session_bookings sb")) {
        return { rowCount: 1, rows: [{ session_booking_id: bookingId, status: "requested", membership_status: membershipStatus, starts_on: null, ends_on: null, session_date: "2027-01-01" }] };
      }
      if (q.includes("SELECT count(*)::integer AS confirmed_count FROM school.session_bookings")) {
        return { rowCount: 1, rows: [{ confirmed_count: confirmed }] };
      }
      if (q.includes("UPDATE school.session_bookings SET status = 'confirmed'")) {
        return { rowCount: 1, rows: [{ session_booking_id: bookingId, status: "confirmed", confirmed_at: "2026-12-12T00:00:00.000Z" }] };
      }
      if (q.includes("UPDATE school.session_bookings SET status = 'cancelled'")) {
        return { rowCount: 1, rows: [{ session_booking_id: bookingId }] };
      }
      if (q.includes("UPDATE school.group_sessions SET capacity")) return { rowCount: 1, rows: [{ session_id: sessionId, capacity: params[0] }] };
      if (q.includes("school.admin_membership_ledger_lookup")) {
        if (q.includes("admin_membership_ledger_lookup($1, NULL, NULL)")) {
          return { rowCount: 1, rows: [{ ledger_entry_id: ledgerId, membership_id: membershipId, pupil_id: pupilId, amount_minor: "2500", currency: "RUB", entry_type: "payment" }] };
        }
        return { rowCount: 0, rows: [] };
      }
      if (q.includes("INSERT INTO school.membership_ledger_entries")) {
        return { rowCount: 1, rows: [{ ledger_entry_id: ledgerId, reverses_entry_id: ledgerId, amount_minor: "2500", currency: "RUB", effective_at: "2026-12-12T00:00:00.000Z", created_at: "2026-12-12T00:00:00.000Z" }] };
      }
      if (q.includes("INSERT INTO school.audit_events")) return { rowCount: 1, rows: [] };
      return { rowCount: 0, rows: [] };
    },
    release() {}
  };
  const pool = {
    calls,
    async connect() { return client; },
    async query() { return { rowCount: 1, rows: [{ ok: true }] }; },
    async end() {}
  };
  const authInstance = { api: { async getSession() {
    return { user: { id: "synthetic-owner-12345", name: "Synthetic", email: "synthetic@example.invalid" } };
  } } };
  return { pool, calls, authInstance };
}

async function appFor(options) {
  const h = harness(options);
  const app = await buildApp({ dbPool: h.pool, authInstance: h.authInstance, enableRateLimit: false });
  return { ...h, app };
}

test("member ledger read requests only columns granted to the runtime role", async () => {
  const { app, calls } = await appFor({ role: "parent" });
  const response = await app.inject({
    method: "GET",
    url: "/api/v1/me/membership-ledger"
  });
  assert.equal(response.statusCode, 200, response.body);
  const query = calls.find((call) => call.sql.includes("FROM school.membership_ledger_entries ORDER BY effective_at DESC"));
  assert.ok(query, "member ledger query must execute");
  assert.doesNotMatch(query.sql, /external_reference|description|idempotency_key|created_by_user_id/);
  await app.close();
});

test("booking request is authenticated, idempotent-keyed and audited", async () => {
  const { app, calls } = await appFor({});
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/me/session-bookings",
    payload: { session_id: sessionId, pupil_id: pupilId, idempotency_key: key }
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.equal(response.json().item.status, "requested");
  assert.ok(calls.some((call) => call.sql.includes("INSERT INTO school.session_bookings")));
  assert.ok(calls.some((call) => call.params[1] === "session_booking.requested"));
  await app.close();
});

test("admin confirmation locks the session before checking capacity", async () => {
  const { app, calls } = await appFor({ capacity: 2, confirmed: 1 });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/session-bookings/" + bookingId + "/confirm",
    payload: {}
  });
  assert.equal(response.statusCode, 200, response.body);
  const lock = calls.findIndex((call) => call.sql.includes("group_sessions WHERE session_id = $1 FOR UPDATE"));
  const count = calls.findIndex((call) => call.sql.includes("count(*)::integer AS confirmed_count"));
  assert.ok(lock >= 0 && count > lock, "capacity count must follow the row lock");
  assert.ok(calls.some((call) => call.params[1] === "session_booking.confirmed"));
  await app.close();
});

test("confirmation rejects a membership that became inactive after request", async () => {
  const { app } = await appFor({ membershipStatus: "paused" });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/session-bookings/" + bookingId + "/confirm",
    payload: {}
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "MEMBERSHIP_INACTIVE");
  await app.close();
});

test("full sessions reject confirmation with a stable conflict code", async () => {
  const { app } = await appFor({ capacity: 1, confirmed: 1 });
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/session-bookings/" + bookingId + "/confirm",
    payload: {}
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "SESSION_FULL");
  await app.close();
});

test("parent cannot use admin capacity controls", async () => {
  const { app, calls } = await appFor({ role: "parent" });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/admin/group-sessions/" + sessionId + "/capacity",
    payload: { capacity: 12 }
  });
  assert.equal(response.statusCode, 403);
  assert.equal(calls.some((call) => call.sql.includes("UPDATE school.group_sessions SET capacity")), false);
  await app.close();
});

test("admin can cancel an outstanding booking with an audit event", async () => {
  const { app, calls } = await appFor({});
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/session-bookings/" + bookingId + "/cancel",
    payload: {}
  });
  assert.equal(response.statusCode, 200, response.body);
  assert.ok(calls.some((call) => call.sql.includes("UPDATE school.session_bookings SET status = 'cancelled'")));
  assert.ok(calls.some((call) => call.params[1] === "session_booking.admin_cancelled"));
  await app.close();
});

test("capacity cannot be reduced below confirmed reservations", async () => {
  const { app } = await appFor({ capacity: 5, confirmed: 3 });
  const response = await app.inject({
    method: "PATCH",
    url: "/api/v1/admin/group-sessions/" + sessionId + "/capacity",
    payload: { capacity: 2 }
  });
  assert.equal(response.statusCode, 409);
  assert.equal(response.json().error.code, "CAPACITY_BELOW_CONFIRMED");
  await app.close();
});

test("ledger reversal appends a compensating row and never updates the source", async () => {
  const { app, calls } = await appFor({});
  const response = await app.inject({
    method: "POST",
    url: "/api/v1/admin/membership-ledger-entries/" + ledgerId + "/reverse",
    payload: { idempotency_key: key, effective_at: "2026-12-14T12:00:00+03:00" }
  });
  assert.equal(response.statusCode, 201, response.body);
  assert.ok(calls.some((call) => call.sql.includes("INSERT INTO school.membership_ledger_entries")));
  assert.ok(calls.some((call) => call.sql.includes("pg_advisory_xact_lock")), "reversal must serialize by transaction advisory lock without requiring UPDATE privilege");
  assert.equal(calls.some((call) => call.sql.includes("FROM school.membership_ledger_entries WHERE ledger_entry_id = $1 FOR UPDATE")), false, "append-only ledger reversal must not request UPDATE row-lock privileges");
  assert.equal(calls.some((call) => /UPDATE school\.membership_ledger_entries|DELETE FROM school\.membership_ledger_entries/.test(call.sql)), false);
  assert.ok(calls.some((call) => call.params[1] === "membership_ledger.entry_reversed"));
  await app.close();
});
