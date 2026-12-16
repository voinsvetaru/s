# Архитектура приложения

## Слои текущего MVP

1. Public UI — статические разделы школы и продуктов.
2. Workspace UI — CRUD-интерфейсы демонстрационной операционной панели.
3. Seed layer — JSON-снимки справочных данных BD.
4. Persistence layer — localStorage конкретного браузера.
5. Lead integration point — необязательный POST /api/leads через Backend API Base URL.

## Данные и загрузка

- data/*.json загружаются fetch-запросами относительно корня GitHub Pages.
- loadState() формирует состояние из defaults, затем seed, затем пользовательского localStorage; сохранённые пользователем значения имеют приоритет.
- Десять общих seed-наборов BD/s входят в deterministic sync: products, prices, schedule, trainers, FAQ, programs, SEO, content, analytics and media-assets. Точное происхождение задаёт data/seed-manifest.json.
- assets/media-gallery.json — отдельный manifest внешних изображений; он не является BD media-assets dataset. data/media-assets.json — отдельный metadata seed и сейчас пуст. data/media-assets.json — отдельный metadata seed и сейчас пуст.
- data/bookings.json — пустой начальный журнал для локального демо; это не отдельный runtime backend.

## Операционные коллекции

products, pricingOptions, scheduleGroups, trainers, faq, trainingPrograms, seoPages, contentPlan, analyticsEvents, leads, students, memberships, attendance, chinaRequests, campApplications, merchandise, individualRequests, mediaAssets, settings, bookings.

## Lead API contract

Форма генерирует UUID и передаёт поля lead_id, contact_name, phone, product_id, source_channel, stage, created_at, updated_at, audience и message; непустые booking_date/booking_time передаются как optional поля, добавленные в BD lead schema. Это клиентская интеграционная форма, а не доказательство существования API. Реальный endpoint, серверная валидация, anti-spam/rate limits, хранение, уведомления и ошибки должны быть проверены при разработке backend.

При заданном API Base URL форма сначала делает POST. При успехе заявка не дублируется в localStorage. Если API отсутствует или недоступен — включается local-first demo и mailto fallback. При localStorage quota error состояние откатывается и интерфейс сообщает о проблеме.

## Безопасность и ограничения

- Это статический frontend без подтверждённого backend runtime и общей БД.
- localStorage принадлежит конкретному браузеру и профилю; синхронизации между пользователями/устройствами нет.
- Переключатель ролей не является Authentication/Authorization. Все demo routes доступны клиенту; parent/student preview может выбирать из локального списка учеников.
- Не использовать workspace с реальными данными детей, родителей, клиентов, оплат или документов.
- JSON import проверяет только минимальную форму backup (например, products array), а не полную схему каждой коллекции; malformed backup остаётся риском.
- JSON import/export не является серверным backup и не обеспечивает audit trail.
- Динамические значения в основных HTML-шаблонах кодируются через escapeHtml; полной security review и runtime XSS тестов ещё не было.
- Формы пока не имеют полноценного backend anti-spam, server-side validation, verified consent workflow или production error monitoring.

## Целевая архитектура

- Отделить domain/data layer от UI через repository/data adapters.
- Demo оставить на LocalStorageAdapter; production использовать server API adapter.
- Backend обеспечивает Auth, сессии, роли и авторизацию на каждом объекте/операции.
- Роли: owner, admin, trainer, parent, student. Trainer — назначенные группы; parent — связанные ученики; student — свои данные; owner/admin — ограниченные административные полномочия.
- Разделить BD reference data и private runtime database.
- Добавить migrations, backup/restore, audit logs, rate limits, monitoring, uploads/storage policies, CORS/CSRF controls and negative IDOR/BOLA tests.
- Вынести CRM, платежи, e-mail, мессенджеры, аналитику и storage в конфигурируемые adapters.

## Infra

Supabase project WARCHESS2 относится к отдельному продукту и использоваться не должен. Отдельный backend школы не выбран и не создан. До выбора сравнить актуальные цены, регион, Auth, backup и эксплуатационную нагрузку; платные ресурсы — только после согласования. Секреты хранить только в secrets manager.

## SEO и deployment

- Текущая навигация работает через hash routes (#/...). SEO registry хранит path и optional hash_route; 12 действующих SPA routes связаны с SEO-записями, включая master.
- renderPublic использует SEO registry для document.title, meta description, og:title, og:description и robots.
- Все записи сейчас draft/noindex, поэтому robots остаётся noindex,nofollow до явного редакционного статуса index + published. Это SEO metadata, а не legal gate.
- /privacy/ и /offer/ остаются SEO drafts без hash_route и без реализованных страниц.
- Hash mapping не создаёт clean URLs и отдельные indexable HTML pages. canonical, sitemap, structured data и crawler crawlability не реализованы/не проверены.
- GitHub Pages workflow есть в feature branch, но merge/deployment/Settings/target URL не проверены.

## Проверки

npm run check: node --check assets/js/app.js && node scripts/smoke-test.mjs. CI использует Node.js 22. Это syntax + smoke assertions, не browser E2E, Lighthouse, accessibility audit или security tests.
