import test from "node:test";
import assert from "node:assert/strict";
import { findUnassignedAuthAccounts, maskEmail } from "../scripts/report-unassigned-auth-accounts.mjs";

const flags = { current_user: "school_owner", rolsuper: false, rolbypassrls: false };

test("masks email addresses without exposing local part", () => {
  assert.equal(maskEmail("alexander@example.com"), "al***@example.com");
  assert.equal(maskEmail("ab@example.com"), "a*@example.com");
});

test("reports stale, recent and relationship-mismatch accounts without mutations", async () => {
  const calls = [];
  const pool = { async query(sql) {
    calls.push(sql);
    if (sql.includes("FROM pg_roles")) return { rows: [flags] };
    return { rows: [
      { id: "old-user-12345678", email: "old.person@example.com", created_at: "2026-12-10T00:00:00Z", banned: false, has_active_relationship: false },
      { id: "new-user-12345678", email: "new.person@example.com", created_at: "2026-12-14T10:00:00Z", banned: false, has_active_relationship: false },
      { id: "mismatch-user-123456", email: "linked@example.com", created_at: "2026-12-01T00:00:00Z", banned: false, has_active_relationship: true }
    ] };
  } };
  const report = await findUnassignedAuthAccounts(pool, { now: "2026-12-14T12:00:00Z", staleAfterHours: 24 });
  assert.equal(report.total, 3);
  assert.equal(report.stale, 1);
  assert.equal(report.relationshipMismatch, 1);
  assert.equal(report.accounts[0].classification, "STALE_UNASSIGNED");
  assert.equal(report.accounts[1].classification, "RECENT_UNASSIGNED");
  assert.equal(report.accounts[2].classification, "REVIEW_RELATIONSHIP_WITHOUT_ROLE");
  assert.equal(report.action, "REPORT_ONLY_NO_ACCOUNT_OR_ROLE_WAS_CHANGED");
  assert.equal(calls.length, 2);
  assert.ok(calls.every((sql) => !/\\b(UPDATE|DELETE|INSERT)\\b/i.test(sql)));
});

test("refuses privileged or unexpected database identities", async () => {
  const pool = { async query() { return { rows: [{ ...flags, rolsuper: true }] }; } };
  await assert.rejects(findUnassignedAuthAccounts(pool), /school_owner/);
});

test("validates stale threshold", async () => {
  const pool = { async query() { return { rows: [flags] }; } };
  await assert.rejects(findUnassignedAuthAccounts(pool, { staleAfterHours: 0 }), /between 1 and 8760/);
});
