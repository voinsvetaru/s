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

Latest exact-head CI is pending after the final family-history metadata visibility change. Earlier exact head 47a7c3af51f3e518099854102c2c276bef44d848 passed:
- Backend/RLS run 49320660210 — SUCCESS.
- Static/site run 49320644252 — SUCCESS.
- Unit/API 101 passed; PostgreSQL integration 110 passed; zero failures.

No live membership or ledger records were changed. No production deployment, merge or email delivery.
