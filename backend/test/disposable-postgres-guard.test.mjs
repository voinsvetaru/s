import test from "node:test";
import assert from "node:assert/strict";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const safeEnv = {
  RUN_POSTGRES_INTEGRATION: "true",
  GITHUB_ACTIONS: "true",
  CI: "true",
  GITHUB_RUN_ID: "51641112567",
  GITHUB_REPOSITORY: "voinsvetaru/s",
  DATABASE_URL: "postgres://school_runtime:synthetic@127.0.0.1:5432/voinsvetaru",
  AUTH_DATABASE_URL: "postgres://school_auth:synthetic@127.0.0.1:5432/voinsvetaru",
  MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@127.0.0.1:5432/voinsvetaru"
};

test("disposable PostgreSQL guard accepts the isolated source repository Actions database", () => {
  assert.deepEqual(assertDisposablePostgresIntegrationEnv(safeEnv), {
    host: "127.0.0.1", port: "5432", database: "voinsvetaru"
  });
});

test("disposable PostgreSQL guard accepts the explicitly named AGISI2026 fork", () => {
  assert.deepEqual(assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    GITHUB_REPOSITORY: "AGISI2026/s"
  }), {
    host: "127.0.0.1", port: "5432", database: "voinsvetaru"
  });
});

test("disposable PostgreSQL guard rejects an unapproved GitHub repository", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    GITHUB_REPOSITORY: "untrusted-owner/s"
  }), /explicitly allowed GitHub Actions repository/);
});

test("disposable PostgreSQL guard supports an explicit repository allowlist override", () => {
  assert.deepEqual(assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    GITHUB_REPOSITORY: "custom-owner/s",
    DISPOSABLE_POSTGRES_ALLOWED_REPOSITORIES: "custom-owner/s,another-owner/s"
  }), {
    host: "127.0.0.1", port: "5432", database: "voinsvetaru"
  });
});

test("disposable PostgreSQL guard rejects an incomplete GitHub Actions identity", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    GITHUB_RUN_ID: "not-a-numeric-run-id"
  }), /disabled outside an explicitly allowed GitHub Actions repository/);
});

test("disposable PostgreSQL guard rejects remote database hosts", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    DATABASE_URL: "postgres://school_runtime:secret@db.example.com:5432/voinsvetaru",
    MIGRATION_DATABASE_URL: "postgres://school_owner:secret@db.example.com:5432/voinsvetaru"
  }), /loopback host/);
});

test("disposable PostgreSQL guard rejects production-like database names", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    DATABASE_URL: "postgres://school_runtime:secret@127.0.0.1:5432/school-production",
    MIGRATION_DATABASE_URL: "postgres://school_owner:secret@127.0.0.1:5432/school-production"
  }), /production-like/);
});

test("disposable PostgreSQL guard requires an explicit local opt-in", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv, GITHUB_ACTIONS: "false", CI: "false"
  }), /disabled outside an explicitly allowed GitHub Actions repository/);
});

test("local opt-in still requires a clearly named disposable database and correct roles", () => {
  const local = {
    ...safeEnv,
    GITHUB_ACTIONS: "false",
    CI: "false",
    ALLOW_DISPOSABLE_POSTGRES_INTEGRATION: "true",
    DATABASE_URL: "postgres://school_runtime:synthetic@localhost:5432/school_dev",
    AUTH_DATABASE_URL: "postgres://school_auth:synthetic@localhost:5432/school_dev",
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@localhost:5432/school_dev"
  };
  assert.throws(() => assertDisposablePostgresIntegrationEnv(local), /test\/CI\/disposable/);
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...local,
    DATABASE_URL: "postgres://postgres:synthetic@localhost:5432/school_test",
    AUTH_DATABASE_URL: "postgres://school_auth:synthetic@localhost:5432/school_test",
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@localhost:5432/school_test"
  }), /school_runtime/);
  assert.deepEqual(assertDisposablePostgresIntegrationEnv({
    ...local,
    DATABASE_URL: "postgres://school_runtime:synthetic@localhost:5432/school_test",
    AUTH_DATABASE_URL: "postgres://school_auth:synthetic@localhost:5432/school_test",
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@localhost:5432/school_test"
  }), { host: "localhost", port: "5432", database: "school_test" });
});

test("disposable PostgreSQL guard rejects a remote Auth database even when runtime and migration DBs are local", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    AUTH_DATABASE_URL: "postgres://school_auth:secret@auth.example.com:5432/voinsvetaru"
  }), /loopback host/);
});

test("disposable PostgreSQL guard requires Auth DB to target the same disposable instance", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    AUTH_DATABASE_URL: "postgres://school_auth:secret@127.0.0.1:5433/voinsvetaru"
  }), /same PostgreSQL port/);
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    AUTH_DATABASE_URL: "postgres://school_auth:secret@127.0.0.1:5432/other_test"
  }), /same disposable database/);
});

test("disposable PostgreSQL guard requires the restricted school_auth role", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    AUTH_DATABASE_URL: "postgres://postgres:secret@127.0.0.1:5432/voinsvetaru"
  }), /school_auth/);
});

test("disposable PostgreSQL guard accepts IPv6 loopback URLs", () => {
  const ipv6 = {
    ...safeEnv,
    DATABASE_URL: "postgres://school_runtime:synthetic@[::1]:5432/voinsvetaru",
    AUTH_DATABASE_URL: "postgres://school_auth:synthetic@[::1]:5432/voinsvetaru",
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@[::1]:5432/voinsvetaru"
  };
  assert.deepEqual(assertDisposablePostgresIntegrationEnv(ipv6), {
    host: "[::1]", port: "5432", database: "voinsvetaru"
  });
});

test("disposable PostgreSQL guard rejects runtime and migration target mismatches", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@localhost:5432/voinsvetaru"
  }), /same disposable loopback PostgreSQL instance/);
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@127.0.0.1:5433/voinsvetaru"
  }), /same PostgreSQL port/);
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    MIGRATION_DATABASE_URL: "postgres://school_owner:synthetic@127.0.0.1:5432/other_test"
  }), /same disposable database/);
});

test("disposable PostgreSQL guard requires the restricted migration role", () => {
  assert.throws(() => assertDisposablePostgresIntegrationEnv({
    ...safeEnv,
    MIGRATION_DATABASE_URL: "postgres://postgres:synthetic@127.0.0.1:5432/voinsvetaru"
  }), /school_owner/);
});
