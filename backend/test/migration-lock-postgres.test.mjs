import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const { Pool } = pg;
const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";
const LOCK_NAMESPACE = 1936028275;
const LOCK_ID = 1;

test("migration runner waits for the cross-process advisory lock and proceeds after release", {
  skip: !enabled,
  timeout: 30_000
}, async () => {
  // Fail closed before opening a socket: this test may only touch the guarded
  // loopback disposable database used by the PostgreSQL integration suite.
  assertDisposablePostgresIntegrationEnv(process.env);

  const connectionString = process.env.MIGRATION_DATABASE_URL;
  const lockPool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5_000,
    application_name: "migration-lock-regression-test"
  });
  const lockClient = await lockPool.connect();
  let lockHeld = false;
  let child = null;
  let childClosed = null;
  let childOutput = "";
  let childError = "";

  try {
    await lockClient.query("SELECT pg_advisory_lock($1, $2)", [LOCK_NAMESPACE, LOCK_ID]);
    lockHeld = true;

    child = spawn(process.execPath, ["src/migrate.mjs"], {
      cwd: fileURLToPath(new URL("../", import.meta.url)),
      env: { ...process.env },
      stdio: ["ignore", "pipe", "pipe"]
    });
    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");
    child.stdout.on("data", chunk => { childOutput += chunk; });
    child.stderr.on("data", chunk => { childError += chunk; });
    childClosed = new Promise((resolve, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => resolve({ code, signal }));
    });

    // Observe the actual second PostgreSQL session waiting on the same
    // advisory key. A timing-only assertion would not prove lock contention.
    const deadline = Date.now() + 10_000;
    let waitingPid = null;
    while (Date.now() < deadline) {
      const waiting = await lockClient.query(
        "SELECT pid FROM pg_stat_activity " +
        "WHERE application_name = 'voinsvetaru-migrations' " +
        "AND wait_event_type = 'Lock' AND wait_event = 'advisory' " +
        "AND pid <> pg_backend_pid()"
      );
      if (waiting.rowCount > 0) {
        waitingPid = waiting.rows[0].pid;
        break;
      }
      await new Promise(resolve => setTimeout(resolve, 100));
    }

    assert.ok(waitingPid, "A separate migration process must be observed waiting for the advisory lock");
    await lockClient.query("SELECT pg_advisory_unlock($1, $2)", [LOCK_NAMESPACE, LOCK_ID]);
    lockHeld = false;

    const result = await Promise.race([
      childClosed,
      new Promise((_, reject) => {
        const timeout = setTimeout(
          () => reject(new Error("Migration runner did not finish after the advisory lock was released")),
          15_000
        );
        timeout.unref();
      })
    ]);
    assert.equal(result.code, 0, "Migration runner must exit successfully after lock release. " + childError);
    assert.match(childOutput, /Database migrations are up to date\./);
  } finally {
    if (lockHeld) {
      try {
        await lockClient.query("SELECT pg_advisory_unlock($1, $2)", [LOCK_NAMESPACE, LOCK_ID]);
      } catch {
        // Closing the session below also releases any session-level lock.
      }
    }
    if (child && child.exitCode === null && child.signalCode === null) {
      child.kill("SIGTERM");
      if (childClosed) {
        try { await childClosed; } catch { /* Preserve the test's original failure. */ }
      }
    }
    lockClient.release();
    await lockPool.end();
  }
});
