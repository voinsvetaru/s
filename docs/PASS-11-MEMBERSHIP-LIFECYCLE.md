# Pass 11 — Membership lifecycle and ledger reconciliation

Date: 2026-12-14
Branch: pass-11-membership-lifecycle-2026-12-14
PR: https://github.com/voinsvetaru/s/pull/5
Base: Pass 10 PR #4 (stacked, unmerged).

## Schema and RLS

Migration 016:
- Adds cancelled status and cancelled_at.
- Replaces active-only uniqueness with one active/paused membership slot per group/pupil.
- Adds append-only membership_lifecycle_events with old/new status/date snapshots, effective date, reason, related membership, actor and request ID.
- Rejects lifecycle event UPDATE/DELETE; membership FK uses RESTRICT to retain history.
- Parent/student RLS now exposes historical memberships; student identity links can read their own pupil/group history.
- Trainers retain roster access for assigned groups but do not receive lifecycle event reason/actor metadata.
- Runtime owner/admin INSERT/UPDATE grants and policies fix the previous mismatch where group_membership API writes lacked database privileges.
- Security-definer active-target helper avoids recursive RLS when validating group/pupil targets.
- Read-only membership_ledger_projection groups by membership and currency.

## API

- POST /api/v1/admin/group-memberships — create active/paused term + created event.
- PATCH /api/v1/admin/group-memberships/:membershipId — pause, resume, complete, cancel, date-adjusted; terminal records cannot be edited.
- POST /api/v1/admin/group-memberships/:membershipId/renew — create new term from completed/cancelled or date-expired active membership; old/new event records link each other.
- GET /api/v1/me/group-memberships/:membershipId/events — RLS-scoped history; staff metadata hidden from parent/student.
- GET /api/v1/admin/membership-ledger/reconciliation — per-membership/per-currency component totals and provisional candidate balance.

## Business-rule boundaries

- starts_on and ends_on are inclusive. Effective expiry uses Europe/Moscow local date.
- Expiry is derived; no background mutation. An expired active term is finalized as completed only when an explicit renewal occurs.
- Pause does not extend ends_on.
- One active/paused membership slot per pupil/group is a conservative invariant; confirm with the school owner before production.
- Renewal creates a new record; terminal historical records remain immutable through lifecycle events.
- Candidate balance sign convention is provisional: charge/refund positive, payment/credit negative, reversal negates original known movement. Adjustment direction is not encoded and adjustments are excluded/flagged.
- Currency remains separate; no FX or confirmed amount-due result.

## Verification

Latest exact-head verification: 23132f12993990676a6887df649a4310dd3120e1 passed:
- Backend/RLS run 49321945357 — SUCCESS.
- Static/site run 49321926800 — SUCCESS.
- Unit/API 104 passed; PostgreSQL integration 113 passed; zero failures.

No live membership or ledger records were changed. No production deployment, merge or email delivery.


## Final refinements and verification — 14 December 2026

- Renewal treats both active and paused memberships with `ends_on < Europe/Moscow today` as expired. On explicit renewal, either status is finalized to completed before the new active term is inserted. Expired paused memberships cannot simply be resumed.
- Effective status in member and admin listings reports expired for both active and paused terms after the inclusive end date.
- Parent/student event history omits internal reason, actor_user_id and request_id. Owner/admin retains those operational details. Trainers do not receive lifecycle event detail through RLS.
- Ledger API accepts ISO timestamps with optional fractional seconds (1–6 digits) and requires Z or an explicit offset.

Exact final s HEAD: `23132f12993990676a6887df649a4310dd3120e1`.
- Backend/RLS CI [49321945357](https://github.com/voinsvetaru/s/actions/runs/49321945357) — SUCCESS.
- Static/site CI [49321926800](https://github.com/voinsvetaru/s/actions/runs/49321926800) — SUCCESS.
- Backend unit/API: 113 tests, 104 passed, 0 failed, 9 integration-only skipped.
- PostgreSQL/RLS integration: 113 passed, 0 failed, 0 skipped.
- Migration 016 applied in isolated PostgreSQL 17 CI.

No real school data, memberships or ledger rows changed. No merge, deployment, paid infrastructure or external messages.


## Final verification

Exact s code head: 23132f12993990676a6887df649a4310dd3120e1.
- Backend/RLS CI: 49321945357 SUCCESS (104 unit/API + 113 PostgreSQL integration, zero failures).
- Static/site CI: 49321926800 SUCCESS.
- Parent/student event history hides staff reason, actor ID and request ID; owner/admin retain operational details.
- Date expiry applies to active and paused terms; pause never extends ends_on. Expired paused terms may be renewed, but not resumed without an audited date adjustment.

