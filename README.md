> **PASS46 CURRENT RELEASE CHECKPOINT — 16.12.2026.** Owner approved the canonical public URL `https://voinsvetaru.github.io/s/`, all previously listed release actions, provider work and the 100,000 RUB/month planning ceiling. The public GitHub Pages site remains the canonical informational site; private workspace + Fastify API are planned for a separate Russian-hosted same-origin origin. Site PR #27 merged: GitHub Actions third-party actions are pinned to verified immutable SHAs; exact-head smoke, browser/mobile/accessibility QA and CodeQL passed, and Pages deployment succeeded. Current live runtime remains DEMO; API base URL empty; public lead intake disabled; no real accounts or personal data imported. Pass46 makes only the owner-approved homepage indexable; all other SPA routes remain noindex until their content is individually verified and published. Production VM/DB, DNS changes, payments, CRM and notifications are not yet provisioned or enabled. See docs/PASS46-SEO-INDEXING-STATUS.md, docs/PASS44-PRODUCTION-STATUS.md and the BZ Pass45 pricing report.

---

> **OWNER DECISIONS — Pass42 / 16.12.2026.** Владелец подтвердил принадлежность двух телефонных номеров и e-mail главному тренеру/владельцу школы; подтвердил текущие P1 цены, состав, расписание и площадки. P1 seed обновлён: три текущих направления по 4 500 ₽/месяц; две площадки и общее расписание отмечены confirmed. Не добавлялись неизвестные продолжительность занятия, возраст/уровень каждой группы или время окончания.
>
> **Site PR #24 scope расширен:** кроме README и content-status, обновлены P1 data/products.json, data/pricing-options.json, data/schedule-groups.json и assets/js/app.js. Все изменения остаются в PR branch до merge. P2 price table остаётся архивной до письменного подтверждения принимающей школы; P3 2027 — approved for planning only; P4/P5 — approved for development only. No public order/payment/intake was enabled.
>
> Deployed main remains 147e10c7dbc4a60d7655ab387d612dda736f1dbe until PR #24 is merged and Pages deploy succeeds. Runtime remains demo, API base empty, public intake disabled, noindex,nofollow. No production provisioning or SEO indexing approval is implied.
>
> ---


> **CURRENT RELEASE OVERLAY — Pass35 / 16.12.2026.** The published static demo site is https://voinsvetaru.github.io/s/; repository `main` remains the deployed static release. Pages deployment and post-merge site verification succeeded; see the current deployment history in GitHub Actions.
>
> Website documentation PR #24 is OPEN / DRAFT and changes README.md only. Its exact branch HEAD, ahead count and CI run IDs are dynamic; consult the live PR and exact-HEAD Actions results before any action. The PR description carries the latest verified checkpoint. Earlier Pass34 SHA/run references below are historical only and must not be treated as current.
>
> Runtime remains `demo`; public lead intake is disabled; prices and timetable are not owner-approved; `noindex,nofollow` remains enabled. No production backend, CRM, real accounts, personal-data collection, paid resources or external delivery have been activated. No production readiness or legal approval is implied by CI.
>
> ---
>
# Школа ушу «Воин Света» — сайт и рабочее пространство

Целевой адрес: https://voinsvetaru.github.io/s/  
Репозиторий: https://github.com/voinsvetaru/s

## Релиз 16.12.2026 — публичный статический demo-сайт опубликован (актуализация Pass34)

Кодовая база прошла Pass22–27: синтетический staging, основные серверные CRM/API-сценарии, role-scoped access/RLS, membership/booking/ledger lifecycle, восстановление доступа, notification outbox, операционные runbooks и production deployment templates. Exact-head CI Pass27 успешен:
- Backend/RLS: https://github.com/voinsvetaru/s/actions/runs/49616484850
- Static/Site: https://github.com/voinsvetaru/s/actions/runs/49616469239

Website PR #22 («Pass 28: final integrated acceptance candidate») объединён в `main` 16.12.2026. Этот SHA — исторический checkpoint; он superseded последующим site PR #23. Текущий deployed `main` HEAD: `147e10c7dbc4a60d7655ab387d612dda736f1dbe`. GitHub Pages workflow #49698423624 и post-merge Check school site #49698423652: SUCCESS. Website documentation PR #24 остаётся OPEN/DRAFT, README-only, HEAD `38fa19b89ea4b9fb2ef302342c2367f14ff61af1`, 1 ahead / 0 behind; checks #49704036932 и #49704036987 SUCCESS.

**Production backend не развёрнут.** Публичный статический сайт опубликован, но committed runtime config остаётся `mode: "demo"`, а public lead intake выключен. Не вводить реальные данные детей, семей, учеников или клиентов в demo workspace, GitHub issues, PR, тестовые fixtures или seed-файлы.

**Pass34 release boundary:** committed runtime config `mode: demo`, `apiBaseUrl` empty, `publicLeadIntakeEnabled: false`; `index.html` has `noindex,nofollow`. No production backend, CRM, live forms, paid infrastructure or real personal-data intake is activated. Prices and timetable remain unapproved.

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

GitHub Pages deployment из `main` завершён успешно 16.12.2026. Это публикация статического demo-сайта, не production backend/CRM. Не переключать runtime в `server`, не включать public lead intake, не создавать платную инфраструктуру и не подключать внешних провайдеров без отдельного разрешения владельца.

Pass28 technical acceptance завершён; его интеграционный PR #22 объединён в `main` и опубликован как статический demo-сайт. Это не разрешение на production deployment или сбор реальных заявок.


## Итог Pass28 — 15.12.2026

Exact candidate SHA: `af7cf9768219855b07d7f47998b3591ab1dec9ef`. All exact-head PR workflows passed: [Static/Site #49618113161](https://github.com/voinsvetaru/s/actions/runs/49618113161), [Backend/RLS #49618113244](https://github.com/voinsvetaru/s/actions/runs/49618113244), [Browser/Mobile/Accessibility #49618113247](https://github.com/voinsvetaru/s/actions/runs/49618113247). Pass28 technical acceptance is complete; app PR #22 merged into `main` and Pages deployment verified on 16.12.2026. Production backend, real accounts, CRM and public lead intake remain disabled pending separate owner/provider/legal decisions listed above.
