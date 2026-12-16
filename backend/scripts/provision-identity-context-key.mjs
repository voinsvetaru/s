import "dotenv/config";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.MIGRATION_DATABASE_URL;
const encodedKey = process.env.IDENTITY_CONTEXT_HMAC_KEY || "";
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required.");
if (!/^[A-Za-z0-9+/]{43}=$/.test(encodedKey)) {
  throw new Error("IDENTITY_CONTEXT_HMAC_KEY must be base64 for exactly 32 random bytes.");
}
const key = Buffer.from(encodedKey, "base64");
if (key.length !== 32 || key.toString("base64") !== encodedKey) {
  throw new Error("IDENTITY_CONTEXT_HMAC_KEY must decode to exactly 32 bytes.");
}

const pool = new Pool({ connectionString, max: 1, application_name: "voinsvetaru-identity-context-key-provisioner" });
try {
  const role = await pool.query("SELECT current_user AS role, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user");
  if (role.rows[0]?.role !== "school_owner" || role.rows[0].rolsuper || role.rows[0].rolbypassrls) {
    throw new Error("Key provisioning must run as non-superuser, NOBYPASSRLS school_owner.");
  }
  await pool.query(
    "INSERT INTO school.identity_context_key (singleton, secret) VALUES (true, $1) " +
    "ON CONFLICT (singleton) DO UPDATE SET secret = EXCLUDED.secret, updated_at = now()",
    [key]
  );
  const check = await pool.query(
    "SELECT octet_length(secret) AS key_bytes FROM school.identity_context_key WHERE singleton = true"
  );
  if (Number(check.rows[0]?.key_bytes) !== 32) throw new Error("Provisioned identity key length verification failed.");
  process.stdout.write("IDENTITY_CONTEXT_KEY_PROVISIONED: isolated database key installed.\n");
} finally {
  await pool.end();
}
