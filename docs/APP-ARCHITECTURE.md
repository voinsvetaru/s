# Архитектура приложения

## Слои текущего MVP

1. Public UI — статические страницы школы и продуктов.
2. Workspace UI — CRUD-интерфейс операционной панели.
3. Seed layer — JSON-копии структурированных данных из BD feature-ветки.
4. Persistence layer — localStorage браузера.
5. Integration point — настройка Backend API Base URL; предусмотрен POST /api/leads.

## Основные коллекции

products, pricingOptions, scheduleGroups, trainers, faq, trainingPrograms, seoPages, contentPlan, analyticsEvents, leads, students, memberships, attendance, chinaRequests, campApplications, merchandise, individualRequests, mediaAssets, settings, bookings.

## Границы текущей реализации

- Это статический frontend без подтверждённого backend runtime и общей БД.
- localStorage принадлежит конкретному браузеру и профилю; синхронизации между пользователями/устройствами нет.
- Демонстрационный переключатель ролей не является Authentication/Authorization.
- POST /api/leads — интеграционная точка; наличие URL в настройках не доказывает, что endpoint существует и безопасен.
- JSON import/export не является серверным backup и не обеспечивает audit trail.
- Не сохранять реальные личные данные учеников/детей в этом MVP.

## Целевая архитектура

- Domain/data layer отделить от UI через единый repository/data adapter.
- Для demo оставить LocalStorageAdapter; для production добавить API adapter с явным переключением среды и серверной валидацией.
- Backend должен отвечать за Auth, сессии, роли и доступ к каждой записи/операции.
- Минимальные роли: owner, admin, trainer, parent, student. Trainer — только связанные группы; parent — только связанные ученики; student — собственные записи; owner/admin — операции в рамках полномочий.
- Разделить справочные данные BD и персональные/операционные записи runtime database. Не хранить runtime CRM в GitHub JSON.
- Добавить миграции, backup/restore, журнал административных действий, rate limits и мониторинг.
- Вынести внешние системы (CRM, платежи, e-mail, мессенджеры, storage) в независимые конфигурируемые адаптеры.

## Инфраструктура

Supabase project WARCHESS2 относится к отдельному продукту и использоваться не должен. Отдельный backend для школы не подтверждён; выбор должен учитывать цену, регион, актуальные требования и согласование владельца. Секреты только в secrets manager выбранной платформы.

## Проверка

Команда локальной проверки: npm run check. GitHub Actions использует Node.js 22. Полноценные integration/E2E/security тесты должны быть добавлены вместе с backend и завершены в финальном Pass 5.
