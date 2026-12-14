# Pass 12 — Membership lifecycle UI

Date: 2026-12-14  
Branch: `pass-12-membership-ui-2026-12-14`  
Base: `pass-11-membership-lifecycle-2026-12-14`

## Scope

Connect the Pass 11 membership lifecycle API to the existing server-rendered workspace without introducing a new frontend framework or changing the public website.

### Owner/admin workspace

- Adds a dedicated lifecycle panel to the existing school administration area.
- Displays pupil, group, current status and membership date range.
- Exposes pause, resume, complete and cancel actions only for applicable non-expired states.
- Exposes renewal for completed, cancelled and date-expired terms.
- Sends optional operator reason with the lifecycle request.
- Refreshes the school directory and ledger panel after a successful operation.
- Adds a per-membership/per-currency reconciliation table using the existing admin endpoint, with raw minor-unit values, candidate balance, adjustment review flag and provisional-balance warning.
- Leaves the append-only lifecycle event history and audit creation to the existing backend routes.

### Parent/student workspace

- Loads the RLS-scoped membership list from `GET /api/v1/me/group-memberships`.
- Loads each visible membership's events from `GET /api/v1/me/group-memberships/:membershipId/events`.
- Shows membership terms and a simplified event timeline; does not display internal reason, actor ID or request ID.
- Uses the existing family/student role path and does not expose lifecycle mutation controls.

## Implementation

- `assets/js/server-workspace.js`: family history rendering, event timeline loading, admin lifecycle panel and action handlers.
- `assets/css/server-workspace.css`: responsive lifecycle cards and action layout.
- `scripts/smoke-test.mjs`: static assertions for history endpoints, lifecycle UI wiring and provisional ledger reconciliation.

No new API route or database migration is introduced. No live records are changed by UI implementation.

## Operational safeguards

- Existing server-side authorization, validation, RLS and append-only event logic remain authoritative.
- Expired active/paused memberships are not offered pause/resume controls; the UI offers renewal only.
- Cancellation is terminal and requires explicit confirmation.
- Renewal dates are validated by the backend; the UI does not calculate balances or claim payment status.
- Parent/student event response continues to omit internal reason, actor ID and request ID.
- No merge, production deployment, payment processing or real data import.

## Verification

Static/site workflow run 49333885119 passed on the earlier UI-only head `c6700ff25634ad9abc8ad63601a0fb29487c79b5`. The subsequent reconciliation UI and its smoke assertions changed the branch head; CI must be rerun and verified for the final head. Browser/device QA is not claimed.
