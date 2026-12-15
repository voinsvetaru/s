# Pass22 — Synthetic staging environment

Date: 2026-12-15  
Status: **Local isolated staging profile and preflight added; real staging infrastructure intentionally not provisioned**  
Base: Pass21 exact verified app HEAD `7ff05664a2f17ce32aa622d01ff57d348f155992`.

## Objective

Create a repeatable, production-like test environment without creating a paid cloud resource, choosing a data region, activating a public endpoint, sending email, or processing real school records.

## Safety boundary

- Local-only network binding: PostgreSQL listens on `127.0.0.1:55432`; API host is `127.0.0.1`.
- Dedicated Compose project and named volume separate staging DB from development DB.
- Synthetic-only records; use `example.invalid` addresses and reserved test identifiers.
- Public lead intake must remain disabled.
- No real pupil, guardian, trainer, staff, payment or contact information.
- No production keys, credentials, mail providers, CRM integrations, or public URLs.
- The committed env file is a template; copy it to ignored `.env.staging` and generate unique disposable secrets.
- This is local staging, not evidence of cloud production readiness or data residency.

## Added assets

- `docker-compose.staging.yml`: isolated DB port and volume overlay.
- `.env.staging.example`: local-only template with explicit synthetic-only markers.
- `scripts/verify-staging-config.mjs`: fail-closed preflight checks mode, loopback DB URLs, HMAC key length, Better Auth secret and disabled public intake.
- `scripts/check-disposable-backup-restore.sh`: CI-only synthetic PostgreSQL custom-format dump/restore into a separate disposable database; checks restored table inventory and row counts.
- CI executes Compose config validation, staging preflight, PostgreSQL integration tests, then the isolated backup/restore drill.
- CI runs the same preflight with disposable values.

## Windows PowerShell quick start

From `backend/`:

```powershell
Copy-Item .env.staging.example .env.staging
$bytes = New-Object byte[] 32
[System.Security.Cryptography.RandomNumberGenerator]::Fill($bytes)
$key = [Convert]::ToBase64String($bytes)
$secretBytes = New-Object byte[] 48
[System.Security.Cryptography.RandomNumberGenerator]::Fill($secretBytes)
$authSecret = [Convert]::ToBase64String($secretBytes)
$envText = Get-Content .env.staging -Raw
$envText = $envText.Replace("REPLACE-WITH-BASE64-OF-32-RANDOM-BYTES", $key)
$envText = $envText.Replace("REPLACE-WITH-A-UNIQUE-DISPOSABLE-SECRET-AT-LEAST-32-CHARS", $authSecret)
Set-Content .env.staging $envText -NoNewline
```

Then start the isolated database (Compose project name creates a separate volume):

```powershell
docker compose --project-name voinsvetaru-staging --env-file .env.staging -f docker-compose.staging.yml up -d db
```

The root compose file currently defaults `POSTGRES_DB`, user and password; ensure the values in `.env.staging` are loaded as shown. Apply roles and migrations using the staging URLs only. Before running API commands, load `.env.staging` into the current shell or use the documented dotenv flow; do not set production credentials.

Load the local environment into the current PowerShell process (dotenv does not automatically read `.env.staging`):

```powershell
Get-Content .env.staging | ForEach-Object {
  if ($_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)=(.*)

Stop and remove only this disposable staging volume after preserving any required synthetic test evidence:

```powershell
docker compose --project-name voinsvetaru-staging --env-file .env.staging -f docker-compose.staging.yml down -v
```

Never use `down -v` against a development or production project.

## Synthetic test data policy

Use only generated records:
- Names: `Synthetic Guardian A`, `Synthetic Pupil A`, `Synthetic Trainer A`.
- E-mail: `guardian-a@example.invalid` (reserved non-deliverable domain).
- Phone: `+70000000000` only where a contract requires a phone; never a real reachable number.
- IDs: deterministic UUIDs with a `00000000-0000-4000-8000-` prefix reserved for test fixtures.
- Payment references: `TEST-PAYMENT-0001`; no PAN, bank details or real payment provider.
- Dates and schedule: clearly marked test fixtures, not copied from the real school timetable.
- Every fixture/test report must carry `synthetic=true` or equivalent metadata.

Never seed from exports, screenshots, support tickets, real CRM, production DB or copied student/family records.

## Acceptance matrix

| Area | Required test | Pass condition |
|---|---|---|
| Environment | preflight with valid local values | exits 0 |
| Environment | production NODE_ENV | exits non-zero |
| Environment | non-loopback DB URL | exits non-zero |
| Environment | public intake enabled | exits non-zero |
| Environment | malformed/short HMAC key | exits non-zero |
| Database | role bootstrap and migrations | only disposable staging DB modified |
| Auth | sign-in, sign-out, expiry | session revoked/expired as expected |
| Identity | signed context | no cross-request or cross-transaction leakage |
| RLS | owner/admin/trainer/parent/student | only authorized synthetic rows visible |
| Booking | capacity contention | never exceeds configured capacity |
| Ledger | append/reversal/replay | immutable history and constraints preserved |
| Invitations | single-use/expiry/revocation | no token disclosure in logs; email remains disabled |
| Privacy | logs and exports | no secrets or personal data |
| Recovery | dump and restore synthetic DB | restored row counts/checksums match |
| Network | API/DB bind | loopback only; no public listener |

## Known limits / owner decisions

- This pass does not decide the hosting provider, country/region, budget, DNS, legal basis or CRM.
- Do not configure real email or SMS. Invitation and password-reset delivery remain blocked pending owner approval.
- Do not add public staging DNS or allow real users to sign in.
- The existing owner-role revocation CLI is not approved for production until actor identity is authenticated and independently audited.
- Backup/restore is specified as a synthetic staging drill; no production backup system is provisioned.
- Staging CI is ephemeral and does not replace a cloud staging environment or external penetration test.

## Pass22 remaining work

1. Complete staging bootstrap and negative preflight CI checks.
2. Add a deterministic synthetic fixture contract and isolated API smoke tests.
3. Perform local disposable PostgreSQL backup/restore drill and document evidence.
4. Run security acceptance matrix (auth, RLS, booking concurrency, ledger, invitation lifecycle).
5. Update BZ decision register and MASTER-CONTEXT; publish a Draft PR.
6. Carry owner-dependent production decisions forward as explicit blockers, not assumptions.

## Decision

Local synthetic staging is a safe next step. Production remains **NO-GO** until owner-approved infrastructure, data residency, secret management, authenticated operator process, backups, monitoring, email/invitations and legal review are complete.
) {
    [Environment]::SetEnvironmentVariable($Matches[1], $Matches[2], 'Process')
  }
}
npm run staging:preflight
```

Stop and remove only this disposable staging volume after preserving any required synthetic test evidence:

```powershell
docker compose --project-name voinsvetaru-staging --env-file .env.staging -f docker-compose.staging.yml down -v
```

Never use `down -v` against a development or production project.

## Synthetic test data policy

Use only generated records:
- Names: `Synthetic Guardian A`, `Synthetic Pupil A`, `Synthetic Trainer A`.
- E-mail: `guardian-a@example.invalid` (reserved non-deliverable domain).
- Phone: `+70000000000` only where a contract requires a phone; never a real reachable number.
- IDs: deterministic UUIDs with a `00000000-0000-4000-8000-` prefix reserved for test fixtures.
- Payment references: `TEST-PAYMENT-0001`; no PAN, bank details or real payment provider.
- Dates and schedule: clearly marked test fixtures, not copied from the real school timetable.
- Every fixture/test report must carry `synthetic=true` or equivalent metadata.

Never seed from exports, screenshots, support tickets, real CRM, production DB or copied student/family records.

## Acceptance matrix

| Area | Required test | Pass condition |
|---|---|---|
| Environment | preflight with valid local values | exits 0 |
| Environment | production NODE_ENV | exits non-zero |
| Environment | non-loopback DB URL | exits non-zero |
| Environment | public intake enabled | exits non-zero |
| Environment | malformed/short HMAC key | exits non-zero |
| Database | role bootstrap and migrations | only disposable staging DB modified |
| Auth | sign-in, sign-out, expiry | session revoked/expired as expected |
| Identity | signed context | no cross-request or cross-transaction leakage |
| RLS | owner/admin/trainer/parent/student | only authorized synthetic rows visible |
| Booking | capacity contention | never exceeds configured capacity |
| Ledger | append/reversal/replay | immutable history and constraints preserved |
| Invitations | single-use/expiry/revocation | no token disclosure in logs; email remains disabled |
| Privacy | logs and exports | no secrets or personal data |
| Recovery | dump and restore synthetic DB | restored row counts/checksums match |
| Network | API/DB bind | loopback only; no public listener |

## Known limits / owner decisions

- This pass does not decide the hosting provider, country/region, budget, DNS, legal basis or CRM.
- Do not configure real email or SMS. Invitation and password-reset delivery remain blocked pending owner approval.
- Do not add public staging DNS or allow real users to sign in.
- The existing owner-role revocation CLI is not approved for production until actor identity is authenticated and independently audited.
- Backup/restore is specified as a synthetic staging drill; no production backup system is provisioned.
- Staging CI is ephemeral and does not replace a cloud staging environment or external penetration test.

## Pass22 remaining work

1. Complete staging bootstrap and negative preflight CI checks.
2. Add a deterministic synthetic fixture contract and isolated API smoke tests.
3. Perform local disposable PostgreSQL backup/restore drill and document evidence.
4. Run security acceptance matrix (auth, RLS, booking concurrency, ledger, invitation lifecycle).
5. Update BZ decision register and MASTER-CONTEXT; publish a Draft PR.
6. Carry owner-dependent production decisions forward as explicit blockers, not assumptions.

## Decision

Local synthetic staging is a safe next step. Production remains **NO-GO** until owner-approved infrastructure, data residency, secret management, authenticated operator process, backups, monitoring, email/invitations and legal review are complete.
