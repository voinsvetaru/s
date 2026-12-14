# Pass 13 — Membership concurrency and conflict handling

Date: 2026-12-14  
Branch: `pass-13-membership-concurrency-2026-12-14`  
Base: `pass-12-membership-ui-2026-12-14`

## Scope

Harden simultaneous membership creation and renewal requests against duplicate current terms. Keep the PostgreSQL partial unique index as the final concurrency authority.

## Changes

- Owner/admin membership creation now translates unique-index conflict `group_memberships_current_unique_idx` into HTTP 409 `MEMBERSHIP_ALREADY_CURRENT`.
- Membership renewal applies the same mapping. Renewal continues to lock the source membership row with `SELECT ... FOR UPDATE`; the unique index prevents a second concurrent current term.
- PostgreSQL integration test now issues two simultaneous create requests for the same group/pupil and asserts one 201, one 409, and exactly one current row.
- PostgreSQL integration test issues two simultaneous renewals of the same expired membership and asserts one 201, one 409, and exactly one current term.
- Static smoke checks require both conflict handling and race tests.

## Invariants

- Database unique index remains authoritative; application checks alone do not prevent races.
- Losing request receives a stable conflict instead of an unhandled database exception / HTTP 500.
- No retry is performed automatically and no duplicate membership is created.
- All tests use synthetic CI fixtures and an isolated PostgreSQL database.
- No live memberships, payment data, production database, merge or deployment.

## Verification

Pending CI on the Pass 13 branch. Browser/UI files are unchanged from the verified Pass 12 head.
