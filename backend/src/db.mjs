import pg from "pg";
import { createHmac, randomBytes, randomUUID } from "node:crypto";

const { Pool } = pg;

function identitySigningKey() {
  const encoded = process.env.IDENTITY_CONTEXT_HMAC_KEY || "";
  if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded)) {
    throw new Error("IDENTITY_CONTEXT_HMAC_KEY must be base64 for exactly 32 random bytes.");
  }
  const key = Buffer.from(encoded, "base64");
  if (key.length !== 32 || key.toString("base64") !== encoded) {
    throw new Error("IDENTITY_CONTEXT_HMAC_KEY must decode to exactly 32 bytes.");
  }
  return key;
}

export function createPool(connectionString, options = {}) {
  if (!connectionString) throw new Error("A PostgreSQL connection string is required.");
  return new Pool({
    connectionString,
    max: options.max ?? 8,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 10_000,
    application_name: "voinsvetaru-school-api",
    ...options
  });
}

export async function setIdentityContext(client, userId, requestId = randomUUID()) {
  if (typeof userId !== "string" || userId.length === 0 || Buffer.byteLength(userId, "utf8") > 384) {
    throw new Error("Authenticated user ID must be a non-empty UTF-8 string of at most 384 bytes.");
  }
  if (typeof requestId !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId)) {
    throw new Error("A UUID request ID is required for signed database identity.");
  }

  const key = identitySigningKey();
  const xidResult = await client.query("SELECT pg_current_xact_id()::text AS transaction_id");
  const transactionId = xidResult.rows[0]?.transaction_id;
  if (!/^[0-9]{1,20}$/.test(String(transactionId || ""))) {
    throw new Error("PostgreSQL did not return a valid transaction ID.");
  }
  const issuedAt = String(Math.floor(Date.now() / 1000));
  const nonce = randomBytes(16).toString("base64url");
  const userB64 = Buffer.from(userId, "utf8").toString("base64url");
  const canonical = "v1|" + userB64 + "|" + transactionId + "|" + issuedAt + "|" + nonce + "|" + requestId;
  const signature = createHmac("sha256", key).update(canonical, "utf8").digest("hex");

  await client.query(
    "SELECT " +
    "set_config('app.identity_user_b64', $1, true), " +
    "set_config('app.identity_xid', $2, true), " +
    "set_config('app.identity_issued_at', $3, true), " +
    "set_config('app.identity_nonce', $4, true), " +
    "set_config('app.identity_request_id', $5, true), " +
    "set_config('app.identity_signature', $6, true)",
    [userB64, transactionId, issuedAt, nonce, requestId, signature]
  );
  return { userB64, transactionId, issuedAt, nonce, requestId, signature };
}

export async function withIdentityTransaction(pool, userId, requestId, callback) {
  return inTransaction(pool, async (client) => {
    await setIdentityContext(client, userId, requestId);
    return callback(client);
  });
}

export async function inTransaction(pool, callback) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await callback(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Preserve original error. */ }
    throw error;
  } finally {
    client.release();
  }
}
