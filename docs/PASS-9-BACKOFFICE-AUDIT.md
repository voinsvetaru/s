# Pass 9 — back-office audit checkpoint

Date: 12.12.2026  
Status: AUDIT COMPLETE / implementation backlog in BZ.

Source of truth: [BZ audit](https://github.com/voinsvetaru/BZ/blob/pass-9-backoffice-audit-2026-12-12/audit/backoffice-workflow-audit-2026-12-12.md).

This pass is a code/documentation audit only. It does not claim production readiness.

## Confirmed capabilities
- Better Auth sign-in/session; self-registration disabled; operator-only CLI provisioning.
- Server-side role assignments and relationship-scoped RLS.
- Admin CRUD for core family/pupil/group/membership/session records and relationship revoke.
- Scoped family/pupil/group/session/attendance reads; assigned trainer attendance update; controlled owner correction for cancelled sessions.
- Session booking/capacity APIs with concurrency locking.
- Append-only membership ledger with reversal.
- Transactional audit inserts for key mutations.

## Back-office gaps
- Invitation/recovery/MFA/email verification lifecycle is incomplete.
- Orphan Auth-account reconciliation after failed school-role transaction needs an operator-safe recovery command.
- Membership pause/renew/expire/cancel lifecycle is not a complete workflow.
- Waitlist promotion, cancellation deadlines and notification policy are missing.
- Attendance close, reasoned immutable corrections and reconciliation are incomplete.
- Recurring schedule/conflict detection is not evidenced.
- Ledger balance/period reporting and audit explorer/export are not evidenced.
- Full server-mode E2E for all five roles, backup/restore drill, monitoring and distributed rate limiting remain outstanding.

## Safety
Runtime stays `demo`; no real accounts/data, provider setup, production changes, merge or deployment. External provider choices remain owner-gated.

## Next
Pass 10: identity lifecycle and operator recovery, beginning with orphan-account reconciliation and role grant/revoke audit. Email delivery stays disabled.


## Exact-head CI

- Site smoke-test push run [48930689377](https://github.com/voinsvetaru/s/actions/runs/48930689377) — SUCCESS on exact documentation HEAD `23997a3eefafa27ba7136e159a3cc8ecb9dd338f`.
- PR #3 remains OPEN / Draft / unmerged, stacked on Pass 8 branch. This is a documentation-only commit; no runtime behavior changed.
