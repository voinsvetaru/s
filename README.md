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

Backend setup/tests: см. `backend/README.md`. CI запускает backend unit tests, ephemeral PostgreSQL RLS integration tests, Better Auth schema migration и static seed checks. Browser QA выполняется отдельным Playwright/axe-core workflow в Chromium: 12 публичных hash-маршрутов на desktop и mobile, mobile navigation, native contact-form validation, 404 и 7 axe audits (desktop/mobile home, classes, contacts + contact form). Для локального запуска browser QA установите pinned test dependencies и Chromium:

```powershell
npm install --no-save --package-lock=false playwright@1.57.0 axe-core@4.11.0
npx playwright install chromium
npm run test:browser
```

Browser QA использует локальный статический сервер и demo mode: реальные заявки не отправляются, production Pages/API и server-backed login/role journeys не проверяются. Это не pentest, Lighthouse performance/SEO scoring, backup/restore drill или полная проверка всех экранов/состояний доступности.

## Публикация

Workflow `.github/workflows/pages.yml` настроен на push в `main` или ручной запуск. PR #1 не слит, Pages deployment не подтверждён, production не развёрнут. Merge/deploy требуют явного разрешения владельца.

## Источники и архитектура

- BZ — приватная база знаний, бренд и факты старого сайта.
- BD — приватные структурированные данные, JSON Schema, TypeScript-модели и валидатор.
- s/data — публичный seed snapshot без личных и операционных записей.
- Backend runtime data — отдельная PostgreSQL база; никакие живые записи не попадают в GitHub.
- LEGAL-INFO остаётся отдельным исследованием; технические документы не заявляют юридическое соответствие и не внедряют автоматические legal gates.

## Current feature checkpoint — 11.12.2026

Exact feature HEAD: `56254498e7d201b2e9bea8b723b174f36d50706b`; branch `pass-5-multifunctional-site-2026-12-11`; PR #1 OPEN / Draft / NOT merged. `main` unchanged. Runtime config remains `demo`; Pages/production are not deployed or modified.

### Implemented
- Public website and local demo workspace.
- Fastify 5 + Better Auth + PostgreSQL 17 backend; self-signup disabled; operator-only account creation.
- Separate non-superuser database roles, FORCE RLS and narrow column grants.
- Owner/admin typed CRUD for families, pupils, groups, family-pupil links, group memberships and sessions.
- Owner/admin linking of pre-provisioned parent/trainer/student accounts with independent PostgreSQL role checks.
- RLS-scoped parent/student/trainer data surfaces; trainer attendance updates constrained to assigned groups and active memberships.
- Audited soft revocation for guardian, family-pupil, trainer-assignment and student-identity relationships; migration 011 also removes relationship-based access whenever the corresponding active school role is revoked.
- Server/demo data adapters; committed runtime remains demo.
- Production configuration fail-closed checks and exact-origin guard for state-changing requests.

### Pass5 QA — current security/regression slice
- Canonical production HTTPS origin validation; reject path/query/fragment/trailing slash, wildcard and loopback origins; Better Auth URL must be origin-only.
- Untrusted Origin on POST/PATCH/PUT/DELETE is rejected before authentication/database access; no-Origin server/operator requests remain supported.
- HTTP integration tests verify family/pupil/group/session/roster isolation for separate guardians, student identity and two trainers.
- Cross-group attendance attempts are denied; revoking guardian/trainer/student relationship links or the corresponding school role immediately removes dependent API access.
- Trainer attendance controls are disabled for paused/completed memberships; the API and RLS also reject writes for non-active memberships.
- Non-admin parent/trainer/student roles are denied on owner/admin create/update/revoke routes.
- Audit insert failure triggers transaction rollback and does not commit the associated school mutation.
- DTO normalization rejects whitespace-only names and relationship labels after trimming.

### CI — exact SHA, all SUCCESS
- Static push: [48845074407](https://github.com/voinsvetaru/s/actions/runs/48845074407)
- Backend/RLS push: [48845073728](https://github.com/voinsvetaru/s/actions/runs/48845073728)
- Static PR: [48845080847](https://github.com/voinsvetaru/s/actions/runs/48845080847)
- Backend/RLS PR: [48845080793](https://github.com/voinsvetaru/s/actions/runs/48845080793)

All four workflows completed SUCCESS on the same exact SHA. Backend CI passed PostgreSQL 17 bootstrap, migrations 001–011, Better Auth schema, syntax/unit tests, PostgreSQL RLS and HTTP API integration tests, and root static/seed checks. Synthetic data only. CI is not production certification, a full penetration test or full browser E2E.

### Not done
No invitation/email delivery, password recovery or MFA; booking calendar/capacity; membership/payment ledger; P2–P5 workflows; CMS/media/FAQ/SEO/analytics APIs; shared rate limiting; production reverse proxy/TLS/secrets; backup/restore; complete browser E2E, mobile/accessibility/performance QA.

No real pupil/family/client/lead/payment data, cloud resource, paid service, production credential or deployment. No merge, DNS/Pages change or use of WARCHESS2/unrelated VPS. See `backend/README.md` for local API/operator setup.


## Публичные заявки и согласие — статус прохода 6

Публичная форма сейчас намеренно выключена. В committed runtime config стоят publicLeadIntakeEnabled=false и пустая publicLeadConsentVersion; поля, чекбокс и кнопка недоступны. Страницы hash routes privacy/consent являются предупреждающими заглушками, а не опубликованными юридическими документами.

Backend public lead endpoint также закрыт по умолчанию: PUBLIC_LEAD_INTAKE_ENABLED=false и PUBLIC_LEAD_CONSENT_VERSION пустая. При включении API требует consent_accepted=true и точную утверждённую версию согласия; сервер фиксирует consent_at, consent_source, UTM и landing_path. Migration 013 сохраняет старые записи без фиктивного consent и блокирует новые public INSERT без consent evidence.

**Не включать приём заявок**, пока владелец не подтвердит оператора/реквизиты, юрист не проверит политику и отдельное согласие, не будет выбрана российская инфраструктура первичного хранения и CRM, не оформлено поручение обработки и не проверено уведомление Роскомнадзора. CRM-кандидат и документы описаны в приватном репозитории BZ; они не являются решением владельца или юридическим заключением.
