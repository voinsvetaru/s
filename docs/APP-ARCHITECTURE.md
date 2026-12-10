# Архитектура приложения

## Слои
1. Public UI — страницы школы, направления, тарифы, расписание, FAQ, галерея.
2. Workspace UI — CRUD-интерфейс операционной панели.
3. Seed layer — JSON-данные из BD.
4. Persistence layer — localStorage текущего браузера.
5. Integration point — `settings.apiBaseUrl`; POST `/api/leads` и расширяемый REST API.

## Коллекции
products, pricingOptions, scheduleGroups, trainers, faq, trainingPrograms, seoPages, contentPlan, analyticsEvents, leads, students, memberships, attendance, chinaRequests, campApplications, merchandise, individualRequests, mediaAssets, settings.

## Дальнейшее расширение
- Добавить backend API с авторизацией и ролями.
- Реализовать REST endpoints для коллекций.
- Добавить серверную базу, миграции и синхронизацию.
- Подключить календарь, уведомления и экспорт отчётов.
- Подключить платежный adapter, CRM adapter, мессенджеры и аналитику.
- Перевести data adapter с localStorage на API без смены интерфейсов приложения.

## Публикация
GitHub Pages разворачивает статический frontend. Backend runtime развертывается отдельно; URL задаётся в Workspace → Настройки → Backend API Base URL.
