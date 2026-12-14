# Pass 17 — ledger reversal integrity

Date: 2026-12-14

## Scope

Harden the append-only membership ledger at the PostgreSQL boundary. Preserve the existing provisional projection convention; do not approve or reinterpret accounting semantics.

## Finding

The HTTP reversal route already rejects reversing a reversal and constructs a reversal using the source membership, pupil, currency and amount. The database previously enforced only that a reversal has a source reference and that a source can have at most one reversal. A privileged or future write path that bypassed the HTTP route could therefore append a reversal pointing to another reversal or carrying mismatched financial identity/amount fields.

## Change

Migration `017-membership-ledger-reversal-integrity.sql` adds a BEFORE INSERT trigger for reversal rows. It requires:
- the referenced source row to exist;
- the source row not to be a reversal;
- membership ID, pupil ID, currency and amount to match the source exactly.

The existing unique partial index remains the database-level one-reversal-per-source guard. The existing append-only trigger and runtime privilege boundary remain unchanged. No UPDATE/DELETE capability is added.

## Tests

PostgreSQL integration tests use synthetic records and attempt direct inserts through `school_runtime`, bypassing the HTTP route:
- mismatched amount is rejected;
- mismatched currency is rejected;
- reversal-of-reversal is rejected.

Existing API tests continue to cover idempotency, single-reversal races, shared idempotency-key conflicts and append-only/RLS restrictions. Static smoke checks assert the migration and direct-insert tests are present.

## Boundaries

- No production database or live student/financial data.
- No accounting sign convention or projection change.
- No currency conversion or confirmed amount due.
- No merge or deployment.
