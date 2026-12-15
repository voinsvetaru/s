# Pass 21 — Operational security and production readiness

Date: 15.12.2026  
Application base: `pass-20-signed-db-identity-2026-12-14`  
Working branch: `pass-21-production-readiness-2026-12-15`  
Status: **initial audit + fail-closed hardening implemented; production NOT ready**

## 1. Scope and method

Reviewed the live Pass 20 application branch, pull-request metadata, backend configuration, authentication, database roles/bootstrap, local Compose file, GitHub Actions workflows, and operational documentation. Findings below distinguish repository evidence from infrastructure settings that cannot be verified through the repository connector.

This is a repository-level readiness review, not a penetration test, legal opinion, infrastructure audit, or production certification.

## 2. Implemented in this pass

### 2.1 Enforce database identity at startup

The API now verifies both PostgreSQL identities before binding its HTTP listener:
- `DATABASE_URL`: both `session_user` and `current_user` must equal `school_runtime`.
- `AUTH_DATABASE_URL`: both `session_user` and `current_user` must equal `school_auth`.

This is a critical boundary. The dedicated `school_owner` role has explicit operator/maintenance RLS policies and must never be used by the public HTTP API. A miswired runtime connection could otherwise inherit capabilities intended only for controlled operator tasks.

Startup closes both pools and fails closed if either role is incorrect. The `/readyz` endpoint also checks that its live runtime connection remains `school_runtime`; mismatch returns HTTP 503.

### 2.2 Response security headers

Added:
- `X-Frame-Options: DENY`
- `Referrer-Policy: strict-origin-when-cross-origin`
- `Permissions-Policy: camera=(), microphone=(), geolocation=()`
- `Strict-Transport-Security: max-age=31536000` only when `NODE_ENV=production`
- Existing `X-Content-Type-Options: nosniff` and `Cache-Control: no-store` retained.

HSTS is deliberately scoped to the API origin; `includeSubDomains` is not enabled. HSTS is meaningful only when the production reverse proxy terminates HTTPS correctly. A Content-Security-Policy is not invented here because the final hosting/origin and frontend asset policy are not yet verified.

### 2.3 Regression coverage and CI

Added unit/API tests for:
- correct runtime login/effective role;
- rejection of `school_owner` as the runtime role;
- rejection when `SET ROLE` changes the effective role;
- readiness returning 503 for a wrong runtime role;
- anti-framing, referrer and permissions headers.

Added the Pass 21 feature branch to backend push CI. Pull-request validation continues to run on backend changes.

## 3. Findings and production blockers

| Severity | Finding | Evidence / impact | Status |
|---|---|---|---|
| Critical | Runtime DB identity could be misconfigured | Operator `school_owner` has explicit maintenance policies; wrong connection role could undermine intended RLS boundary | **Fixed in this branch** with startup and readiness checks |
| High | No production secrets manager is configured | HMAC key and Better Auth secret are read from process environment; docs describe out-of-band provisioning but no platform integration exists | Open; provider/infrastructure decision required |
| High | HMAC key rotation is single-key replacement | Migration 020 stores one active key; replacement invalidates outstanding signed contexts; no overlap/rollback rotation protocol | Open; design and runbook required before production |
| High | No production database/server deployment | Only local PostgreSQL Compose and ephemeral CI PostgreSQL are present; no production host, TLS proxy, domain, or deployed API verified | Open; no deployment authorized |
| High | Backup and restore are not operationally verified | No production backup policy, retention, restore drill, RPO/RTO, or evidence of recoverability | Open |
| High | Rate limiting is process-local | `@fastify/rate-limit` has no shared store; limits do not aggregate across multiple API instances | Open; remain single-instance or add shared store before scaling |
| High | Public lead intake remains disabled by default | `PUBLIC_LEAD_INTAKE_ENABLED=false`; consent version unset in example; no approved CRM/data-storage destination is configured | Correct fail-closed default; owner decision required |
| High | Email, password recovery, invitations delivery and MFA are not operational | Email adapter intentionally throws when unconfigured; invitations return a raw one-time token for manual secure handoff; no sender/provider, MFA or verification configured | Open; do not claim these workflows are live |
| Medium | Dependency resolution is not reproducible | `backend/package-lock.json` was not found on the reviewed branch; CI uses `npm install` with caret ranges | Open; generate and commit lockfile, then use `npm ci` |
| Medium | GitHub Actions are referenced by mutable version tags | Workflows use tags such as `actions/checkout@v4`, `actions/setup-node@v4`, `actions/upload-artifact@v4` rather than immutable commit SHAs | Open; pin reviewed SHAs and automate update review |
| Medium | Observability is minimal | Request IDs and redacted error-code logging exist; no external error tracking, metrics, alert routing, or operational dashboard is configured | Open |
| Medium | Readiness check is intentionally narrow | `/readyz` checks runtime role and DB reachability; it does not prove Auth DB reachability, HMAC key provisioning, email delivery, or downstream services | Partially improved; define full readiness contract before deployment |
| Medium | Additional browser security policy is incomplete | Anti-framing/referrer/permissions headers added; CSP and proxy-level headers remain unconfigured | Partial; finalize after hosting/origin selection |
| Medium | Repository secret-history audit is incomplete | No matching common token/private-key patterns appeared in indexed default-branch code search; this does not scan all feature branches or historical Git objects | Unverified; run full history scanner and inspect GitHub secret-scanning status |
| Medium | Repository governance settings not verified | Branch protection/rulesets, required reviews, environment protection and secret-scanning settings are not exposed by inspected repository metadata | Unverified; owner/admin settings review required |

## 4. Existing controls verified in source

- Production config requires HTTPS Better Auth URL and exact non-local HTTPS trusted origins.
- Production config requires a 32-byte base64 identity HMAC key and a non-placeholder Better Auth secret of at least 32 characters.
- `.env` and `.env.*` are ignored by `backend/.gitignore`, with `.env.example` explicitly allowed.
- Local Compose binds PostgreSQL to `127.0.0.1`; fixed development passwords are clearly marked local-only.
- `school_runtime`, `school_auth`, and `school_owner` are separate non-superuser, NOBYPASSRLS roles in the local/CI bootstrap.
- Runtime identity uses transaction-bound HMAC assertions; the runtime role has no direct access to the private verification-key table.
- Fastify request-body, cookie and authorization-header logging is redacted; error logs include request ID and error code rather than user payload.
- Public lead intake is disabled by default and has route-level rate limiting.
- CI runs PostgreSQL 17 migrations, unit/API tests, RLS integration tests and static/seed checks.

## 5. Explicit limits of this audit

- GitHub code search covers the default branch, not all feature branches or historical commits. A clean search result is not proof that repository history contains no leaked secret.
- Repository metadata does not prove branch protection, GitHub secret scanning, organization policies, deployment environment protections, or external infrastructure configuration.
- CI success is not a penetration test, backup/restore drill, legal review, or production certification.
- No production key, production database, real student/family/lead/financial record, paid resource, merge, DNS change or deployment was accessed or modified.

## 6. Required next actions

1. Add reproducible dependency installation: lockfile + `npm ci`; pin GitHub Actions to reviewed immutable SHAs.
2. Select an approved production host and secret-management mechanism; keep secrets out of GitHub source and browser assets.
3. Define HMAC-key rotation, recovery and emergency revocation runbook.
4. Select production PostgreSQL and API roles; run startup-role verification against real staging configuration before any data import.
5. Define backup retention, encryption, restore drill, RPO/RTO and operator access.
6. Decide whether the first deployment is strictly single-instance; otherwise implement shared rate-limit storage.
7. Define monitoring, alerting, log retention and incident-response ownership.
8. Configure HTTPS reverse proxy, trusted origins, cookie domain/path, HSTS and CSP only after actual domain and topology are selected.
9. Verify GitHub rulesets, required reviews, secret scanning and full-history secret scan.
10. Keep public intake, email, MFA and real operational data disabled until their separate provider and owner decisions are complete.

## 7. Release decision

**NOT READY FOR PRODUCTION.** Pass 21 improves fail-closed behavior and response headers, but does not create production infrastructure or resolve the operational blockers above. Keep all stacked PRs Draft/unmerged and do not deploy without the owner's separate explicit approval.
