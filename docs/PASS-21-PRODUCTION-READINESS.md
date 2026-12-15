# Pass 21 — Production Readiness Gate

Date: 2026-12-15  
Status: **NO-GO for production deployment**

Pass20 signed database identity implementation is complete and isolated CI verified on base commit `778d00b76f4e6d9d06267de5025350efd5a31856`. Pass21 is an operational security audit; it does not provision infrastructure or change runtime behavior.

## Verified application controls
- Production configuration validates HTTPS Better Auth origin, exact HTTPS trusted origins, Better Auth secret and 32-byte HMAC key.
- Separate `school_runtime`, `school_auth` and `school_owner` database identities.
- Transaction-bound HMAC identity context with private DB key table and fail-closed validator.
- Disabled self-registration, secure HttpOnly session cookies in production, disabled cookie cache.
- CORS allowlist, Origin checks for state-changing browser requests, no-store and security response headers.
- Public lead intake disabled by default; public runtime config remains demo.
- CI uses isolated PostgreSQL 17 and synthetic data only.

## Launch blockers
1. No approved production hosting/database/network/TLS topology, private DB access, monitoring or operational owner.
2. No production secret manager or independently generated/provisioned production HMAC key; CI key is test-only.
3. Owner-role revocation CLI accepts an operator-supplied actor ID and does not authenticate the human owner; production use is prohibited until actor approval is bound to an authenticated owner session.
4. No approved/tested email provider for password reset; invitations remain provider-neutral and are not delivered.
5. No verified encrypted backups, restore drill, retention or RPO/RTO.
6. No production incident response, alerting, audit review and privacy-safe log retention.
7. Production-like staging acceptance for CSRF, proxy/cookie, rate limits, DB TLS/network and rollback has not been performed.

## Release decision
**Do not deploy or import real records.** Do not enable public lead intake, provision production secrets, send invitations, or use operator CLI revocation in production. Pass20 CI success does not constitute production readiness.

The complete evidence and Pass22 sequence are in BZ:
`audit/pass-21-production-readiness-2026-12-15.md`.

No code behavior, production resources, legal/provider decisions or owner approvals are changed by this audit.
