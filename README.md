# Школа ушу «Воин Света» — сайт и рабочее пространство

Целевой адрес: https://voinsvetaru.github.io/s/  
Репозиторий: https://github.com/voinsvetaru/s

## Статус на 15.12.2026 — Pass28 technical acceptance complete

Кодовая база прошла Pass22–27: синтетический staging, основные серверные CRM/API-сценарии, role-scoped access/RLS, membership/booking/ledger lifecycle, восстановление доступа, notification outbox, операционные runbooks и production deployment templates. Exact-head CI Pass27 успешен:
- Backend/RLS: https://github.com/voinsvetaru/s/actions/runs/49616484850
- Static/Site: https://github.com/voinsvetaru/s/actions/runs/49616469239

Текущая финальная ветка: `pass-28-final-acceptance-2026-12-15`. Все предыдущие этапы остаются в отдельных Draft PR; интеграционный PR Pass28 в `main` создаётся как Draft для проверки полного release candidate. Никакие PR не объединены. `main` и GitHub Pages не изменялись.

**Production не развёрнут.** Committed runtime config остаётся `mode: "demo"`. Не вводить реальные данные детей, семей, учеников или клиентов в demo workspace, GitHub issues, PR, тестовые fixtures или seed-файлы.

## Публичный сайт и контент

Публичные hash-разделы: главная, школа, мастер, занятия, расписание, Китай, «Зарница», мерч, индивидуальные занятия, галерея, FAQ, контакты, privacy и consent. Unknown route должен показывать 404.

Цены и расписание не считаются окончательно утверждёнными. P2–P5 содержат архивные сведения, планы или неподтверждённые предложения; см. `docs/PRODUCT-CONTENT-STATUS.md`. Не представлять исторические цены как текущую оферту. Публичный приём заявок остаётся отключённым до решений владельца по правовой модели, инфраструктуре и CRM.

## Рабочее пространство и backend

Демо-режим — локальный демонстрационный интерфейс. Переключение ролей в demo не является авторизацией. JSON import/export demo-состояния не является серверной резервной копией или audit trail.

Backend: Fastify + Better Auth + PostgreSQL. Реализованы серверная идентификация, owner/admin CRUD для семей/учеников/групп/занятий и связей, role-scoped family/student/trainer views, attendance, booking/capacity, memberships, append-only financial ledger, invitation and password-reset primitives, notification outbox, readiness/liveness and operator utilities. Серверная авторизация и PostgreSQL RLS ограничивают доступ по ролям и связям. Подробности и ограничения — `backend/README.md` и `docs/APP-ARCHITECTURE.md`.

Важные незавершённые operational items:
- реальный инфраструктурный поставщик/регион и production DB не выбраны/не созданы;
- secret manager, production TLS/reverse proxy, backup storage/PITR, monitoring and alerting не настроены;
- email/SMS/messenger delivery worker and provider disabled;
- owner/legal approval of privacy/consent/contracts/retention and data processing model pending;
- real accounts and personal data have not been provisioned/imported;
- prices, schedule and final public copy require owner confirmation.

## Проверки

- `npm run check`: syntax + static smoke + seed snapshot/drift validation.
- Backend: `cd backend; npm ci; npm test` (Node 26; PostgreSQL integration requires disposable local/CI database and test env).
- Browser QA: `npm install --no-save --package-lock=false playwright@1.57.0 axe-core@4.11.0`, `npx playwright install chromium`, then `npm run test:browser`. The browser suite uses synthetic mocked API accounts and static demo site; it does not exercise production infrastructure or real account journeys.
- CI success is evidence for the exact tested commit only, not legal certification, a penetration test, production recovery certification or approval to launch.

## Data and security

- Never commit passwords, tokens, API keys, real leads, child/pupil/family/client personal data or internal financial records.
- Shared JSON seed snapshot contains public/catalog data only; private BD/BZ sources remain private.
- CI uses synthetic data and disposable PostgreSQL.
- Keep provider/legal/budget decisions as TODO-OWNER until explicitly approved.

## Publication and release

GitHub Pages workflow is configured for `main` and manual dispatch, but this project has not been publicly deployed from the current release candidate. Do not merge to `main`, switch runtime to `server`, enable public lead intake, create paid infrastructure, connect external providers or publish on behalf of the school without explicit owner approval.

Pass28 is the final acceptance and release-readiness pass. Its Draft PR is an integration candidate, not a production release.


## Итог Pass28 — 15.12.2026

Exact candidate SHA: `af7cf9768219855b07d7f47998b3591ab1dec9ef`. All exact-head PR workflows passed: [Static/Site #49618113161](https://github.com/voinsvetaru/s/actions/runs/49618113161), [Backend/RLS #49618113244](https://github.com/voinsvetaru/s/actions/runs/49618113244), [Browser/Mobile/Accessibility #49618113247](https://github.com/voinsvetaru/s/actions/runs/49618113247). Pass28 technical acceptance is complete; app PR #22 remains Draft/unmerged. Main and Pages remain unchanged. Production launch is not authorized and still depends on owner/provider/legal decisions listed above.
