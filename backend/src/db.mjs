import pg from "pg";

const { Pool } = pg;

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
