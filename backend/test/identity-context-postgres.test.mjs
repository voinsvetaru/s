import test from "node:test";
import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import pg from "pg";
import { setIdentityContext } from "../src/db.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

function signingKey() {
  const encoded = process.env.IDENTITY_CONTEXT_HMAC_KEY || "";
  const key = Buffer.from(encoded, "base64");
  assert.equal(key.length, 32, "CI identity context key must be 32 bytes");
  return key;
}

function signatureFor(userB64, transactionId, issuedAt, nonce, requestId) {
  const payload = "v1|" + userB64 + "|" + transactionId + "|" + issuedAt + "|" + nonce + "|" + requestId;
  return createHmac("sha256", signingKey()).update(payload, "utf8").digest("hex");
}

test("signed database identity rejects forged, tampered, expired and replayed contexts", {
  skip: !enabled,
  timeout: 30_000
}, async () => {
  assert.ok(process.env.DATABASE_URL, "DATABASE_URL must use school_runtime");
  assert.ok(process.env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL must use school_owner");
  const options = { max: 1, connectionTimeoutMillis: 5_000, statement_timeout: 8_000 };
  const runtimePool = new Pool({ connectionString: process.env.DATABASE_URL, ...options });
  const operatorPool = new Pool({ connectionString: process.env.MIGRATION_DATABASE_URL, ...options });
  const client = await runtimePool.connect();

  try {
    const role = await client.query("SELECT session_user AS role");
    assert.equal(role.rows[0].role, "school_runtime");

    await client.query("BEGIN");
    // A caller-writable legacy GUC alone is not an authenticated identity.
    await client.query("SELECT set_config('app.user_id', $1, true)", ["synthetic-forged-owner"]);
    let result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    result = await client.query("SELECT count(*)::int AS count FROM school.user_role_assignments WHERE user_id = school.current_user_id()");
    assert.equal(result.rows[0].count, 0);

    const valid = await setIdentityContext(client, "synthetic-signed-parent-" + randomUUID(), randomUUID());
    const assertionState = await client.query(
      "SELECT session_user, current_setting('app.identity_user_b64', true) AS user_b64, " +
      "current_setting('app.identity_xid', true) AS xid, " +
      "current_setting('app.identity_issued_at', true) AS issued_at, " +
      "current_setting('app.identity_nonce', true) AS nonce, " +
      "current_setting('app.identity_request_id', true) AS request_id, " +
      "current_setting('app.identity_signature', true) AS signature, " +
      "pg_current_xact_id()::text AS current_xid"
    );
    assert.equal(assertionState.rows[0].session_user, "school_runtime");
    assert.equal(assertionState.rows[0].xid, assertionState.rows[0].current_xid);
    assert.equal(assertionState.rows[0].user_b64, valid.userB64);
    assert.equal(assertionState.rows[0].issued_at, valid.issuedAt);
    assert.equal(assertionState.rows[0].nonce, valid.nonce);
    assert.equal(assertionState.rows[0].request_id, valid.requestId);
    const canonical = "v1|" + valid.userB64 + "|" + valid.transactionId + "|" + valid.issuedAt + "|" + valid.nonce + "|" + valid.requestId;
    const nodeDigest = createHmac("sha256", signingKey()).update(canonical, "utf8").digest("hex");
    assert.equal(assertionState.rows[0].signature, nodeDigest);
    const databaseDigest = await client.query(
      "SELECT encode(public.hmac(convert_to($1, 'UTF8'), $2, 'sha256'), 'hex') AS digest",
      [canonical, signingKey()]
    );
    assert.equal(databaseDigest.rows[0].digest, nodeDigest);
    const storedKey = await operatorPool.query("SELECT secret FROM school.identity_context_key WHERE singleton = true");
    assert.equal(storedKey.rowCount, 1);
    assert.deepEqual(storedKey.rows[0].secret, signingKey(), "DB verification key must match backend key bytes");
    const databaseKeyDigest = await client.query(
      "SELECT encode(public.hmac(convert_to($1, 'UTF8'), $2, 'sha256'), 'hex') AS digest",
      [canonical, storedKey.rows[0].secret]
    );
    assert.equal(databaseKeyDigest.rows[0].digest, nodeDigest, "HMAC with the stored database key must match Node");
    const formatChecks = await client.query(
      "SELECT " +
      "current_setting('app.identity_user_b64', true) ~ '^[A-Za-z0-9_-]{1,512}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS user_ok, " +
      "current_setting('app.identity_xid', true) ~ '^[0-9]{1,20}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS xid_format_ok, " +
      "current_setting('app.identity_issued_at', true) ~ '^[0-9]{10}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS issued_format_ok, " +
      "current_setting('app.identity_nonce', true) ~ '^[A-Za-z0-9_-]{22}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS nonce_ok, " +
      "current_setting('app.identity_request_id', true) ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS request_ok, " +
      "current_setting('app.identity_signature', true) ~ '^[0-9a-f]{64}
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
 AS signature_ok, " +
      "(current_setting('app.identity_issued_at', true)::bigint BETWEEN floor(extract(epoch FROM clock_timestamp()))::bigint - 120 AND floor(extract(epoch FROM clock_timestamp()))::bigint + 30) AS time_ok, " +
      "convert_from(decode(translate(current_setting('app.identity_user_b64', true), '-_', '+/') || repeat('=', (4 - (length(current_setting('app.identity_user_b64', true)) % 4)) % 4), 'base64'), 'UTF8') AS decoded_user"
    );
    assert.equal(formatChecks.rows[0].user_ok, true);
    assert.equal(formatChecks.rows[0].xid_format_ok, true);
    assert.equal(formatChecks.rows[0].issued_format_ok, true);
    assert.equal(formatChecks.rows[0].nonce_ok, true);
    assert.equal(formatChecks.rows[0].request_ok, true);
    assert.equal(formatChecks.rows[0].signature_ok, true);
    assert.equal(formatChecks.rows[0].time_ok, true);
    assert.equal(formatChecks.rows[0].decoded_user, Buffer.from(valid.userB64, "base64url").toString("utf8"));
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, Buffer.from(valid.userB64, "base64url").toString("utf8"));

    // Tampering with the principal while retaining the old signature fails closed.
    await client.query("SELECT set_config('app.identity_user_b64', $1, true)", [Buffer.from("synthetic-forged-owner").toString("base64url")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // Signature mutation fails closed.
    const validAgain = await setIdentityContext(client, "synthetic-signed-user-" + randomUUID(), randomUUID());
    await client.query("SELECT set_config('app.identity_signature', $1, true)", [validAgain.signature.replace(/^./, validAgain.signature[0] === "0" ? "1" : "0")]);
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // An otherwise correctly signed assertion older than the accepted window fails.
    const expired = await setIdentityContext(client, "synthetic-expired-user-" + randomUUID(), randomUUID());
    const expiredAt = String(Math.floor(Date.now() / 1000) - 300);
    const expiredSignature = signatureFor(expired.userB64, expired.transactionId, expiredAt, expired.nonce, expired.requestId);
    await client.query(
      "SELECT set_config('app.identity_issued_at', $1, true), set_config('app.identity_signature', $2, true)",
      [expiredAt, expiredSignature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);

    // A valid assertion captured from one transaction cannot be replayed in another.
    const replay = await setIdentityContext(client, "synthetic-replay-user-" + randomUUID(), randomUUID());
    await client.query("COMMIT");
    await client.query("BEGIN");
    await client.query(
      "SELECT " +
      "set_config('app.identity_user_b64', $1, true), " +
      "set_config('app.identity_xid', $2, true), " +
      "set_config('app.identity_issued_at', $3, true), " +
      "set_config('app.identity_nonce', $4, true), " +
      "set_config('app.identity_request_id', $5, true), " +
      "set_config('app.identity_signature', $6, true)",
      [replay.userB64, replay.transactionId, replay.issuedAt, replay.nonce, replay.requestId, replay.signature]
    );
    result = await client.query("SELECT school.current_user_id() AS user_id");
    assert.equal(result.rows[0].user_id, null);
    await client.query("COMMIT");

    // Runtime cannot read the verification key, even though its validator can use it.
    await client.query("BEGIN");
    await assert.rejects(
      client.query("SELECT secret FROM school.identity_context_key"),
      (error) => error.code === "42501"
    );
    await client.query("COMMIT");

    const catalog = await operatorPool.query(
      "SELECT p.prosecdef, pg_get_userbyid(p.proowner) AS owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.proname = 'current_user_id'"
    );
    assert.equal(catalog.rowCount, 1);
    assert.equal(catalog.rows[0].prosecdef, true);
    assert.equal(catalog.rows[0].owner, "school_owner");
    assert.equal(catalog.rows[0].public_execute, false);
    assert.ok(catalog.rows[0].proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")));

    const rawPolicies = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_policy " +
      "WHERE coalesce(pg_get_expr(polqual, polrelid), '') LIKE '%app.user_id%' " +
      "OR coalesce(pg_get_expr(polwithcheck, polrelid), '') LIKE '%app.user_id%'"
    );
    assert.equal(rawPolicies.rows[0].count, 0, "No live RLS policy may trust app.user_id");

    const rawFunctions = await operatorPool.query(
      "SELECT count(*)::int AS count FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND position('app.user_id' in p.prosrc) > 0"
    );
    assert.equal(rawFunctions.rows[0].count, 0, "No school function may read raw app.user_id");

    // Transaction-local assertion settings disappear when the transaction ends.
    result = await client.query("SELECT current_setting('app.identity_signature', true) AS signature");
    assert.ok(!result.rows[0].signature);
  } finally {
    try { await client.query("ROLLBACK"); } catch {}
    client.release();
    await runtimePool.end();
    await operatorPool.end();
  }
});
