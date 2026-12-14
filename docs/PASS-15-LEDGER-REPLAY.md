# Pass 15 — Ledger reversal replay safety

Date: 2026-12-14  
Application branch: `pass-15-ledger-replay-2026-12-14`  
Base: `pass-14-ledger-concurrency-2026-12-14`

## Finding

The reversal endpoint previously treated an existing idempotency key as a duplicate whenever it referenced the same source ledger entry. It did not compare the reversal's effective timestamp or description. A request that reused the key with a changed payload could therefore receive a successful duplicate response.

The admin UI also generated a new key for every click and did not disable reversal for source rows that already had a reversal. A network retry could become a second, conflicting operation.

## Changes

- Reversal API now requires an explicit timezone-qualified `effective_at`.
- Idempotency replay reads and compares source entry ID, timestamp instant and normalized description.
- A key reused with a changed timestamp or description returns HTTP 409 `IDEMPOTENCY_CONFLICT`.
- The admin UI retains the same idempotency key and effective timestamp for retries on the same rendered action.
- The UI detects `reverses_entry_id`, disables already-reversed source rows and displays `Уже сторнировано`.
- If another operator has already reversed the source, the UI refreshes after `LEDGER_ALREADY_REVERSED`.
- PostgreSQL integration tests cover matching replay and mismatched timestamp/description conflicts.
- Browser QA covers the visible disabled state after a synthetic reversal.
- CI workflow branch filters include Pass 15.

## Financial semantics boundary

No accounting sign rules were changed. The existing candidate balance remains explicitly provisional. Adjustments and reversals of adjustments remain flagged for review; the projection must not be presented as an official amount due. A future accounting decision requires owner approval.

## Verification

Pending CI on the Pass 15 head. Synthetic fixtures only; no migration, live financial data, merge or deployment.
