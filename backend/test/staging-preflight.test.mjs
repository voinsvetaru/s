import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const script = new URL("../scripts/verify-staging-config.mjs", import.meta.url);
const baseEnv = {
  ...process.env,
  STAGING_MODE: "true",
  STAGING_DATA_CLASS: "synthetic-only",
  NODE_ENV: "test",
  PUBLIC_LEAD_INTAKE_ENABLED: "false",
  DATABASE_URL: "postgres://school_runtime:runtime-test@127.0.0.1:55432/staging",
  AUTH_DATABASE_URL: "postgres://school_auth:auth-test@127.0.0.1:55432/staging",
  MIGRATION_DATABASE_URL: "postgres://school_owner:owner-test@127.0.0.1:55432/staging",
  BETTER_AUTH_URL: "http://127.0.0.1:4011",
  BETTER_AUTH_SECRET: "disposable-ci-secret-value-longer-than-32-chars",
  IDENTITY_CONTEXT_HMAC_KEY: "MDEyMzQ1Njc4OTAxMjM0NTY3ODkwMTIzNDU2Nzg5MDE="
};

function run(overrides = {}) {
  return spawnSync(process.execPath, [script.pathname], {
    encoding: "utf8",
    env: { ...baseEnv, ...overrides }
  });
}

test("staging preflight accepts local synthetic-only configuration", () => {
  const result = run();
  assert.equal(result.status, 0, result.stderr || result.stdout);
  assert.match(result.stdout, /STAGING_PREFLIGHT_OK/);
});

test("staging preflight rejects production mode", () => {
  const result = run({ NODE_ENV: "production" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /NODE_ENV/);
});

test("staging preflight rejects public intake", () => {
  const result = run({ PUBLIC_LEAD_INTAKE_ENABLED: "true" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /Public lead intake/);
});

test("staging preflight rejects non-loopback database endpoints", () => {
  const result = run({ DATABASE_URL: "postgres://runtime:secret@db.example.com:5432/staging" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /loopback PostgreSQL/);
});

test("staging preflight rejects invalid HMAC key material", () => {
  const result = run({ IDENTITY_CONTEXT_HMAC_KEY: "not-a-valid-key" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exactly 32 bytes/);
});
