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

Feature branch HEAD: 75f2a7180fd71e6a34b9990108e26aaebd61f7e3; PR #1 remains Draft/unmerged; runtime config remains demo. Backend/static CI push and PR workflows all passed on that exact SHA (backend #201/#202, static #292/#293).

The protected workspace includes owner/admin CRM and typed school directory creation/status management, plus parent/student and trainer views. Backend has RLS-scoped family/pupil/group/session/membership/attendance reads, trainer attendance upsert, owner/admin create/update and audited soft-revoke routes. School migrations 001–009, Better Auth session/provisioning integration and PostgreSQL RLS tests pass with synthetic data only.

No cloud/paid resources, real school records, production credentials or deployment. No merge or DNS/Pages change. See backend/README.md for API and operator details.

