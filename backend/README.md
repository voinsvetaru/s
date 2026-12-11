# Backend foundation — «Воин Света»

**Status:** Pass 4 implementation increment 1 · local/dev foundation only.  
**Not production-ready.** No cloud resources, real accounts, real leads or real pupil/family records have been created.

## Runtime layout

- Node.js 26 LTS + Fastify 5.
- Better Auth 1.7.30 with PostgreSQL and invite-only email/password authentication (self-registration disabled).
- PostgreSQL 17 for local development.
- Separate DB identities: school_owner (migration owner), school_auth (Auth tables only), school_runtime (application tables, no DDL and no RLS bypass).
- school schema holds runtime tables; auth schema holds Better Auth tables.
- Public lead POST creates a lead and optional booking in one transaction, writes an audit event and uses an idempotency key.
- Application tables use RLS with transaction-local app.user_id or app.access_mode; no browser-supplied role is trusted.
- Current API exposes health/readiness, identity/capabilities, owner/admin lead listing and stage changes. Other workspace modules are not migrated.

## Local setup (Windows PowerShell)

From this directory:

    Copy-Item .env.example .env
    docker compose up -d db
    npm install
    npm run db:migrate
    $env:AUTH_DATABASE_URL = $env:MIGRATION_DATABASE_URL
    npm run auth:migrate
    $env:AUTH_DATABASE_URL = "postgres://school_auth:school-auth-dev-only@127.0.0.1:5432/voinsvetaru"
    npm run dev

Health check: http://127.0.0.1:4010/healthz and http://127.0.0.1:4010/readyz.

The Better Auth migration must run using the separate migration-owner connection. The running API must use the restricted AUTH_DATABASE_URL for Auth CRUD and DATABASE_URL for school tables. Never run production requests as the migration owner or a PostgreSQL superuser.

## Connect the static site

assets/js/runtime-config.js contains public runtime mode only:

- mode demo keeps the current local demo and browser storage.
- mode server posts the public lead form to /api/v1/public/leads (or configured API base URL), skips localStorage reads/writes and blocks the non-authenticated demo workspace.

For local testing, serve the static site from http://127.0.0.1:8080 and configure that exact origin in TRUSTED_ORIGINS. In production use one origin and reverse-proxy /api/* to this API; do not depend on third-party cookies from GitHub Pages.

No secret, database credential or Auth key belongs in runtime-config.js, browser code or Git.

## Initial operator provisioning

Self-registration is deliberately disabled. No public owner bootstrap endpoint exists. Initial owner identity and the controlled invitation/role-grant workflow are a separate operator-approved step. Role grants are inserted into school.user_role_assignments using the migration/administrative connection after verifying the corresponding Better Auth user ID. Do not create a default password or hard-code an owner identity.

## Migrations and local credentials

- db/init/001-local-roles.sql is Docker-only bootstrap for a fresh local volume; its passwords are fixed development examples.
- db/migrations/*.sql is forward-only and checksum tracked by src/migrate.mjs; never rewrite an applied migration.
- Better Auth schema is generated/applied by the pinned Better Auth CLI against the auth schema.
- Production role passwords, DB endpoint, TLS settings, backup policy and allowed origins must be provisioned independently.
- For a different local bootstrap password, adjust Docker init SQL and .env consistently, then recreate only the local Docker volume if it is disposable.

## Tests

    npm test
    npm run check

Tests use synthetic identities and request data. They cover lead normalization, honeypot, protected-field rejection, transaction scoping, anonymous denial, parent-vs-owner authorization and owner read access. These are unit/API-injection tests with a fake pool; they do not prove PostgreSQL RLS behavior. A real PostgreSQL policy integration suite and restore drill remain required before production.

## Security limits / not implemented

- The static workspace is not yet a login-enabled CRM; server mode blocks it rather than displaying local records as if authenticated.
- No owner/admin invitation UI, password recovery delivery, email verification, MFA enrollment, parent/trainer/student portal endpoints, pupil/family/group workflows, payment integrations, file uploads, analytics vendors or external notifications.
- Public lead rate limiting is process-local; production multi-instance deployment requires a shared limiter or edge protection.
- Production must use HTTPS, exact trusted origins, same-origin reverse proxy, TLS database connections, managed secrets, least-privilege role provisioning and a tested backup/restore.
- No legal compliance conclusion is made. This engineering increment does not activate automatic legal gates.
