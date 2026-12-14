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

Final application head: `1f6b9287635d02f75fe28f5cb0b2ec01cdd3973f`.

- Backend/RLS push CI `49363418711` — SUCCESS; 104 unit/API tests passed, 9 integration-only tests skipped in the unit phase, then PostgreSQL integration suite 113/113 passed with zero failures or skips.
- Static/site CI `49363418697` — SUCCESS.
- Browser/mobile/accessibility CI `49363418727` — SUCCESS: 14 public routes, 14 mobile routes, parent and owner portal flows, zero accessibility violations and zero page errors.
- The browser test caught and drove a fix for stale duplicate ledger panels after reversal; the final head rebuilds the owner workspace after reversal.

Synthetic fixtures and isolated PostgreSQL only; no migration, live financial data, merge or deployment.
