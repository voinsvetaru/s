# Pass 18 — Ledger privacy and RLS

Date: 2026-12-14

## Finding

Row-level security restricted which lifecycle and ledger rows a user could see, but the runtime role had table-wide SELECT privileges. This allowed a parent/student with access to their own rows to select internal lifecycle metadata and ledger operational metadata directly.

## Database changes

Migration `018-ledger-privacy-rls.sql`:
- Revokes table-wide SELECT from `school_runtime` on membership lifecycle events and ledger entries.
- Grants only safe timeline and ledger fact columns to the runtime role.
- Adds `school.get_membership_lifecycle_events(uuid)`: checks owner/admin role or an active parent/student relationship. Owner/admin receive full internal details; parent/student receive their own event timeline with `reason`, `actor_user_id` and `request_id` set to NULL. Trainers and unrelated identities receive no rows.
- Adds `school.admin_membership_ledger_lookup(uuid, uuid, uuid)`: internal ledger lookup is returned only for an owner/admin identity.
- Keeps `membership_ledger_projection` as an invoker-secure view. It uses only the safe columns still granted to runtime and remains filtered by the underlying ledger RLS policy.
- Elevates the Pass 17 reversal integrity trigger to SECURITY DEFINER under a fixed search_path. An explicit `school_owner` policy supports its source-row lookup under FORCE RLS.

## API changes

- Membership history endpoint uses the privacy-filtered database function.
- Parent/student API responses omit internal lifecycle metadata keys entirely.
- Ledger idempotency replay and reversal reads use the administrator-role-checked lookup function.
- Ledger INSERT responses no longer return the internal idempotency key.

## Access matrix

| Role | Lifecycle history | Ledger facts | Internal metadata |
|---|---|---|---|
| Owner/admin | Authorized events | Authorized entries and provisional reconciliation | Available through role-checked function/API |
| Parent | Own linked pupil only | Own linked pupil only | Denied / omitted |
| Student | Own pupil only | Own pupil only | Denied / omitted |
| Trainer | No lifecycle details | No ledger rows | Denied |
| Unrelated/anonymous | No protected rows | No protected rows | Denied |

## Tests

Synthetic PostgreSQL 17 tests cover:
- direct safe-column reads and direct internal-column denial for parents/students;
- parent/student lifecycle function output and API field omission;
- cross-pupil history and ledger isolation;
- trainer lifecycle/ledger denial;
- parent/admin reconciliation route separation;
- administrator ledger lookup and existing replay/reversal behavior;
- append-only and projection invariants.

## Boundaries

No real student or financial data, no production database, no accounting convention changes, no merge and no deployment. The reconciliation remains provisional and per currency.

## Final CI verification

- Application code HEAD: `ec91b07f5659fec14e309ca81f744de83ba90d65`.
- Backend/RLS push run: [49386541973](https://github.com/voinsvetaru/s/actions/runs/49386541973) — SUCCESS.
- Backend/RLS PR run: [49386556080](https://github.com/voinsvetaru/s/actions/runs/49386556080) — SUCCESS.
- Static/site run: [49386541883](https://github.com/voinsvetaru/s/actions/runs/49386541883) — SUCCESS.
- Unit/API: 104 passed, 0 failed; 9 integration-only skipped in this phase.
- PostgreSQL 17 integration: 113 passed, 0 failed, 0 skipped.
- Migration 018 applied successfully in ephemeral PostgreSQL 17.
- Draft PR #12 remains unmerged; no production deployment.
