# Pass 14 — Ledger idempotency and reversal concurrency

Date: 2026-12-14  
Branch: `pass-14-ledger-concurrency-2026-12-14`  
Base: `pass-13-membership-concurrency-2026-12-14`

## Scope

Harden append-only financial ledger behavior under retries and concurrent operations. No accounting convention or balance calculation is changed.

## Findings and changes

- Ledger-entry replay validation previously compared membership, pupil, type, amount and currency, but not effective timestamp, external reference or description. The same idempotency key could therefore be replayed with a materially different payload and be treated as a duplicate.
- Replay comparison now includes the full normalized request payload: membership, pupil, entry type, amount, currency, effective timestamp, external reference and trimmed description.
- Reversal insert conflict handling previously mapped every SQLSTATE 23505 to `LEDGER_ALREADY_REVERSED`. It now distinguishes:
  - `membership_ledger_single_reversal_idx` → HTTP 409 `LEDGER_ALREADY_REVERSED`
  - `membership_ledger_entries_idempotency_key_key` → HTTP 409 `IDEMPOTENCY_CONFLICT`
- Reversal serialization now uses a transaction-scoped advisory lock keyed by the source entry. It does not require UPDATE privilege on the append-only ledger. Unique indexes remain the database-level final guards.

## Integration coverage

- Two concurrent identical ledger writes with one idempotency key: one 201, one 200 duplicate, one stored row.
- Reusing the key with a different amount: 409 `IDEMPOTENCY_CONFLICT`.
- Two concurrent reversals of the same source with the same key: one 201, one 200 duplicate, one reversal row.
- Two different source entries reversed concurrently with one shared key: one 201, one 409 `IDEMPOTENCY_CONFLICT`.
- Attempting a second reversal of an already reversed source with a new key: 409 `LEDGER_ALREADY_REVERSED`.
- Runtime reversal lock works with SELECT/INSERT-only ledger privileges; no UPDATE/DELETE grant or row-level UPDATE lock is introduced.

## Boundaries

- Synthetic CI fixtures and isolated PostgreSQL only.
- No new migration, no live accounting records, no payment integration, no change to provisional balance convention.
- No merge or production deployment.

## Verification

Static/site CI passed on earlier Pass 14 heads. Backend/RLS CI is rerunning after the advisory-lock correction; final verification pending.
