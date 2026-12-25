import assert from "node:assert/strict";

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);
const DEFAULT_GITHUB_REPOSITORIES = ["voinsvetaru/s", "AGISI2026/s"];

function parseDatabaseUrl(value, variableName) {
  assert.ok(value, variableName + " is required for PostgreSQL integration tests.");
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    assert.fail(variableName + " must be a valid PostgreSQL URL.");
  }
  assert.ok(["postgres:", "postgresql:"].includes(parsed.protocol), variableName + " must use PostgreSQL.");
  assert.ok(LOOPBACK_HOSTS.has(parsed.hostname), variableName + " must point to a loopback host; remote databases are forbidden.");
  const database = decodeURIComponent(parsed.pathname.replace(/^\\//, ""));
  assert.ok(database, variableName + " must include a database name.");
  assert.ok(!/(^|[_-])(prod|production|live)([_-]|$)/i.test(database), variableName + " points to a production-like database name.");
  return { host: parsed.hostname, port: parsed.port || "5432", database, username: decodeURIComponent(parsed.username) };
}

function allowedGithubRepositories(env) {
  const configured = env.DISPOSABLE_POSTGRES_ALLOWED_REPOSITORIES;
  const entries = configured === undefined
    ? DEFAULT_GITHUB_REPOSITORIES
    : configured.split(",");
  return new Set(entries.map((entry) => entry.trim()).filter(Boolean));
}

export function assertDisposablePostgresIntegrationEnv(env = process.env) {
  assert.equal(env.RUN_POSTGRES_INTEGRATION, "true", "PostgreSQL integration tests require RUN_POSTGRES_INTEGRATION=true.");
  const githubActions = env.GITHUB_ACTIONS === "true" && env.CI === "true" &&
    /^\\d+$/.test(env.GITHUB_RUN_ID || "") &&
    allowedGithubRepositories(env).has(env.GITHUB_REPOSITORY);
  const explicitOptIn = env.ALLOW_DISPOSABLE_POSTGRES_INTEGRATION === "true";
  assert.ok(githubActions || explicitOptIn,
    "PostgreSQL integration tests are disabled outside an explicitly allowed GitHub Actions repository unless ALLOW_DISPOSABLE_POSTGRES_INTEGRATION=true is explicitly set.");

  const runtime = parseDatabaseUrl(env.DATABASE_URL, "DATABASE_URL");
  const owner = parseDatabaseUrl(env.MIGRATION_DATABASE_URL, "MIGRATION_DATABASE_URL");
  const auth = parseDatabaseUrl(env.AUTH_DATABASE_URL, "AUTH_DATABASE_URL");
  assert.equal(runtime.host, owner.host, "Runtime and migration URLs must target the same disposable loopback PostgreSQL instance.");
  assert.equal(runtime.port, owner.port, "Runtime and migration URLs must target the same PostgreSQL port.");
  assert.equal(runtime.database, owner.database, "Runtime and migration URLs must target the same disposable database.");
  assert.equal(runtime.host, auth.host, "Runtime and Auth URLs must target the same disposable PostgreSQL instance.");
  assert.equal(runtime.port, auth.port, "Runtime and Auth URLs must target the same PostgreSQL port.");
  assert.equal(runtime.database, auth.database, "Runtime and Auth URLs must target the same disposable database.");
  assert.equal(runtime.username, "school_runtime", "DATABASE_URL must use the restricted school_runtime role.");
  assert.equal(owner.username, "school_owner", "MIGRATION_DATABASE_URL must use school_owner.");
  assert.equal(auth.username, "school_auth", "AUTH_DATABASE_URL must use the restricted school_auth role.");
  if (!githubActions) {
    assert.ok(/(^|[_-])(test|testing|ci|disposable)([_-]|$)/i.test(runtime.database),
      "Local opt-in is allowed only for a clearly named test/CI/disposable database.");
  }
  return { host: runtime.host, port: runtime.port, database: runtime.database };
}
