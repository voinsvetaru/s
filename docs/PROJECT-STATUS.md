# Текущий статус реализации

Снимок аудита: 11.12.2026. Рабочая ветка pass-5-multifunctional-site-2026-12-11, PR #1 OPEN / Draft / не merged. Проверенный application/data commit Pass 2: eab3fa59c4e6019df29d77348ed129b4cfba3444.

## CI

- Push: success — https://github.com/voinsvetaru/s/actions/runs/48691809974
- Pull request: success — https://github.com/voinsvetaru/s/actions/runs/48691819598

Документационные коммиты после этого audited code commit требуют повторной проверки актуального PR head. Live SHA всегда брать из GitHub.

## Исправлено в Pass 1

- Восстановлен ID изображения дуйлянь на главной.
- Устранён повторный DOM ID editor-modal.
- Исправлено precedence загрузки seed/default/localStorage; seed bookings больше не перезаписываются пустым defaults.
- Добавлен видимый экран 404 для неизвестного публичного hash route.
- Исправлен расчёт даты тренерского dashboard с часовым поясом Europe/Moscow.
- Формы редактора приведены ближе к JSON Schema BD: media/product/schedule/trainer/program/FAQ/SEO поля и enum.
- Lead payload согласован с lead schema: UUID, contact_name, source_channel, created_at, updated_at.
- Публичный FAQ показывает только записи с public_status=published.
- На главной явно помечено, что P1 цены воспроизводят старый сайт и требуют актуальной проверки.
- Save failure теперь откатывает часть CRUD/settings/import state вместо ложного подтверждения.
- BD source refs в s/data закреплены на конкретном существующем BZ knowledge-base commit.
- Smoke-test расширен regression assertions.

## Реализовано

Публичные разделы школы и P1–P5, галерея, FAQ, контакты; workspace с CRUD, поиск, локальное хранение, импорт/экспорт JSON и демонстрационные ролевые представления; seed data и GitHub Actions проверки.

## Оставшиеся дефекты и ограничения

- Нет production backend, общей БД, Auth, серверной авторизации, family/trainer access isolation или межустройственной синхронизации.
- Public workspace и role preview являются открытой демонстрацией; нельзя вводить реальные записи/ПД.
- Lead API endpoint не создан/не проверен; нет серверного anti-spam/rate limiting.
- Import backup не выполняет полную schema/version validation.
- Clean URLs, sitemap/canonical/structured data, crawler crawlability и Lighthouse не реализованы/не проверены; privacy/offer остаются draft без SPA routes. Hash-route metadata binding реализован.
- Внешний image CDN и видео embeds не проверены на доступность в браузере.
- Страницы продолжают содержать контакты/расписание/параметры старого сайта, требующие OWNER confirmation.
- Фактический GitHub Pages Settings, deployment run и целевой URL не проверены.
- Нет browser E2E, полного accessibility/security, import/export fault-injection или responsive visual QA.

## Критерий продолжения

Pass 1 и Pass 2 завершены. Следующий этап — Pass 3: backend/Auth/инфраструктура. Не переписывать MVP. Pass 5 нового цикла остаётся обязательным финальным QA, а не smoke-test.


## Pass 2 data status

Десять общих BD → s dataset files синхронизированы на BD commit ed00cc51c2c49955dc8781f7f4facd74bcf9ba97. Source commit и Git blob SHA каждой записи находятся в data/seed-manifest.json. npm run check включает drift verifier. Public CI не подключается к private BD и подтверждает approved snapshot, не latest live BD.


## Pass 2 — completed

Branch application/data HEAD: eab3fa59c4e6019df29d77348ed129b4cfba3444.
- Push CI success: https://github.com/voinsvetaru/s/actions/runs/48694140503
- Pull request CI success: https://github.com/voinsvetaru/s/actions/runs/48694146482
- Ten shared seed files and manifest synced from BD commit ed00cc51c2c49955dc8781f7f4facd74bcf9ba97.
- Added deterministic sync-seed CLI and CI snapshot drift check.
- Added 12 current SPA SEO hash route bindings and master route record; dynamic page metadata uses SEO registry.
- P1 public program cards are limited to approved records; P2 price table labelled as a legacy snapshot.
- Clean URLs, sitemap/canonical, backend, real Auth, browser E2E, Lighthouse and production deployment remain unverified/not implemented.
