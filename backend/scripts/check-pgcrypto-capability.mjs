import { createHmac } from "node:crypto";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required.");

const pool = new Pool({ connectionString, max: 1, application_name: "voinsvetaru-pass20-pgcrypto-probe" });
try {
  const role = await pool.query(
    "SELECT current_user AS role, r.rolsuper, r.rolbypassrls " +
    "FROM pg_roles r WHERE r.rolname = current_user"
  );
  if (role.rows[0]?.role !== "school_owner" || role.rows[0].rolsuper || role.rows[0].rolbypassrls) {
    throw new Error("pgcrypto probe must run as non-superuser, NOBYPASSRLS school_owner.");
  }

  await pool.query("CREATE EXTENSION IF NOT EXISTS pgcrypto WITH SCHEMA public");

  const message = "pass20-hmac-capability-probe";
  const key = "ephemeral-ci-only-key-material";
  const result = await pool.query(
    "SELECT encode(public.hmac(convert_to($1, 'UTF8'), convert_to($2, 'UTF8'), 'sha256'), 'hex') AS digest",
    [message, key]
  );
  const expected = createHmac("sha256", key).update(message, "utf8").digest("hex");
  if (result.rows[0]?.digest !== expected) {
    throw new Error("PostgreSQL pgcrypto HMAC does not match Node.js HMAC-SHA-256.");
  }

  const extension = await pool.query(
    "SELECT e.extname, n.nspname AS schema_name " +
    "FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace " +
    "WHERE e.extname = 'pgcrypto'"
  );
  if (extension.rows[0]?.schema_name !== "public") {
    throw new Error("pgcrypto must be installed in the expected public schema for explicit qualification.");
  }
  process.stdout.write("PASS20_PGCRYPTO_OK: school_owner installed pgcrypto; PostgreSQL HMAC matches Node HMAC-SHA-256.\n");
} finally {
  await pool.end();
}
