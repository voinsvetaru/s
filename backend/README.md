# Backend foundation — «Воин Света»

**Status:** Pass 4 · first end-to-end vertical slice in feature branch.  
**Not production-ready.** Cloud resources, real accounts, live CRM records and pupil/family data have not been created or imported.

## Implemented

- Node.js 26 LTS + Fastify 5.
- Better Auth 1.7.30 PostgreSQL integration; email/password sign-in, self-registration disabled, session cookie and 8-hour expiry baseline.
- PostgreSQL 17 local Compose stack bootstrapped by the built-in `postgres` operator, plus separate non-superuser roles: `school_owner` for DDL/migrations/data maintenance under an explicit RLS operator policy, `school_auth` for Auth CRUD, `school_runtime` for school API without DDL, role mutation, superuser or RLS bypass.
- Versioned API: health/readiness, `/api/v1/public/leads`, `/api/v1/me`, owner/admin lead list and stage update.
- Lead create + optional booking + audit entry in one PostgreSQL transaction; idempotency key and strict request whitelist.
- Forced RLS for role assignments, leads, bookings and audit; transaction-local user/access context.
- Static site adapters: `demo` remains local-only; `server` avoids localStorage, sends public leads to API and does not silently fall back when server fails.
- Server workspace login/logout and owner/admin lead screen; server-derived role capability; CRM stages saved through API. Unsupported parent/trainer/student portals intentionally remain unavailable.
- PostgreSQL integration test and a dedicated GitHub Actions workflow.

## Local setup (Windows PowerShell)

From this directory:

```powershell
Copy-Item .env.example .env
docker compose up -d db
npm install
npm run db:migrate
$env:AUTH_DATABASE_URL = $env:MIGRATION_DATABASE_URL
npm run auth:migrate -- --yes
$env:AUTH_DATABASE_URL = "postgres://school_auth:school-auth-dev-only@127.0.0.1:5432/voinsvetaru"
npm run dev
```

Static site (second PowerShell window, from repository root):

```powershell
python -m http.server 8080
```

For local server-mode testing, edit the public `assets/js/runtime-config.js` to set `mode: "server"` and an API origin that is included exactly in `TRUSTED_ORIGINS`. In production, prefer same-origin reverse proxy for `/api/*`; do not rely on third-party cookies from GitHub Pages. The committed runtime config remains `demo` until a deployed API and Auth system have been approved and verified.

Health checks: `http://127.0.0.1:4010/healthz` and `http://127.0.0.1:4010/readyz`.

## Database identities and migration rules

- `postgres` is used only during local Docker/CI bootstrap. The HTTP service never connects as this built-in superuser.
- `school_owner` is a dedicated non-superuser/no-BYPASSRLS role for migrations and controlled operator maintenance. It has CONNECT + CREATE only on the school database and a narrowly granted RLS operator policy for schema/data maintenance and role bootstrap/revocation. It cannot bypass RLS or become a superuser. Never load this connection string into the HTTP server.
- `school_auth` handles Better Auth CRUD only; the CLI uses the migration-owner connection because it must create its schema.
- `school_runtime` serves requests and has no role-management grants, DDL grants, table ownership or RLS bypass.
- Auth tables are in schema `auth`; school data is in schema `school`.
- `db/init/001-local-roles.sql` is only a local Docker/CI bootstrap for a fresh volume and contains fixed development passwords. If an existing disposable dev volume was initialized using the previous `school_owner` superuser bootstrap, back up/confirm it is disposable before recreating the local volume; do not run `docker compose down -v` against any non-disposable data.
- `db/migrations/*.sql` are forward-only and checksum-tracked. Never rewrite an applied migration; add a new numbered file.
- Production roles, passwords, TLS, trusted origins, backup retention and restore procedure require separate verified configuration.

## Initial owner and Auth provisioning

Self-signup is disabled. There is no public owner bootstrap endpoint and no default password. The initial owner identity and invitation/role-grant workflow must be provisioned through a separate verified operator procedure. Only then will the user be able to sign in to the protected workspace.

## Test coverage and limitations

`npm run check` runs backend syntax checks and unit/API-injection tests with a fake DB pool. The tests cover input normalization, malformed contacts, invalid product, date/time pairing, honeypot, protected-field rejection, anonymous denial, parent-vs-owner API authorization, stable idempotency and frontend adapter isolation.

`RUN_POSTGRES_INTEGRATION=true npm test` runs the real RLS test against a disposable PostgreSQL database after applying migrations. CI provisions an ephemeral Postgres 17 service, creates local-only roles, applies school migrations and Better Auth schema, runs backend unit + PostgreSQL RLS tests and the static seed checks.

The PostgreSQL integration slice tests synthetic owner/parent identities, public lead insert, isolation, transaction-local context reset, staff audit writes and denied role/DDL operations. It is not a full security audit. Full group/family/student policy tests, production cookie/session tests, password recovery, MFA, email verification, restore drill, accessibility and browser E2E remain future work.

## Not implemented

- No cloud/server resources, paid resources, production domain changes or deployment.
- No production credentials or real student/family/contact data.
- No pupil/family/group/membership/attendance modules or their RLS policies.
- No invitation-management UI, email delivery, password reset, MFA or email verification.
- No payment gateway, file uploads, external CRM/SMS/email/analytics integrations.
- Process-local rate limiting needs shared storage/edge protection before a multi-instance production deployment.
- No legal compliance conclusion or automatic legal gate is introduced.
