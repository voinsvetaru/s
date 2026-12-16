# Pass43 — production and publication status synchronization

Date: 16.12.2026
Repository: voinsvetaru/s
Scope: documentation only. No runtime code, production configuration, public forms, SEO indexing or personal data changed.

## Current verified state

- Site PR #24 is merged. Its changes include P1 owner-confirmed prices, membership composition, two venues and general timetable.
- Public Pages deployment after merge succeeded: https://voinsvetaru.github.io/s/
- P1 current monthly prices: 4,500 RUB for each of the three directions.
- Two venues and general timetable are confirmed in the reference data.
- Exact group age/level, lesson duration/end time and monthly visit count remain unspecified; do not invent.
- Runtime remains demo, API base URL empty, public lead intake disabled, consent version empty.
- index.html remains noindex,nofollow.
- Backend foundation exists (Fastify 5, Better Auth 1.7.30, PostgreSQL 17, RLS, production Compose template), but no production VM, managed DB, domain, secrets manager, monitoring, backup/restore drill, email delivery or CRM is configured.
- No real user accounts or pupil/family/client data have been imported.
- P2 terms need receiving-school confirmation; P3 2027 is planning only; P4/P5 are development only.

## Publication boundary

This PR does not authorize production provisioning, DNS changes, public lead intake, personal-data processing, online payments, external notifications, social publication or search indexing. These require separate owner approvals and, for legal materials, qualified legal review.

## Next steps

1. Owner approves exact PR merges.
2. Owner authorizes vendor quote requests and provides an approved contact channel.
3. Owner chooses canonical domain and provider after written quote.
4. Provision empty staging only after exact spend approval.
5. Complete security, backup/restore, E2E and operational checks.
6. Obtain lawyer review and owner approval before enabling real forms.
7. Enable indexing only after explicit owner SEO approval.
