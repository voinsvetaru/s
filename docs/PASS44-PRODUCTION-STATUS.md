# Pass44 — production status and owner decisions

Date: 16.12.2026

## Owner decisions now recorded

- Owner authorized all previously listed GitHub, provider/budget, publication/domain, backend/data, commercial-channel and P1–P5 work items.
- Canonical public URL: https://voinsvetaru.github.io/s/
- Monthly infrastructure planning ceiling: 100,000 RUB. This is a ceiling, not a spending target.
- Continue to keep real child/pupil/family/client records, consent records, payments, credentials and secrets out of GitHub.

## Latest merged releases

| Repository | PR | Merge commit |
|---|---:|---|
| BZ | #23 | 01d04d898f0cb913bb046f329a8f6a0b2a8325ca |
| BD | #2 | ae2165b83bb0361b2d0e05625848f6ba01c28ebf |
| Site | #25 | b9f0e8c6c10a486d5269b68c203a6f866ba3b563 |
| BZ | #24 | 8e7267bf5de43f22da5492106b06659c1e052503 |

Site Pages deployment after Site #25: workflow #49753441301 — SUCCESS.

## Canonical topology correction

The public website remains on GitHub Pages. GitHub Pages cannot reverse-proxy API requests under the same origin. The production private workspace and Fastify API must therefore be hosted together on Russian infrastructure behind a same-origin reverse proxy. Do not rely on third-party cookies between github.io and an unrelated API host.

If anonymous public intake is enabled from GitHub Pages, it must use a narrowly scoped cross-origin write-only endpoint with exact CORS/Origin allowlist, abuse/rate controls, consent versioning and reviewed privacy/retention policy. Public intake remains disabled until the real endpoint and legal/operational checks are complete.

The architecture decision and provider evaluation are recorded in BZ:
https://github.com/voinsvetaru/BZ/blob/main/research/pass44-github-pages-canonical-production-architecture-2026-12-16.md

## Current live/runtime boundary

- Public static site is published at the canonical URL.
- Runtime remains DEMO.
- API base URL is empty.
- Public lead intake is disabled.
- Consent version is empty.
- index.html remains noindex,nofollow.
- No production VM/database, secrets manager, monitoring, alert delivery, offsite backup/restore drill, CRM or email transport has been provisioned.
- No real user accounts or personal data have been imported.
- No payment, SMS/email notification, analytics or social publishing integration is active.

## Production candidate

- Primary pilot candidate: Timeweb Cloud, Moscow.
- Comparator/fallback: Yandex Cloud, Russia region.
- Initial pilot target: one small Moscow VM (2 vCPU / 4 GB RAM / 50 GB NVMe or nearest available) plus a managed PostgreSQL configuration quoted separately; private DB networking, no public DB IP.
- Shared rate-limit store required before horizontal API scaling.
- Exact provider console quote, VAT, backup retention, restore guarantees, region, processing terms, SLA and support must be verified before provisioning and before real data use.

## Remaining release stages

1. Connect the browser automation/account workflow required to access the selected provider account securely; do not paste passwords or API keys into chat.
2. Obtain/confirm the itemized provider quote and set billing alerts within the 100,000 RUB/month ceiling.
3. Provision synthetic staging only; verify TLS, reverse proxy, DB isolation, secret handling, monitoring and backup restore.
4. Generate and commit the backend dependency lockfile; use npm ci.
5. Pin third-party GitHub Actions to reviewed immutable SHAs.
6. Add shared rate limiting before any multiple-instance deployment.
7. Complete browser E2E on the actual workspace origin, MFA/recovery and security review.
8. Complete qualified legal review of privacy/consent, processing roles, provider terms, retention/deletion and public intake.
9. Provision real owner/admin accounts only through the existing operator CLI after infrastructure acceptance.
10. Enable public intake, search indexing, payments, notifications, analytics and social publishing in controlled sequence after their respective technical/legal checks.

## No claim of completed production launch

Owner authorization has been received, but provider account access and payment method are not available through the current connected tools. No cloud resource has been created and no spend has occurred. Production backend and real-data intake remain off until infrastructure access and required acceptance checks are complete.
