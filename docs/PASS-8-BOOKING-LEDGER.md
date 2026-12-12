# Pass 8 — бронирование занятий, вместимость и журнал абонементов

**Дата:** 12.12.2026  
**Ветка:** `pass-8-booking-ledger-2026-12-12`  
**PR:** [#2 — Draft](https://github.com/voinsvetaru/s/pull/2)  
**Основа:** Pass 7 exact HEAD `945186574ffb234c572fca0c8ec0296dd2700aae`.

## 8.2 — миграция БД 014

Файл: `backend/db/migrations/014-session-bookings-and-membership-ledger.sql`.

- `group_sessions.capacity` nullable; NULL означает отсутствие установленного лимита, положительное число — максимум мест.
- `school.session_bookings` — отдельная сущность записи ученика на занятие. Старую `school.bookings` (заявка потенциального клиента) не переиспользуем.
- Уникальный idempotency key и частичный unique index не позволяют создать две активные записи одного ученика на одно занятие. Отменённые записи сохраняются как история.
- RLS ограничивает просмотр по ролям и отношениям: owner/admin, назначенный тренер, связанный родитель/ученик.
- Отдельная политика разрешает собственную заявку родителя/ученика и её отмену; подтверждение — только owner/admin.
- `school.membership_ledger_entries` хранит начисления/платежи/кредиты/возвраты/корректировки/сторно в целых minor units и явной ISO 4217 валюте.
- DB trigger запрещает UPDATE/DELETE ledger; runtime не получает таких grants. Сторно — новая строка со ссылкой на оригинал.
- Никакие значения вместимости или валюты по умолчанию не придуманы.

## 8.3 — API

Файл: `backend/src/booking-ledger-routes.mjs`, подключён из `school-access-routes.mjs`.

- `GET/POST /api/v1/me/session-bookings`
- `POST /api/v1/me/session-bookings/:bookingId/cancel`
- `GET /api/v1/admin/sessions/:sessionId/bookings`
- `POST /api/v1/admin/session-bookings/:bookingId/confirm`
- `PATCH /api/v1/admin/group-sessions/:sessionId/capacity`
- `GET /api/v1/me/membership-ledger`
- `POST /api/v1/admin/membership-ledger-entries`
- `POST /api/v1/admin/membership-ledger-entries/:entryId/reverse`

Capacity confirmation locks the `group_sessions` row with `FOR UPDATE` before counting confirmed/attended/no-show bookings. Capacity edits take the same lock and cannot reduce the limit below already confirmed seats. Mutation and audit event share one DB transaction.

## 8.4 — финансовый ledger

Ledger is internal bookkeeping only. A row with type `payment` does NOT prove a card/bank payment was processed. No provider, webhooks, card data or payment credentials are configured. Currency is explicitly supplied per entry; amounts use positive integer minor units. Corrections append a reversal; source rows never change.

## 8.5 — RLS, IDOR/BOLA and concurrency

Automated unit/API coverage is in `backend/test/booking-ledger-routes.test.mjs`. PostgreSQL integration coverage is in `backend/test/postgres-booking-ledger.test.mjs` and runs only with `RUN_POSTGRES_INTEGRATION=true` against the ephemeral CI PostgreSQL 17 database. It creates synthetic fixtures, races two confirmations for one seat, verifies one winner/one `SESSION_FULL`, denies ledger UPDATE/DELETE and checks unrelated student ledger isolation.

Do not claim the concurrency/DB suite passed until exact-head Actions run is green.

## 8.6 — workspace UI

- Parent/student server workspace: request a place for a linked pupil, view their booking status and cancel only their own request.
- Owner/admin server workspace: inspect booking requests, confirm them, set session capacity and append/reverse ledger rows.
- Financial UI explicitly labels entries as accounting records; no online payment or payment provider is represented.

The committed public runtime remains demo mode; the server workspace is not activated in production.

## 8.7 — Auth lifecycle

- Added a provider-neutral email-delivery boundary and wired Better Auth password-reset callback to it.
- Adapter deliberately has no provider/transport configured and fails closed with `EMAIL_DELIVERY_NOT_CONFIGURED`; no reset link/token is logged or sent.
- No invitation delivery, email verification or MFA is enabled. MFA method and recovery procedure remain undecided.
- Operator CLI provisioning remains the only account creation path. Never expose signup, owner bootstrap or role assignment publicly.
- Enable delivery only after owner selects a provider, sender/domain, data-processing terms, secrets handling, rate limits, abuse controls and end-to-end reset/invitation tests.

## 8.8 — final QA and handoff

Required before Pass 8 can be called complete:
1. Exact-head static, backend, PostgreSQL 17 and browser/mobile/accessibility CI all SUCCESS.
2. Review SQL policies and grants, transaction lock ordering, RLS and append-only trigger.
3. Confirm no production settings, deployment, public intake, real data or provider connections changed.
4. Update BZ/BD architecture and runtime contracts; update PR summary and MASTER-CONTEXT only with verified evidence.
5. Keep PR Draft and do not merge/deploy without owner approval.

## Safety and non-goals

No real payment processing, currency assumption, production DB/API, email/SMS delivery, MFA, real student/family data, secret, cloud resource, DNS or deployment. CI fixtures are synthetic and disposable. CI success is not a security certification.


## Exact-head QA result — 12.12.2026

**Verified feature HEAD:** `143de6c5aedae43f6caa5332305ff2b020578d3d`  
**PR #2:** OPEN / Draft / unmerged.

All five required GitHub Actions runs are SUCCESS on this exact SHA:
- Backend push: [48928375891](https://github.com/voinsvetaru/s/actions/runs/48928375891)
- Backend PR: [48928381531](https://github.com/voinsvetaru/s/actions/runs/48928381531)
- Static push: [48928375890](https://github.com/voinsvetaru/s/actions/runs/48928375890)
- Static PR: [48928381552](https://github.com/voinsvetaru/s/actions/runs/48928381552)
- Browser/mobile/accessibility PR: [48928381577](https://github.com/voinsvetaru/s/actions/runs/48928381577)

Backend log on both push and PR: **84 tests passed, 0 failed, 0 skipped**. PostgreSQL 17 migrations 001–014 applied successfully. The PostgreSQL integration includes a race between two confirmation requests for one seat (one confirmed, one SESSION_FULL), membership revalidation, RLS visibility checks, trainer financial-data denial, and ledger UPDATE/DELETE denial.

### Final stage status

- 8.2 Migration 014 — IMPLEMENTED / PostgreSQL 17 apply PASS.
- 8.3 Booking/capacity API — IMPLEMENTED / unit + integration PASS.
- 8.4 Append-only ledger — IMPLEMENTED / RLS + immutability PASS.
- 8.5 RLS, IDOR/BOLA and concurrency — CI PASS on exact SHA.
- 8.6 Server workspace UI — IMPLEMENTED / browser, mobile and accessibility QA PASS.
- 8.7 Auth lifecycle — PARTIAL / password-reset callback fails closed until email provider is selected; invitation delivery, email verification and MFA remain disabled.
- 8.8 Final QA and docs — CODE/CI/DOCUMENTATION PASS for this slice; PR remains Draft, no merge or deployment.

This does not mean all future back-office modules or production operations are complete. The Pass 8 booking/ledger slice is verified; email delivery/MFA and production release remain owner-gated.
