> **PASS43 STATUS OVERRIDE — 16.12.2026.** Production remains NOT deployed. Backend foundation is implemented (Node.js 26, Fastify 5, Better Auth 1.7.30, PostgreSQL 17, RLS and controlled provisioning CLI), but no production host/database/domain/secrets manager/monitoring/backup restore/email delivery/CRM has been configured. Runtime remains DEMO; public intake is disabled. The canonical homepage is owner-approved for indexing (`index,follow`). P1 current in-person training is owner-confirmed at 4,500 RUB/month; the two recorded venues and general timetable are owner-confirmed in BD main (2026-12-16 owner decision). These facts do not authorize payments, production activation or intake. Exact per-group ages/levels, lesson duration/end time and monthly visit count remain unspecified. Exact per-group ages/levels, lesson duration/end time and monthly visits also remain unspecified. No real personal data or accounts are active.

---

# Backend foundation — «Воин Света»

**Status as of 2026-12-15:** Pass28 technical acceptance complete on exact candidate SHA `af7cf9768219855b07d7f47998b3591ab1dec9ef`; production deployment is not authorized.  
**Not production-ready / not deployed.** Runtime remains `demo`; no real accounts, CRM records or pupil/family personal data have been imported.

## Current implemented scope

- Node.js 26 + Fastify 5 + Better Auth 1.7.30 + PostgreSQL 17.
- Separate non-superuser database identities for owner/migrations, Better Auth and restricted runtime; FORCE RLS, narrow grants and transaction-local identity context.
- Owner/admin CRUD and relationship management for families, pupils, groups, group memberships, sessions, family guardians, trainer assignments and student identities.
- Server-derived parent/student/trainer scopes; assigned-trainer attendance operations; audited relationship and role revocation.
- Public lead intake contract (currently disabled in committed runtime), protected CRM, booking lifecycle/capacity, membership lifecycle, append-only subscription/payment journal and reconciliation projections.
- Invitation primitives and operator-assisted password recovery; external email delivery intentionally disabled.
- Privacy-minimised notification outbox for booking events; worker/provider delivery intentionally disabled.
- Synthetic staging Compose, fail-closed staging preflight and synthetic-only backup/restore CI.
- Production Dockerfile/Compose template and configuration preflight; these are examples, not deployed infrastructure.
- Liveness/readiness checks, operator health probe, incident/backup/secret-rotation/rollback runbooks.
- Backend unit tests and PostgreSQL RLS integration tests run in GitHub Actions.

## Current release gates

- No production host, database, TLS/reverse proxy, secret manager, offsite backup/PITR, monitoring or alert provider configured.
- No external notification/email provider or worker configured.
- Legal texts, processing model, retention and provider contracts require owner/lawyer review.
- P1 current prices, membership composition, two venues and general timetable are owner-confirmed in BZ/BD; do not label them provisional. Exact per-group ages/levels, lesson duration/end time and monthly visit count remain unspecified. Public intake remains disabled.
- Do not place real pupil/child/family/client personal data or secrets in GitHub, tests, fixtures or demo mode.
- Production deployment, account provisioning, real-data import and public launch require explicit owner approval.

## CI evidence

Pass27 exact HEAD `53e8ba9a2f093078e88c1facd7ad448b89177511`:
- Backend/RLS: https://github.com/voinsvetaru/s/actions/runs/49616484850 — SUCCESS.
- Static/Site: https://github.com/voinsvetaru/s/actions/runs/49616469239 — SUCCESS.

Pass28 exact candidate SHA and final CI links are recorded in the Pass28 audit and GitHub PR #22. CI success is not production certification.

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


## Controlled school-role revocation (Windows PowerShell)

Role revocation is a separate operator-only action; it is not exposed as an HTTP endpoint. From `backend/`, with the local `MIGRATION_DATABASE_URL` configured for the dedicated non-superuser `school_owner` role:

```powershell
npm run user:revoke-role
```

The CLI requires an operator-entered Better Auth user ID for the acting owner, the exact UUID of the target active school-wide role assignment, and the confirmation phrase `REVOKE SCHOOL ROLE`. Use an assignment ID obtained from a trusted operator review; do not guess or derive it from a person's email. The command verifies that the supplied ID currently has an active, non-banned school-owner assignment. It does not independently authenticate the human at the terminal against a Better Auth login/session; the actor ID is an operator-supplied audit attribution. Verify the owner's identity out-of-band. Do not use this workflow in production until actor approval is bound to an authenticated owner session.

Safety properties:
- Requires database identity `school_owner`; rejects SUPERUSER and BYPASSRLS.
- The supplied actor ID must resolve to an active, non-banned school `owner` assignment; admin is not sufficient. This is a trusted-operator check, not interactive human authentication.
- The actor cannot revoke their own role through this workflow.
- Locks active owner assignments in a transaction and refuses the last-owner state as a second safety check.
- Revokes only the selected active school-wide assignment; historical row is retained with `revoked_at`.
- Appends the audit event in the same transaction; audit failure rolls back the role change.
- No Auth account is banned/deleted, no relationship row is removed, and no email or invitation is sent.
- Re-running against an already revoked/missing assignment fails closed without a duplicate audit event.

This is a controlled access revocation tool, not an account deletion or relationship-cleanup workflow. Review the target assignment and business context before execution. Never run it against production until production credentials, owner identity, backup/restore and an explicit operational approval are independently verified.

## Provider-neutral invitations (email delivery disabled)

Invitations are role grants for an **existing, active Better Auth account**. Self-signup remains disabled; this API does not create accounts and does not send email.

API:
- `GET /api/v1/admin/invitations` — owner/admin list of the latest 100 invitations with computed `pending`, `accepted`, `revoked` or `expired` status. Token hashes are never returned.
- `POST /api/v1/admin/invitations` — create an invitation. Owner/admin may invite parent, trainer or student; only owner may invite admin/owner. Parent requires an active family, trainer an active group, student an active pupil. Expiry is 1–168 hours (default 168).
- `PATCH /api/v1/admin/invitations/:invitationId/revoke` — revoke a pending invitation.
- `POST /api/v1/invitations/accept` — authenticated invitee submits the token. The signed-in account email must match the invitation email.

Security and lifecycle:
- 32 random bytes per token; only SHA-256 hash is stored.
- Raw token is returned once at creation and is not written to audit logs.
- Token is single-use, expires, and can be revoked.
- Acceptance rechecks that the inviter still has an active, non-banned role allowed to issue that invitation and that the invitee account is active and email-matched.
- Role assignment, family/trainer/student relationship, invitation acceptance and audit event commit atomically.
- Concurrent duplicate invitations are serialized by an advisory transaction lock.
- No SMTP/provider adapter is called. API response explicitly marks delivery as not sent; use a separately approved secure handoff. No invitation UI is included yet.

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

The PostgreSQL integration suites test synthetic owner/parent/student/trainer identities, public write-only lead insert, family/pupil/group isolation, HTTP API scope enforcement, cross-trainer denial, trainer-scoped attendance update/audit, immediate access loss after relationship revocation and school-role revocation (while relationship rows remain active), operator Auth account + role provisioning, transaction-local context reset and denied runtime role/DDL operations. Unit/API tests also cover owner/admin mutation denial for parent/trainer/student roles, audit failure rollback and normalized DTO validation. Migration 011 makes active parent/trainer/student school roles a prerequisite for RLS visibility of guardian, trainer-assignment and student-identity links; role revocation therefore removes downstream family/group/pupil/session/attendance access without requiring a separate relationship-row update. These suites are not a full security audit. Concurrency/race review, production cookie/session hardening, password recovery, MFA, email verification, restore drill, accessibility and full browser E2E remain future work.

## Not implemented

- No cloud/server resources, paid resources, production domain changes or deployment.
- No production credentials or real student/family/contact data.
- Family/pupil/group/session/attendance tables and RLS exist. Read endpoints for current-user families/pupils/groups/sessions/attendance, group members and trainer attendance update are implemented. Full CRUD, guardian invitations and complete parent/student/trainer portals remain incomplete.
- No invitation UI/email delivery, password reset, MFA or email verification. Operator CLI account provisioning is implemented.
- No payment gateway, file uploads, external CRM/SMS/email/analytics integrations.
- Process-local rate limiting needs shared storage/edge protection before a multi-instance production deployment.
- No legal compliance conclusion or automatic legal gate is introduced.

## Latest verified backend checkpoint — 11.12.2026

Exact s feature HEAD: `56254498e7d201b2e9bea8b723b174f36d50706b`. PR #1 OPEN/Draft/unmerged; main unchanged; runtime demo; not deployed.

### API and database
- Migrations 001–011; separate non-superuser DB roles; FORCE RLS; narrow column grants; forward-only SHA-256 migration runner.
- Better Auth sign-in/session, self-signup disabled, 8-hour DB-backed session, HttpOnly/SameSite=Lax, Secure in production, cookie cache disabled.
- Operator-only CLI creates Auth accounts and grants initial school role; no public signup/account/role endpoint.
- Owner/admin CRUD: families, pupils, groups, family-pupil links, group memberships and sessions.
- Parent/trainer/student assignment routes link pre-provisioned accounts only. Migration 010 uses SECURITY DEFINER boolean role check with pinned search_path, owner/admin actor validation and expected active target role; PostgreSQL INSERT RLS repeats the check.
- Active relationship lists and audited soft revoke for family-pupil, family-guardian, trainer assignment and student identity links.
- RLS-filtered reads for current-user pupils/families/groups/members/sessions/attendance.
- Trainer attendance upsert for active members of assigned groups; cross-group writes denied. Paused/completed memberships are excluded by the API and RLS.
- Production config requires canonical HTTPS origins and an origin-only Better Auth base URL; mutation requests with an untrusted Origin are rejected before authentication/database access.
- Admin membership date and session date/time/location edits use Europe/Moscow formatting and explicit +03:00 submission.
- Same-origin HTTP Auth test covers sign-in, cookie flags, /me, sign-out and expired-session denial.

### Pass5 QA — current security/regression coverage
- HTTP integration tests prove separate guardian, student and trainer API scopes across families, pupils, memberships, groups, sessions and rosters.
- Cross-group attendance updates are denied in both trainer directions.
- Owner revocation of guardian, trainer and student identity links immediately removes their dependent API access; unaffected users retain their own scope.
- Migration 011 requires active parent/trainer/student school roles for relationship-based RLS reads, so role revocation also removes dependent data access while link rows remain active.
- Trainer UI disables attendance controls for paused/completed memberships; completed sessions remain editable for post-session attendance entry.
- Parent/trainer/student cannot invoke owner/admin create, update or relationship-revoke routes.
- Audit insert failure triggers rollback; no partial school mutation is committed.
- Whitespace-only family/pupil/group names and relationship labels are rejected after normalization.
- Origin, response-header and production configuration regressions are covered.

### Workspace
Owner/admin: CRM plus typed family/pupil/group/membership/session forms, relation assignment, lists, status/date/time editing and confirm-before-revoke controls. Parent/student: relation-filtered pupils/families/groups/schedule/attendance. Trainer: assigned groups, roster and attendance controls.

### Exact CI — all SUCCESS on SHA 56254498e7d201b2e9bea8b723b174f36d50706b
- Backend push: 48845073728
- Static push: 48845074407
- Backend PR: 48845080793
- Static PR: 48845080847

Both backend workflows passed PostgreSQL 17 bootstrap, migrations 001–011, Better Auth schema, unit/API suite, PostgreSQL RLS integration including HTTP scope and revocation tests, and root static/seed checks. Both static workflows passed. Synthetic identities/fixtures only.

### Remaining
No invite/email delivery, password recovery/MFA, booking calendar/capacity, membership/payment ledger, P2–P5, CMS/media/analytics backend, shared rate limiter, production proxy/TLS/secrets, backup/restore, reverse-proxy browser E2E or final accessibility/mobile/performance QA. No real owner account or school records. Runtime stays demo; PR stays Draft; no merge/deployment. CI is not a security certification.


## Pass 8 — booking, capacity and immutable ledger (12.12.2026)

See [Pass 8 implementation and verification contract](../docs/PASS-8-BOOKING-LEDGER.md).

- Migration 014 introduces `school.session_bookings`, nullable `group_sessions.capacity`, RLS and append-only `school.membership_ledger_entries`.
- Booking requests are separate from lead appointment requests in `school.bookings`.
- Confirmation serializes on the session row before counting confirmed seats; concurrent confirmation tests use synthetic PostgreSQL fixtures.
- Ledger rows use integer minor units and explicit currency. UPDATE/DELETE are blocked; corrections append reversals.
- Better Auth password reset is wired to a provider-neutral email adapter which is intentionally unconfigured and fails closed. Invitations, email verification and MFA remain disabled pending owner decisions.
- No payment provider, email/SMS transport, production resource, real school data or deployment is configured.
- Current implementation branch: `pass-8-booking-ledger-2026-12-12`, Draft PR #2. Do not merge or deploy without explicit approval.


### Pass 8 exact-head validation

Implementation SHA `143de6c5aedae43f6caa5332305ff2b020578d3d` passed all push and PR checks on 12.12.2026:
- Backend push #48928375891 — SUCCESS, 84/84 tests.
- Backend PR #48928381531 — SUCCESS, 84/84 tests.
- Static push #48928375890 and PR #48928381552 — SUCCESS.
- Browser/mobile/accessibility PR #48928381577 — SUCCESS.

A subsequent documentation-only update records this result in `docs/PASS-8-BOOKING-LEDGER.md`. Recheck all applicable workflows on the current PR head before merge. PR remains Draft and no deployment is authorized.


## Identity lifecycle — read-only orphan-account reconciliation

The operator-only report checks Auth users that have no active school-wide role assignment. It separately flags accounts that still have an active family/trainer/student relationship without an active role, because that is a consistency issue requiring manual investigation.

From `backend/` in PowerShell, with the local `MIGRATION_DATABASE_URL` configured for the dedicated non-superuser `school_owner` role:

```powershell
npm run user:reconcile-report
```

Safety properties:
- Read-only SQL only; no account is banned, deleted, invited, or granted a role.
- Requires database identity `school_owner` and rejects SUPERUSER/BYPASSRLS.
- E-mail local parts are masked in the report.
- Accounts younger than 24 hours are classified as recent; older unassigned accounts are flagged stale.
- Relationship-without-role inconsistencies are highlighted independently of age.
- Every result requires human review. Never automatically grant roles based on an orphan report.

This command is an operator diagnostic, not an invitation or recovery delivery workflow. Email and MFA remain disabled pending provider and policy approval.

## Membership lifecycle and ledger reconciliation

Membership API:
- POST /api/v1/admin/group-memberships — create an active or paused membership and append a created event.
- PATCH /api/v1/admin/group-memberships/:membershipId — active/paused transitions, completion, cancellation and date adjustment. Completed/cancelled records are terminal.
- POST /api/v1/admin/group-memberships/:membershipId/renew — create a new active term from a completed/cancelled or date-expired active record. The prior membership and new term are linked in append-only history. Paused memberships must first be resumed or explicitly completed/cancelled.
- GET /api/v1/me/group-memberships/:membershipId/events — state/date history. Parent/student responses omit staff reason, actor ID and request ID; owner/admin can see operational details.
- GET /api/v1/admin/membership-ledger/reconciliation — per-membership/per-currency projection.

Lifecycle rules:
- starts_on and ends_on are inclusive date-only values. Effective expiry is derived for active or paused memberships using Europe/Moscow local date; there is no scheduled mutation or expiry worker. An expired paused term cannot be resumed without a date adjustment or renewal.
- Pause does not extend ends_on. No pause-extension rule is assumed.
- One active/paused membership slot is enforced per pupil/group. Completed/cancelled terms remain historical records.
- Lifecycle events are append-only; UPDATE/DELETE are rejected. Audit events are written in the same transaction.
- Parents and students retain read access to their own historical membership rows and state/date events. Trainers retain assigned-group roster visibility, not lifecycle event reasons.

Ledger projection is a **provisional candidate**, not an official amount due:
- charge/refund are treated as positive; payment/credit as negative.
- reversal negates a known original movement.
- adjustment direction is absent from the source schema; adjustments are excluded from candidate balance and flagged for manual review.
- results are grouped by currency. No FX conversion or cross-currency total is produced.
- Owner approval of accounting semantics is required before treating the candidate as accounting truth.

Migration 016 also supplies the runtime INSERT/UPDATE grants and RLS policies required by the pre-existing group_membership create/update API.

## Signed database identity context (Pass 20)

The authenticated API no longer treats the caller-writable `app.user_id` GUC as an identity. Every authenticated request starts a database transaction, obtains its PostgreSQL transaction ID, and sets a short-lived HMAC-SHA-256 assertion. RLS policies and identity-sensitive helpers resolve the principal through `school.current_user_id()`; missing, malformed, forged, expired or cross-transaction assertions return no identity.

### Local setup

1. Generate a fresh 32-byte key with Node.js:

   ```powershell
   node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
   ```

2. Put the generated value in the local `.env` file as `IDENTITY_CONTEXT_HMAC_KEY=...`. Do not commit `.env` or share the key.
3. Apply migrations and provision the same key into the isolated database using the migration/operator connection:

   ```powershell
   npm run db:migrate
   npm run identity:key:provision
   ```

4. Start the API. `DATABASE_URL` must use `school_runtime`; `MIGRATION_DATABASE_URL` must use the non-superuser `school_owner` role only for migrations and key provisioning.

### Production boundary and rotation

- Generate a new independent 32-byte key in the production secret manager. Never reuse the CI test value or local development key.
- Set `IDENTITY_CONTEXT_HMAC_KEY` only in the trusted backend process environment and provision the identical bytes through the operator-only migration connection.
- The key table is not readable or writable by `school_runtime`; only the SECURITY DEFINER validator can read it.
- This version has one active key row. Rotation replaces the stored key and invalidates outstanding assertions. Coordinate backend secret replacement and database provisioning during a controlled maintenance window.
- Never expose `DATABASE_URL`, `MIGRATION_DATABASE_URL`, or `IDENTITY_CONTEXT_HMAC_KEY` to browsers, public artifacts, or untrusted agents.
- CI provisions a deterministic test-only key in an ephemeral PostgreSQL instance. That value is not a production secret.
- Pass 20 does not provision a production key, connect to production databases, merge this PR, or deploy the application.


## Pass 21 — production-readiness hardening (audit stage)

The application now fails startup unless the database pools authenticate with the intended login and effective roles:
- `DATABASE_URL` must be `school_runtime`.
- `AUTH_DATABASE_URL` must be `school_auth`.
- The migration/operator identity `school_owner` must never be used by the HTTP API.

`GET /readyz` verifies the live runtime pool role and returns 503 if the role is wrong. This is important because `school_owner` has explicit operator maintenance policies and must not be substituted for the restricted runtime identity.

The API also adds anti-framing, Referrer-Policy and Permissions-Policy response headers. HSTS is emitted only when `NODE_ENV=production`; the production reverse proxy must terminate HTTPS correctly.

These changes are defensive startup/runtime checks, not a production deployment. Production secret-manager integration, backup/restore, external rate-limit storage, TLS/reverse-proxy deployment, monitoring, dependency lockfile and provider setup remain open. See `docs/PASS-21-PRODUCTION-READINESS.md`.

## Owner-assisted password recovery (Pass24)

Self-service password reset email is intentionally unavailable until an owner-approved email transport is configured. The Better Auth HTTP runtime rejects reset-email delivery when no provider exists; it does not log or expose reset URLs.

A local operator can prepare a single-use, 15-minute reset link for an existing active account after independently verifying the person's identity through a known school channel:

```powershell
$env:PASSWORD_RESET_REDIRECT_URL = "https://voinsvetaru.github.io/s/reset-password.html"
npm run user:password-reset
```

The redirect URL's origin must be present in `TRUSTED_ORIGINS`. The operator CLI requires an active, non-banned school owner/admin ID and the exact confirmation phrase `ISSUE PASSWORD RESET HANDOFF`. The ID is checked against the database, but terminal input is not proof that the human is the owner; verify the operator out of band. The CLI does not send email. It prints the reset URL once for transfer through a separately verified private channel. Never paste it into GitHub, this chat, logs, tickets or shared documents.

The audit event records only the actor ID, target Auth user ID, request ID and action; it never stores the email, token or reset URL. The reset page removes the token from the address bar immediately and submits it directly to Better Auth. Password reset revokes all existing sessions. A reset token is one-time and expires after 15 minutes.

No email provider, real account, real reset token or external delivery is configured by this change. Production use remains blocked until the operator workflow and recovery channel are approved and tested with the actual production origin.

## Provider-neutral notification outbox (Pass25)

Booking lifecycle events are written to `school.notification_outbox` in the same database transaction as the booking change:

- `session_booking.requested`
- `session_booking.confirmed`
- `session_booking.cancelled`

The outbox stores only the recipient's internal user ID, event key, aggregate reference, idempotency key, queue state and delivery metadata. It does not store email addresses, message bodies, child/family names, invitation tokens or password-reset links. RLS limits recipient reads to their own events and owner/admin reads to the school queue.

`notification-delivery.mjs` is a provider-neutral adapter. It is deliberately unconfigured and fails closed until the owner approves a provider, data-processing terms, hosting region and budget. No worker sends notifications in this pass; queued events remain pending for a later operations/integration step. Do not enable real delivery or insert real personal data in staging.

## Operations and recovery probes (Pass26)

- `GET /healthz` is a liveness probe and does not query the database.
- `GET /readyz` verifies the runtime database login/effective role is `school_runtime` and reads the migration ledger. It returns migration count and latest migration filename only; it returns a generic 503 on failure.
- `npm run ops:health` checks both endpoints against `API_BASE_URL` (defaults to `BETTER_AUTH_URL`) with a five-second timeout.

The synthetic-only backup/restore drill now preserves and compares table inventory, row counts, schema object ownership, table and column grants, required database roles, RLS enabled/forced flags, RLS policies, SECURITY DEFINER function inventory and migration ledger. This is stronger than a row-count-only restore check, but it still does not prove encrypted offsite backups, PITR, production RTO/RPO, alert delivery or incident response. See BZ `ops/` runbooks before any production deployment.


## Pass28 final acceptance

All exact-head PR checks passed on `af7cf9768219855b07d7f47998b3591ab1dec9ef`: Static/Site #49618113161, Backend/RLS #49618113244, Browser/Mobile/Accessibility #49618113247. Backend CI includes migrations, unit tests, PostgreSQL RLS integration, production Compose validation, image build, fail-closed staging and synthetic-only backup/restore. This does not provision production services or approve real-data use.
