# Backend foundation — «Воин Света»

**Status:** Pass 4 · first end-to-end vertical slice in feature branch.  
**Not production-ready.** Cloud resources, real accounts, live CRM records and pupil/family data have not been created or imported.

## Implemented

- Node.js 26 LTS + Fastify 5.
- Better Auth 1.7.30 PostgreSQL integration; email/password sign-in, self-registration disabled, HttpOnly/SameSite=Lax session cookie, Secure in production, 8-hour expiry and explicit database-backed session validation (cookie cache disabled). A separate operator-only Better Auth Admin config is imported only by the local provisioning CLI; the HTTP runtime does not mount Admin plugin routes.
- PostgreSQL 17 local Compose stack bootstrapped by the built-in `postgres` operator, plus separate non-superuser roles: `school_owner` for DDL/migrations/data maintenance under an explicit RLS operator policy, `school_auth` for Auth CRUD, `school_runtime` for school API without DDL, role mutation, superuser or RLS bypass.
- Versioned API: health/readiness, public lead ingress, server identity, owner/admin CRM, RLS-scoped current-user families/pupils/groups/sessions/attendance, group member listing, and trainer attendance update.
- Lead create + optional booking + audit entry in one PostgreSQL transaction; idempotency key and strict request whitelist.
- Forced RLS for role assignments, leads, bookings and audit; transaction-local user/access context.
- Static site adapters: `demo` remains local-only; `server` avoids localStorage, sends public leads to API and does not silently fall back when server fails.
- Server workspace login/logout and owner/admin lead screen; server-derived role capability; CRM stages saved through API. Unsupported parent/trainer/student portals intentionally remain unavailable.
- Terminal-only account provisioning with hidden password input, explicit operator confirmation, separate school roles, relationship link + audit transaction. The Auth Admin plugin is loaded only by the operator CLI/schema config, not by the public HTTP runtime.
- Partial unique indexes for active roles, guardian links and trainer assignments.
- PostgreSQL integration tests for family/pupil/trainer scoping and a dedicated GitHub Actions workflow.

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

## Controlled user provisioning (Windows PowerShell)

This command is local/operator-only; there is no public owner bootstrap or registration endpoint.

1. Ensure the local PostgreSQL database is running and migrations (including Better Auth schema) are applied.
2. Set `MIGRATION_DATABASE_URL` to the non-superuser `school_owner` connection in the ignored `.env`. Set `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL` and exact `TRUSTED_ORIGINS` too.
3. From `backend/`, run:

```powershell
npm run user:provision
```

The CLI prompts for name, e-mail, school role, related family/group/pupil ID and the current owner/admin operator ID. For the very first owner only, leave the operator ID empty; the command verifies no active school owner exists and requires the exact phrase `GRANT SCHOOL OWNER`. Later grants must be approved by an active school owner/admin and have role-specific confirmation. Trainer requires an active group UUID; parent requires an active family UUID; student requires an active pupil UUID.

The temporary password is entered twice with terminal echo disabled (minimum 16 characters). It is passed to Better Auth's server-side create-user API, which hashes/stores the credential. It is never included in CLI arguments, Git, or output. Share it with the recipient through a separate secure channel; password reset delivery is not yet implemented.

The school role and relation row are written in one DB transaction and an audit event is recorded. The Better Auth account is created immediately before that transaction; if the school transaction fails, the account remains unassigned and therefore has no school data access. The script prints that status and does not grant partial access. It does not automatically ban or delete the unassigned Auth account; an operator must review and remove/ban it manually.

Important separation:
- Better Auth's internal role is always `user` for this script.
- School roles (`owner/admin/trainer/parent/student`) live in `school.user_role_assignments`.
- Parent/trainer/student data scope comes from family/pupil/group relationship rows and database RLS, never from the internal Better Auth role.
- `auth-operator.mjs` is used only by the CLI and schema migration; the public API imports `auth.mjs` without the Admin plugin.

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

`RUN_POSTGRES_INTEGRATION=true npm test` runs the real RLS/auth tests against a disposable PostgreSQL database after applying migrations, including public-lead write-only access, guardian/student scope, cross-trainer group isolation, attendance write permissions, Better Auth account provisioning, same-origin HTTP sign-in, HttpOnly cookie handling, sign-out revocation and expired-session denial. CI provisions an ephemeral Postgres 17 service, creates local-only roles, applies school migrations and Better Auth schema, runs backend unit + PostgreSQL RLS tests and the static seed checks.

The PostgreSQL integration suites test synthetic owner/parent identities, public write-only lead insert, family/pupil/group isolation, trainer cross-group denial, trainer-scoped attendance update/audit, operator Auth account + role provisioning, transaction-local context reset and denied runtime role/DDL operations. They are not a full security audit. Full group/family/student policy tests, production cookie/session tests, password recovery, MFA, email verification, restore drill, accessibility and browser E2E remain future work.

## Not implemented

- No cloud/server resources, paid resources, production domain changes or deployment.
- No production credentials or real student/family/contact data.
- Family/pupil/group/session/attendance tables and RLS exist. Read endpoints for current-user families/pupils/groups/sessions/attendance, group members and trainer attendance update are implemented. Full CRUD, guardian invitations and complete parent/student/trainer portals remain incomplete.
- No invitation UI/email delivery, password reset, MFA or email verification. Operator CLI account provisioning is implemented.
- No payment gateway, file uploads, external CRM/SMS/email/analytics integrations.
- Process-local rate limiting needs shared storage/edge protection before a multi-instance production deployment.
- No legal compliance conclusion or automatic legal gate is introduced.
## Latest verified CRUD / RLS checkpoint — 11.12.2026

Exact s feature HEAD: 75f2a7180fd71e6a34b9990108e26aaebd61f7e3. PR #1 OPEN / Draft / not merged. All four static/backend push/PR workflows succeeded:
- Backend push #201: 48799416389
- Static push #292: 48799416463
- Backend PR #202: 48799427704
- Static PR #293: 48799427768

### Implemented API surface
- Public lead creation, health/readiness, Better Auth sign-in/session and current identity.
- Owner/admin leads list and stage update.
- RLS-scoped current-user reads: pupils, families, groups, group members, group sessions, group memberships and attendance.
- Trainer attendance create/update through PATCH with active-group/member RLS and same-transaction audit.
- Owner/admin POST create: families, pupils, family-pupil links, groups, group memberships, group sessions.
- Owner/admin PATCH update: families, pupils, groups, group memberships, group sessions.
- Audited soft-revoke: family-pupil links, family-guardian links, trainer assignments, student identity links.
- No generic table endpoint and no physical DELETE endpoint.

### Workspace
Owner/admin: lead CRM plus typed create forms and status controls for families, pupils, groups, memberships and sessions. Parent/student: relation-filtered pupils/families/groups/schedule/attendance. Trainer: assigned groups, roster and attendance controls. More complete text-field editing and relationship-management UI remain open.

### Database / security boundary
Migrations 001–009; separate non-superuser roles; FORCE RLS; restricted column grants; soft revocation preserves relationship history. Auth uses 8-hour DB-backed session, HttpOnly + SameSite=Lax, Secure in production and cookie cache disabled. Account creation is operator CLI only; signup remains disabled.

### Verification on exact SHA
Backend CI passed migrations 001–009, Better Auth schema, 32 unit/API tests, 37 PostgreSQL integration tests/checks, and static/seed checks. Parent create/update is denied through API and direct SQL RLS; owner/admin create/update/revoke is audited; trainer cross-group attendance write is denied; Auth sign-in, sign-out and expiry tests pass.

### Still not implemented
No production service/deployment, real school records or owner account. No in-app invitation/email delivery, password recovery, MFA or verification. Booking calendar/capacity, membership/payment ledger, P2–P5, CMS/media/FAQ/SEO/analytics APIs, shared rate limiting, production reverse proxy/TLS/secrets, backups/restore, browser reverse-proxy E2E, accessibility/mobile/performance QA remain open. Runtime config remains demo. CI is not a security certification.

