# Школа ушу «Воин Света» — сайт и рабочее пространство

Целевой адрес: https://voinsvetaru.github.io/s/  
Репозиторий: https://github.com/voinsvetaru/s

## Текущий статус

MVP находится в feature-ветке `pass-5-multifunctional-site-2026-12-11`, Draft PR #1: https://github.com/voinsvetaru/s/pull/1. PR открыт и не слит в `main`. GitHub Pages deployment не подтверждён; публикация и production не изменялись.

## Публичные разделы

Главная, о школе, страница мастера Ши Янчена, занятия, расписание, Китай, «Зарница», мерч, индивидуальные занятия, галерея, FAQ и контакты. Навигация использует hash routes. Неизвестные публичные маршруты показывают внутреннюю 404-страницу.

## Рабочее пространство

Демонстрационный режим содержит разделы: обзор; обращения/CRM; записи и бронирование; ученики и семьи; расписание; абонементы; посещаемость; программы и ступени; продукты и цены P1–P5; Китай; «Зарница»; мерч; индивидуальные занятия; тренеры; контент-план; медиатека; страницы/SEO; FAQ; аналитика; настройки.

В режиме `demo` CRUD, поиск, JSON import/export и локальное сохранение продолжают работать в браузере. Переключение ролей — только демонстрационная функция, не авторизация.

В режиме `server`:
- frontend не читает и не пишет CRM-состояние в `localStorage`;
- публичная форма отправляет whitelist заявки на `POST /api/v1/public/leads`;
- ошибка сервера не приводит к локальному сохранению или ложному сообщению об успехе;
- рабочее пространство использует Better Auth sign-in/sign-out и защищённый `/api/v1/me`;
- список обращений доступен только при серверной capability owner/admin;
- смена стадии проводится через защищённый API и PostgreSQL;
- другие роли не получают доступ к CRM; серверные GET endpoints выдают только строки, разрешённые RLS для семей/учеников/групп/посещаемости;
- trainer/owner/admin могут обновить посещаемость через отдельный endpoint, но RLS проверяет конкретное назначение на группу;
- аккаунты создаются terminal-only operator CLI, не публичной регистрацией; school role и relationship link назначаются отдельно от Better Auth role.

Committed runtime config остаётся `mode: "demo"`. Не переключать production на `server`, пока API, база, Auth, cookie/origin, первичный владелец и резервное восстановление не развёрнуты и не проверены.

## Backend (Pass4, первый вертикальный срез)

Каталог `backend/` содержит Fastify API, Better Auth PostgreSQL config, PostgreSQL Compose, локальные роли, SQL migration, RLS, lead contract, API tests и PowerShell setup instructions.

Реализованы:
- health/readiness;
- public leads, optional booking + audit transaction;
- Auth session identity, roles/capability;
- owner/admin listing + stage update;
- invite-only login UI and logout;
- demo/server data adapter;
- Postgres RLS integration checks and CI workflow.

Это только первый вертикальный срез. Остальные сущности модели BD (ученики, семьи, группы, назначения тренеров, абонементы, посещения, P2–P5 и т.д.) ещё не перенесены в backend. Auth UI без зарегистрированной/приглашённой учётной записи и назначенной серверной роли не даст доступ к CRM.

## Backend: current Pass4 slice

`backend/` now contains Fastify + Better Auth + PostgreSQL foundation, RLS, local operator provisioning and scoped APIs.

- Public lead POST and owner/admin CRM.
- Current-user families, pupils, groups, group members, sessions and attendance endpoints, all filtered by DB RLS.
- Attendance PATCH for assigned trainer/owner/admin; trainer action is audited.
- Terminal-only user provisioning with hidden password input. First owner bootstrap is allowed only when no active owner exists; later grants require an active owner/admin actor and explicit confirmation.
- Separate Better Auth internal role and school role/relationship records. Admin plugin is not mounted by the HTTP runtime.
- CI now includes provisioning unit tests, real Better Auth account + school relationship provisioning on PostgreSQL, same-origin sign-in/sign-out/session-expiry HTTP lifecycle, scoped API tests and trainer audit policy tests in addition to PostgreSQL RLS integration.

Family/pupil/group CRUD management UI, guardian invitations, fully featured parent/student/trainer portals, password reset, MFA, email verification, calendar booking and memberships/payments remain incomplete. This is still not a production CRM.

## Data seeds и приватность

Десять общих JSON seed-наборов BD и s синхронизированы из BD commit `ed00cc51c2c49955dc8781f7f4facd74bcf9ba97`: products, pricing options, schedule groups, trainers, FAQ, programs, SEO pages, content plan, analytics catalog и media-assets. Снимок закреплён в `data/seed-manifest.json`. Синхронизация BD → s воспроизводится через `npm run sync:seed`; `npm run check` проверяет drift.

Public CI проверяет только закреплённый BD snapshot, потому что BD остаётся приватным и токен в публичный репозиторий не добавлялся.

Не хранить здесь секреты, реальные лиды, персональные данные учеников/детей, семей, клиентов или внутренние финансовые сведения. Demo records — синтетические/локальные; JSON export не является серверной резервной копией или audit trail.

## Локальные проверки

Из корня репозитория:

```powershell
npm run check
python -m http.server 8080
```

Backend setup/tests: см. `backend/README.md`. CI запускает backend unit tests, ephemeral PostgreSQL RLS integration test, Better Auth schema migration и static seed checks. Это не полноценные browser E2E, pentest, restore drill, accessibility или Lighthouse.

## Публикация

Workflow `.github/workflows/pages.yml` настроен на push в `main` или ручной запуск. PR #1 не слит, Pages deployment не подтверждён, production не развёрнут. Merge/deploy требуют явного разрешения владельца.

## Источники и архитектура

- BZ — приватная база знаний, бренд и факты старого сайта.
- BD — приватные структурированные данные, JSON Schema, TypeScript-модели и валидатор.
- s/data — публичный seed snapshot без личных и операционных записей.
- Backend runtime data — отдельная PostgreSQL база; никакие живые записи не попадают в GitHub.
- LEGAL-INFO остаётся отдельным исследованием; технические документы не заявляют юридическое соответствие и не внедряют автоматические legal gates.

## Current feature checkpoint — 11.12.2026

Exact feature HEAD: \`f56f7ebd0d2413b60fae3a4fbe11b08c37afa646\`; branch \`pass-5-multifunctional-site-2026-12-11\`; PR #1 OPEN / Draft / NOT merged. \`main\` unchanged. Runtime config remains \`demo\`; Pages/production are not deployed or modified.

### Implemented
- Public website and local demo workspace.
- Fastify 5 + Better Auth + PostgreSQL 17 backend; self-signup disabled; operator-only account creation.
- RLS-scoped parent/student/trainer workspaces and owner/admin CRM.
- Owner/admin typed CRUD for families, pupils, groups, family-pupil links, group memberships and sessions.
- Admin inline editing for member start/end dates and session start/end/location in Moscow timezone.
- Active relation lists and audited soft revoke for guardian/family-pupil/trainer/student links.
- Owner/admin forms to link existing parent accounts to families, trainers to groups and students to pupil profiles. Target role is rechecked by PostgreSQL; account creation remains terminal-only.
- Trainer attendance create/update with active group/member RLS and audit.

### CI — exact SHA, all SUCCESS
- Static push #357: [48813431324](https://github.com/voinsvetaru/s/actions/runs/48813431324)
- Backend/RLS push #260: [48813431328](https://github.com/voinsvetaru/s/actions/runs/48813431328)
- Static PR #358: [48813448004](https://github.com/voinsvetaru/s/actions/runs/48813448004)
- Backend/RLS PR #261: [48813447990](https://github.com/voinsvetaru/s/actions/runs/48813447990)

Backend CI includes migrations 001–010, Better Auth schema, unit/API tests, PostgreSQL RLS/admin/account-link/Auth session integration and seed/static checks. Synthetic data only. CI is not production certification or full browser E2E.

### Not done
No invitation/email delivery, password recovery or MFA; booking calendar/capacity; membership/payment ledger; P2–P5 workflows; CMS/media/FAQ/SEO/analytics APIs; shared rate limiting; production reverse proxy/TLS/secrets; backup/restore; complete browser E2E, mobile/accessibility/performance QA.

No real pupil/family/client/lead/payment data, cloud resource, paid service, production credential or deployment. No merge, DNS/Pages change or use of WARCHESS2/unrelated VPS. See \`backend/README.md\` for local API/operator setup.

