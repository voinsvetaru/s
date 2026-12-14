# Pass 16 — Ledger projection edge-case verification

Date: 2026-12-14  
Branch: `pass-16-ledger-projection-2026-12-14`  
Base: Pass 15

## Scope

Verify the existing read-only, per-membership/per-currency candidate projection across all classified ledger entry types and their reversals. Keep accounting semantics unchanged and explicitly provisional.

## Existing provisional convention (not an accounting approval)

- Charge and refund increase the candidate balance.
- Payment and credit reduce the candidate balance.
- Reversal applies the inverse movement of its original classified entry.
- Adjustment and reversal of adjustment are excluded from the candidate balance.
- Both adjustment rows and adjustment-reversal rows contribute to the gross unclassified adjustment movement amount and count; they remain flagged for review.
- Different currencies remain separate; no FX conversion or cross-currency total is calculated.

## Pass 16 changes

- Extended PostgreSQL integration coverage to exercise charge, payment, credit, refund and adjustment, including reversals of charge, payment, credit, refund and adjustment.
- Added assertions for the exact provisional component totals, reversal effect, candidate balance and adjustment-review amount/count.
- Added a second currency fixture and assertions that its candidate remains isolated from the RUB projection.
- The admin reconciliation table now exposes both gross unclassified adjustment movement amount and row count, including adjustment reversals; the explanatory note states that these movements are excluded from the candidate balance.
- Browser QA asserts the new disclosure is visible.
- Static smoke tests guard the provisional sign rules and disclosure contract.

## Boundaries

No schema migration, no change to sign convention, no accounting decision, no live financial records, no payment integration, no production database, no merge and no deployment. Synthetic fixtures run only in ephemeral PostgreSQL CI.

## Verification

Pending CI on the Pass 16 head.
