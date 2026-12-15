import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";

const configUrl = new URL("../src/config.mjs", import.meta.url).href;
const script = `
  import { assertProductionConfig } from ${JSON.stringify(configUrl)};
  try {
    assertProductionConfig();
    process.stdout.write("CONFIG_OK");
  } catch (error) {
    process.stderr.write(error.message);
    process.exitCode = 1;
  }
`;

const validProductionEnv = {
  NODE_ENV: "production",
  DATABASE_URL: "postgres://school_runtime:synthetic@127.0.0.1:5432/school",
  AUTH_DATABASE_URL: "postgres://school_auth:synthetic@127.0.0.1:5432/school",
  BETTER_AUTH_URL: "https://api.school.example",
  BETTER_AUTH_SECRET: "a".repeat(64),
  TRUSTED_ORIGINS: "https://api.school.example,https://school.example",
  DATA_RESIDENCY_REGION: "ru",
  PUBLIC_LEAD_INTAKE_ENABLED: "false",
  PUBLIC_LEAD_CONSENT_VERSION: "",
  PUBLIC_LEAD_INTAKE_APPROVAL_REF: ""
};

function runConfig(overrides = {}) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", script], {
    encoding: "utf8",
    env: { ...process.env, ...validProductionEnv, ...overrides }
  });
}

test("production config accepts exact HTTPS origins and a strong non-placeholder secret", () => {
  const result = runConfig();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /CONFIG_OK/);
});

test("production config rejects a missing runtime database URL", () => {
  const result = runConfig({ DATABASE_URL: "" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATABASE_URL and AUTH_DATABASE_URL are required/);
});

test("production config rejects a short Better Auth secret", () => {
  const result = runConfig({ BETTER_AUTH_SECRET: "too-short" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /at least 32 characters/);
});

test("production config rejects the local-only secret placeholder", () => {
  const result = runConfig({
    BETTER_AUTH_SECRET: "LOCAL-ONLY-" + "a".repeat(64)
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /unique production secret/);
});

test("production config rejects wildcard trusted origins", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "https://*.school.example,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config rejects HTTP trusted origins", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "http://school.example,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config rejects localhost trusted origins", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "https://localhost,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config rejects loopback IP trusted origins", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "https://127.0.0.1,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config rejects trusted origins that contain a path", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "https://school.example/admin,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config rejects trusted origins with a trailing slash", () => {
  const result = runConfig({
    TRUSTED_ORIGINS: "https://school.example/,https://api.school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /exact non-local HTTPS origins/);
});

test("production config requires the Better Auth origin in the trusted-origin allowlist", () => {
  const result = runConfig({
    BETTER_AUTH_URL: "https://auth.school.example",
    TRUSTED_ORIGINS: "https://api.school.example,https://school.example"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /origin must be listed in TRUSTED_ORIGINS/);
});

test("production config rejects a Better Auth base URL that contains a path", () => {
  const result = runConfig({
    BETTER_AUTH_URL: "https://api.school.example/auth"
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /BETTER_AUTH_URL must be an exact origin/);
});

test("production config requires verified Russian data residency declaration", () => {
  const result = runConfig({ DATA_RESIDENCY_REGION: "eu" });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /DATA_RESIDENCY_REGION must be verified as ru/);
});

test("production config rejects public lead intake without approved consent and owner reference", () => {
  const result = runConfig({
    PUBLIC_LEAD_INTAKE_ENABLED: "true",
    PUBLIC_LEAD_CONSENT_VERSION: "consent-v1",
    PUBLIC_LEAD_INTAKE_APPROVAL_REF: ""
  });
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /PUBLIC_LEAD_INTAKE_APPROVAL_REF/);
});

test("production config accepts public lead intake only with consent version and approval reference", () => {
  const result = runConfig({
    PUBLIC_LEAD_INTAKE_ENABLED: "true",
    PUBLIC_LEAD_CONSENT_VERSION: "consent-v1",
    PUBLIC_LEAD_INTAKE_APPROVAL_REF: "OWNER-DECISION-2026-001"
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /CONFIG_OK/);
});
