# Школа ушу «Воин Света» — сайт и рабочее пространство

Целевой адрес: https://voinsvetaru.github.io/s/  
Репозиторий: https://github.com/voinsvetaru/s

## Текущий статус

MVP находится в feature-ветке pass-5-multifunctional-site-2026-12-11, Draft PR #1: https://github.com/voinsvetaru/s/pull/1. PR не слит в main. Проверенный application/test commit Pass 1: fdbf830f83123c2709c2b59aeffb01fd5949f796.

На этом SHA успешно завершились обе CI-проверки:
- Push: https://github.com/voinsvetaru/s/actions/runs/48691386697
- Pull request: https://github.com/voinsvetaru/s/actions/runs/48691394186

Последующие изменения документации могут создать новый HEAD; всегда проверяйте live SHA/PR через GitHub Connector. GitHub Pages deployment и настройки Pages не подтверждены. Не объявлять сайт опубликованным до проверки реального deployment и URL.

## Публичные разделы

Главная, о школе, страница мастера Ши Янчена, занятия, расписание, Китай, «Зарница», мерч, индивидуальные занятия, галерея, FAQ, контакты. Навигация работает через hash routes. Неизвестный публичный маршрут отображает внутреннюю страницу 404.

## Рабочее пространство

Модули: обзор; обращения/CRM; записи и бронирование; ученики и семьи; расписание; абонементы; посещаемость; программы и ступени; продукты и цены P1–P5; Китай; «Зарница»; мерч; индивидуальные занятия; тренеры; контент-план; медиатека; страницы/SEO; FAQ; аналитика; настройки.

Реализованы CRUD, поиск, JSON import/export и локальное сохранение. Ролевые представления owner/admin/trainer/parent/student — только demo UI; серверной аутентификации и разграничения доступа нет.

## Архитектура и ограничения

- Статический HTML/CSS/vanilla JS; обязательных runtime npm-пакетов нет.
- Девять общих JSON seed-наборов BD и s проверены на равенство: products, pricing options, schedule groups, trainers, FAQ, programs, SEO pages, content plan, analytics catalog.
- Автоматической синхронизации BD → s пока нет; перенос данных выполняется явно вручную. Зафиксированный source snapshot находится в docs/SOURCE-MAPPING.md.
- Рабочие записи хранятся в localStorage текущего браузера. Общей серверной БД и синхронизации между пользователями/устройствами нет.
- Форма использует UUID lead ID и поля contact_name, source_channel, created_at, updated_at, согласованные с BD lead schema. POST /api/leads — только необязательная интеграционная точка; реальный backend не развёрнут и не проверен.
- При отсутствии backend форма сохраняет демонстрационную заявку локально и предлагает отправку через mailto. При настроенном API сначала отправляет запрос на сервер; успешная заявка не дублируется в localStorage.
- Локальный workspace и role switch нельзя считать защищённой CRM. Не хранить реальные персональные данные учеников/детей, семей и клиентов до появления backend/Auth.
- Импорт JSON проверяет базовую структуру backup, но ещё не выполняет полную версионированную schema-валидацию всех коллекций.
- JSON export — локальная выгрузка, не серверный backup и не audit trail.

Подробности: docs/APP-ARCHITECTURE.md, docs/SOURCE-MAPPING.md, docs/PROJECT-STATUS.md.

## Локальная проверка

npm run check
python -m http.server 8080

Откройте http://localhost:8080. CI использует Node.js 22 и запускает node --check и smoke-test. Это не полноценные browser E2E, security tests, Lighthouse или проверка backend.

## Публикация

Workflow .github/workflows/pages.yml настроен на push в main или ручной запуск. PR не слит, deployment не подтверждён, настройки Pages через текущую GitHub Connector проверку не подтверждены. PR нельзя сливать и production нельзя публиковать без явного разрешения владельца.

## Источники и безопасность

- BZ — приватная база знаний, бренд и факты старого сайта.
- BD — приватные структурированные данные, JSON Schema, TypeScript-модели и валидатор.
- s/data — seed snapshot; все девять общих наборов сверены с BD на audited refs.
- Не хранить в этом публичном репозитории секреты, персональные данные, реальные лиды, записи учеников или внутренние финансовые сведения.
