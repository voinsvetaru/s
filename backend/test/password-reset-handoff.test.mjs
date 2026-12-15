import test from "node:test";
import assert from "node:assert/strict";
import {
  issuePasswordResetHandoff,
  validateRecoveryInput,
  validateResetRedirect
} from "../scripts/create-password-reset-handoff.mjs";

const baseInput = {
  email: "synthetic@example.invalid",
  actorUserId: "synthetic-owner-123456",
  confirmation: "ISSUE PASSWORD RESET HANDOFF",
  trustedOrigins: ["https://voinsvetaru.github.io"]
};

function harness({ actorAllowed = true, accountExists = true, resetUrl = "https://auth.example.invalid/reset?token=synthetic-secret" } = {}) {
  const calls = [];
  const client = {
    async query(sql, params = []) { calls.push({ sql: String(sql), params }); return { rowCount: 1, rows: [] }; },
    release() {}
  };
  const pool = {
    calls,
    async query(sql, params = []) {
      const q = String(sql);
      calls.push({ sql: q, params });
      if (q.includes("JOIN auth.\"user\"")) return { rowCount: actorAllowed ? 1 : 0, rows: actorAllowed ? [{ role: "owner" }] : [] };
      if (q.includes("FROM auth.\"user\"")) return { rowCount: accountExists ? 1 : 0, rows: accountExists ? [{ id: "synthetic-target-123456" }] : [] };
      return { rowCount: 0, rows: [] };
    },
    async connect() { return client; }
  };
  const authCalls = [];
  const authApi = {
    async requestPasswordReset(args) { authCalls.push(args); }
  };
  return { pool, authApi, authCalls };
}

test("recovery input requires a valid email, active operator id and exact confirmation", () => {
  assert.deepEqual(validateRecoveryInput(baseInput), {
    email: "synthetic@example.invalid",
    actorUserId: "synthetic-owner-123456"
  });
  assert.throws(() => validateRecoveryInput({ ...baseInput, email: "not-an-email" }), /e-mail/);
  assert.throws(() => validateRecoveryInput({ ...baseInput, actorUserId: "short" }), /ID/);
  assert.throws(() => validateRecoveryInput({ ...baseInput, confirmation: "yes" }), /подтверждение/i);
});

test("redirect must use an exact trusted HTTPS origin", () => {
  assert.equal(
    validateResetRedirect("https://voinsvetaru.github.io/s/reset-password.html", baseInput.trustedOrigins),
    "https://voinsvetaru.github.io/s/reset-password.html"
  );
  assert.throws(() => validateResetRedirect("https://evil.example/reset", baseInput.trustedOrigins), /trusted HTTPS/);
  assert.throws(() => validateResetRedirect("https://voinsvetaru.github.io/reset?token=leak", baseInput.trustedOrigins), /trusted HTTPS/);
});

test("authorized operator creates a one-time reset handoff and audit without storing the URL", async () => {
  const h = harness();
  const result = await issuePasswordResetHandoff({
    ...h,
    input: baseInput,
    redirectTo: "https://voinsvetaru.github.io/s/reset-password.html",
    getHandoff: () => ({ url: "https://auth.example.invalid/reset-password", token: "synthetic-secret" })
  });
  assert.equal(result.issued, true);
  assert.equal(result.userId, "synthetic-target-123456");
  assert.equal(result.resetUrl, "https://voinsvetaru.github.io/s/reset-password.html?token=synthetic-secret");
  assert.deepEqual(h.authCalls[0].body, {
    email: "synthetic@example.invalid",
    redirectTo: "https://voinsvetaru.github.io/s/reset-password.html"
  });
  const audit = h.pool.calls.find((call) => call.sql.includes("school.account_recovery.handoff_created"));
  assert.ok(audit);
  assert.deepEqual(audit.params.slice(0, 2), ["synthetic-owner-123456", "synthetic-target-123456"]);
  assert.equal(JSON.stringify(audit.params).includes("synthetic-secret"), false);
});

test("non-owner/admin cannot issue a password reset handoff", async () => {
  const h = harness({ actorAllowed: false });
  await assert.rejects(
    issuePasswordResetHandoff({
      ...h,
      input: baseInput,
      redirectTo: "https://voinsvetaru.github.io/s/reset-password.html",
      getHandoff: () => ({ url: "https://auth.example.invalid/reset-password", token: "synthetic-secret" })
    }),
    /owner\/admin/
  );
  assert.equal(h.authCalls.length, 0);
});

test("missing or inactive account yields no link and no audit", async () => {
  const h = harness({ accountExists: false });
  const result = await issuePasswordResetHandoff({
    ...h,
    input: baseInput,
    redirectTo: "https://voinsvetaru.github.io/s/reset-password.html",
    getHandoff: () => null
  });
  assert.deepEqual(result, { issued: false });
  assert.equal(h.pool.calls.some((call) => call.sql.includes("school.account_recovery.handoff_created")), false);
});
