import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID, randomBytes } from "node:crypto";
import { auth as runtimeAuth } from "../src/auth.mjs";
import { auth as operatorAuth, operatorPool } from "../src/auth-operator.mjs";
import { config } from "../src/config.mjs";
import { createPool } from "../src/db.mjs";
import { buildApp } from "../src/server.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

test("same-origin HTTP sign-in, HttpOnly session, sign-out and database expiry", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(config.databaseUrl, "DATABASE_URL must be configured");
  assert.ok(config.betterAuthUrl, "BETTER_AUTH_URL must be configured");
  assert.ok(config.trustedOrigins.includes(new URL(config.betterAuthUrl).origin),
    "The same-origin test URL must be trusted");

  const origin = new URL(config.betterAuthUrl).origin;
  const port = Number(new URL(origin).port || (origin.startsWith("https:") ? 443 : 80));
  const host = new URL(origin).hostname;
  const suffix = randomUUID();
  const email = "session-" + suffix + "@example.invalid";
  const password = randomBytes(32).toString("base64url");
  let userId = null;
  let app = null;
  let runtimePool = null;

  const cleanup = async () => {
    if (userId) {
      await operatorPool.query("DELETE FROM school.audit_events WHERE actor_user_id = $1", [userId]);
      await operatorPool.query("DELETE FROM school.user_role_assignments WHERE user_id = $1", [userId]);
      await operatorPool.query('DELETE FROM auth."session" WHERE "userId" = $1', [userId]);
      await operatorPool.query('DELETE FROM auth."account" WHERE "userId" = $1', [userId]);
      await operatorPool.query('DELETE FROM auth."user" WHERE id = $1', [userId]);
    }
  };

  try {
    const created = await operatorAuth.api.createUser({
      body: { name: "Synthetic session lifecycle user", email, password, role: "user" }
    });
    userId = created?.user?.id || created?.id;
    assert.ok(userId, "Better Auth operator API must return the synthetic user ID");

    await operatorPool.query(
      "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) " +
      "VALUES ($1, 'parent', 'school', 'ci-session-fixture')",
      [userId]
    );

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
      body: JSON.stringify({ email, password })
    });
    const signInBody = await signIn.text();
    assert.equal(signIn.status, 200, "same-origin email sign-in must succeed: " + signInBody);

    const setCookies = typeof signIn.headers.getSetCookie === "function"
      ? signIn.headers.getSetCookie()
      : [signIn.headers.get("set-cookie")].filter(Boolean);
    const sessionCookie = setCookies.find((value) => value.toLowerCase().includes("session_token"));
    assert.ok(sessionCookie, "sign-in must set a session cookie");
    assert.match(sessionCookie, /HttpOnly/i, "session cookie must be HttpOnly");
    assert.match(sessionCookie, /SameSite=Lax/i, "session cookie must use SameSite=Lax");
    if (config.nodeEnv === "production") {
      assert.match(sessionCookie, /Secure/i, "production session cookie must be Secure");
    }

    const cookieHeader = setCookies.map((value) => value.split(";")[0]).join("; ");
    const me = await fetch(origin + "/api/v1/me", {
      headers: { cookie: cookieHeader, origin }
    });
    assert.equal(me.status, 200, "the browser session must authorize the protected API");
    const identity = await me.json();
    assert.equal(identity.user.id, userId);
    assert.deepEqual(identity.roles, ["parent"]);
    assert.equal(identity.capabilities.can_manage_leads, false);

    const signedOut = await fetch(origin + "/api/auth/sign-out", {
      method: "POST",
      headers: { cookie: cookieHeader, origin, "content-type": "application/json" },
      body: JSON.stringify({})
    });
    assert.equal(signedOut.status, 200, "sign-out must revoke the server session");

    const afterSignOut = await fetch(origin + "/api/v1/me", {
      headers: { cookie: cookieHeader, origin }
    });
    assert.equal(afterSignOut.status, 401, "a signed-out cookie must no longer authorize API access");

    const secondSignIn = await fetch(origin + "/api/auth/sign-in/email", {
      method: "POST",
      headers: { origin, "content-type": "application/json" },
      body: JSON.stringify({ email, password })
    });
    assert.equal(secondSignIn.status, 200, "a fresh session must be issued after sign-in");
    const secondCookies = typeof secondSignIn.headers.getSetCookie === "function"
      ? secondSignIn.headers.getSetCookie()
      : [secondSignIn.headers.get("set-cookie")].filter(Boolean);
    const secondCookieHeader = secondCookies.map((value) => value.split(";")[0]).join("; ");

    await operatorPool.query(
      'UPDATE auth."session" SET "expiresAt" = now() - interval \'1 second\' WHERE "userId" = $1',
      [userId]
    );
    const afterExpiry = await fetch(origin + "/api/v1/me", {
      headers: { cookie: secondCookieHeader, origin }
    });
    assert.equal(afterExpiry.status, 401, "an expired database session must not authorize the protected API");
  } finally {
    if (app) await app.close();
    if (runtimePool) await runtimePool.end();
    await cleanup();
  }
});
