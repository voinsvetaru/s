import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { auth as runtimeAuth } from "../src/auth.mjs";
import { auth as operatorAuth, operatorPool, consumePasswordResetHandoff } from "../src/auth-operator.mjs";
import { config } from "../src/config.mjs";
import { createPool } from "../src/db.mjs";
import { buildApp } from "../src/server.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

test("password reset is one-time, uses the approved redirect and revokes all sessions", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(config.databaseUrl);
  assert.ok(config.betterAuthUrl);
  const origin = new URL(config.betterAuthUrl).origin;
  assert.ok(config.trustedOrigins.includes(origin));
  const port = Number(new URL(origin).port || (origin.startsWith("https:") ? 443 : 80));
  const host = new URL(origin).hostname;
  const suffix = randomUUID();
  const email = "password-reset-" + suffix + "@example.invalid";
  const oldPassword = randomBytes(32).toString("base64url");
  const newPassword = randomBytes(32).toString("base64url");
  let userId = null;
  let app = null;
  let runtimePool = null;

  const cleanup = async () => {
    if (!userId) return;
    await operatorPool.query('DELETE FROM auth."session" WHERE "userId" = $1', [userId]);
    await operatorPool.query('DELETE FROM auth.verification WHERE identifier = $1', [email]);
    await operatorPool.query('DELETE FROM auth."account" WHERE "userId" = $1', [userId]);
    await operatorPool.query('DELETE FROM auth."user" WHERE id = $1', [userId]);
  };

  try {
    const created = await operatorAuth.api.createUser({
      body: { name: "Synthetic password reset user", email, password: oldPassword, role: "user" }
    });
    userId = created?.user?.id || created?.id;
    assert.ok(userId);

    runtimePool = createPool(config.databaseUrl, { max: 2 });
    app = await buildApp({
      dbPool: runtimePool,
      authInstance: runtimeAuth,
      trustedOrigins: [origin],
      enableRateLimit: false
    });
    await app.listen({ host, port });

    const signIn = await fetch(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password: oldPassword })
    });
    assert.equal(signIn.status, 200, await signIn.text());
    const before = await operatorPool.query('SELECT count(*)::int AS count FROM auth."session" WHERE "userId" = $1', [userId]);
    assert.ok(before.rows[0].count >= 1, "sign-in must create a persisted session");

    await operatorAuth.api.requestPasswordReset({
      body: { email, redirectTo: origin + "/s/reset-password.html" }
    });
    const handoff = consumePasswordResetHandoff();
    assert.ok(handoff?.token, "operator auth must capture a reset token without sending email");
    const token = handoff.token;

    const reset = await fetch(origin + "/api/auth/reset-password", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token, newPassword })
    });
    assert.equal(reset.status, 200, await reset.text());

    const after = await operatorPool.query('SELECT count(*)::int AS count FROM auth."session" WHERE "userId" = $1', [userId]);
    assert.equal(after.rows[0].count, 0, "password reset must revoke all persisted sessions");

    const replay = await fetch(origin + "/api/auth/reset-password", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ token, newPassword: oldPassword })
    });
    assert.notEqual(replay.status, 200, "a reset token must be single-use");

    const oldSignIn = await fetch(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password: oldPassword })
    });
    assert.notEqual(oldSignIn.status, 200, "the old password must no longer authenticate");

    const newSignIn = await fetch(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password: newPassword })
    });
    assert.equal(newSignIn.status, 200, "the new password must authenticate");
  } finally {
    if (app) await app.close();
    if (runtimePool) await runtimePool.end();
    await cleanup();
  }
});
