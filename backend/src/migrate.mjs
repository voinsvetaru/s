import "dotenv/config";
import { createHash } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";

const { Pool } = pg;
const connectionString = process.env.MIGRATION_DATABASE_URL;
if (!connectionString) throw new Error("MIGRATION_DATABASE_URL is required.");

const migrationsDir = fileURLToPath(new URL("../db/migrations/", import.meta.url));
const pool = new Pool({ connectionString, max: 1, application_name: "voinsvetaru-migrations" });
const client = await pool.connect();
let lockAcquired = false;

try {
  // Session-level lock serializes separate migrator processes, not just queries
  // within this process. Keep this exact client checked out until unlock.
  await client.query("SELECT pg_advisory_lock(1936028275, 1)");
  lockAcquired = true;

  await client.query("CREATE SCHEMA IF NOT EXISTS school");
  await client.query("CREATE TABLE IF NOT EXISTS school.schema_migrations (filename text PRIMARY KEY, sha256 text NOT NULL, applied_at timestamptz NOT NULL DEFAULT now())");
  const files = (await readdir(migrationsDir)).filter((name) => /^\\d+[-_].+\\.sql$/.test(name)).sort();
  for (const filename of files) {
    const sql = await readFile(join(migrationsDir, filename), "utf8");
    const checksum = createHash("sha256").update(sql).digest("hex");
    const existing = await client.query("SELECT sha256 FROM school.schema_migrations WHERE filename = $1", [filename]);
    if (existing.rowCount) {
      if (existing.rows[0].sha256 !== checksum) {
        throw new Error("Applied migration checksum changed: " + filename + ". Create a new migration instead.");
      }
      continue;
    }
    try {
      await client.query("BEGIN");
      await client.query(sql);
      await client.query("INSERT INTO school.schema_migrations (filename, sha256) VALUES ($1, $2)", [filename, checksum]);
      await client.query("COMMIT");
      process.stdout.write("Applied " + filename + "\\n");
    } catch (error) {
      try { await client.query("ROLLBACK"); } catch { /* Preserve original migration error. */ }
      throw error;
    }
  }
  process.stdout.write("Database migrations are up to date.\\n");
} finally {
  try {
    if (lockAcquired) await client.query("SELECT pg_advisory_unlock(1936028275, 1)");
  } finally {
    client.release();
    await pool.end();
  }
}
