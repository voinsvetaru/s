# Project status — «Воин Света»

Last reconciled: 2026-12-15. This file supersedes earlier Pass1–Pass5 status snapshots below the previous document history.

## Current release candidate

- App branch: `pass-28-final-acceptance-2026-12-15`.
- Umbrella Draft PR #22 targets `main`: https://github.com/voinsvetaru/s/pull/22.
- Pass27 exact HEAD: `53e8ba9a2f093078e88c1facd7ad448b89177511`.
- Pass27 Backend/RLS CI #49616484850 and Static/Site CI #49616469239: SUCCESS.
- Pass28 is the final planned acceptance pass; exact-head CI and final diff review are required before closing it.
- No PR merged, no production deployment, no GitHub Pages publication from this candidate.

## Implemented technical foundation

- Public multi-section school site and browser demo workspace.
- Fastify/Better Auth/PostgreSQL backend with disabled self-signup and operator-controlled provisioning.
- Separate database roles, FORCE RLS, narrow grants, relationship-scoped access and audit transactions.
- Server-backed family/pupil/group/session/guardian/trainer/student identity management.
- Family/student/trainer data surfaces and assigned-trainer attendance.
- Booking lifecycle and session capacity.
- Membership lifecycle and append-only financial journal with reversals/reconciliation.
- Invitation primitives and operator-assisted password recovery; external email delivery remains disabled.
- Privacy-minimised notification outbox; delivery worker/provider remains disabled.
- Synthetic staging, fail-closed preflight, disposable PostgreSQL backup/restore checks.
- Production Dockerfile/Compose templates, configuration preflight and operational runbooks.

## Current operating mode and restrictions

- Committed frontend runtime remains `mode: "demo"`.
- Public lead intake is disabled; no real lead/pupil/family data may be placed in GitHub or demo records.
- Prices and schedule are not finally approved. P2/P3/P4/P5 public content has historical/planning/unconfirmed labels; see `docs/PRODUCT-CONTENT-STATUS.md`.
- No production provider, DB, host, TLS/reverse proxy, secret manager, PITR/offsite backup or monitoring is provisioned.
- No external email/SMS/messenger delivery worker/provider is enabled.
- Legal texts, processing model, retention, contracts, consents and provider agreements remain owner/lawyer review items in BZ `LEGAL-INFO/`.
- Production launch, merge to main, public intake, paid resources, account provisioning and real data import require explicit owner approval.

## Pass history

| Pass | Scope | Status |
|---|---|---|
| 22 | Synthetic staging and operational security | Complete; Draft PR #16 |
| 23 | Core CRM workflows and role portals | Complete; Draft PR #17 |
| 24 | Identity and recovery | Complete; Draft PR #18 |
| 25 | Integrations and notification outbox | Complete technical foundation; Draft PR #19 |
| 26 | Operations and recovery | Complete synthetic CI/runbooks; Draft PR #20 |
| 27 | Production templates and legal/owner decision gate | Complete technical gate; Draft PR #21 |
| 28 | Final acceptance and controlled launch preparation | In progress; Draft umbrella PR #22 |

## Final acceptance requirements

1. Static/site CI on the exact Pass28 candidate SHA.
2. Backend/RLS CI including migrations, unit tests, PostgreSQL integration and synthetic restore drill.
3. Browser/mobile/accessibility QA on the integrated candidate.
4. Review diff for secrets, personal data, unsafe defaults and accidental public intake.
5. Confirm runtime remains demo and main/Pages remain unchanged.
6. Record remaining owner/legal/provider decisions.
7. End with a clear GO/NO-GO decision; successful CI does not authorize production deployment.

## Repository hygiene

Never commit API keys, passwords, tokens, private account identifiers, actual pupil/child/family/client personal data or internal financial records. Use synthetic fixtures only. Keep provider, budget, legal and content decisions as TODO-OWNER until explicitly approved.


## Pass28 final status — 2026-12-15

Technical acceptance COMPLETE on `af7cf9768219855b07d7f47998b3591ab1dec9ef`. Exact-head PR checks: Static/Site #49618113161 SUCCESS; Backend/RLS #49618113244 SUCCESS; Browser/Mobile/Accessibility #49618113247 SUCCESS. App PR #22 remains Draft/unmerged; main unchanged. No planned implementation passes remain. Production/public launch remains NO-GO pending owner/provider/legal approvals, infrastructure and explicit release authorization.
