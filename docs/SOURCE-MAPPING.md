# Карта источников проекта

## Источники и ветки

- BZ: приватный источник контекста, базы старого сайта, бренда, коммуникаций, исследований и LEGAL-INFO. Feature branch pass-2-research-2026-12-10, PR #1 Draft.
- Канонический crawl старого сайта: BZ/yan_chen_shaolin_site_knowledge_base.md, crawl 10.12.2026. Dataset source refs закреплены на commit bd5df46b99f2c1fb14050ee0dff7e793f8b2053d, чтобы ссылка не зависела от текущего состояния main.
- BD: приватная модель, schemas, TypeScript contracts и validator. Feature branch pass-3-data-models-2026-12-10, PR #1 Draft.
- s: public frontend, feature branch pass-5-multifunctional-site-2026-12-11, PR #1 Draft.
- Девять общих dataset-файлов в BD и s/data сравнивались после source-ref updates и совпали: products, pricing-options, schedule-groups, trainers, faq, training-programs, seo-pages, content-plan, analytics-event-catalog.
- Runtime bookings JSON и media-gallery manifest в s — отдельные структуры; их нельзя выдавать за синхронизируемые BD runtime записи.
- Автоматической синхронизации BD → s пока нет.

## Приоритет источников

OWNER-CONFIRMED и решения владельца; первичный проверяемый источник; BZ snapshot старого сайта; BD structured record с source_ref; исторические данные; предложения/гипотезы. При конфликте не угадывать — создать TODO-OWNER.

## Публичные ограничения

s — public GitHub repository. Не размещать персональные данные, реальные лиды/записи учеников, документы, пароли, токены, API secrets, private links или внутренние финансовые сведения.

## Факты с обязательным уточнением

- Цены P1/P2 воспроизводят старый сайт, не означают актуальную стоимость на 2027.
- «Зарница 2026» и цены/даты — HISTORICAL.
- Расписание Solnechnogorsk/Goluboe, адреса, телефоны и trainer profiles требуют подтверждения.
- «POWER Full 14» — Craftum artifact, не товар школы.
- P4/P5 параметры ещё не подтверждены.
- Сведения о мастере и цифры старой страницы — attributed source content, не independent verification.

## Статусы

OWNER-CONFIRMED, SOURCE-FACT, HISTORICAL, PROPOSAL, TODO-OWNER, IMPLEMENTED, CI-PASS, DEPLOYED и UNVERIFIED имеют разные значения. Workflow/public statuses — управляемые редакторские значения; не добавлять скрытые legal gates.


## Seed sync snapshot

- Shared BD datasets: 10.
- Source repository: voinsvetaru/BD.
- Source branch: pass-3-data-models-2026-12-10.
- Source commit: ed00cc51c2c49955dc8781f7f4facd74bcf9ba97.
- Snapshot manifest: data/seed-manifest.json.
- Verification: node scripts/sync-seed.mjs --check.
- Public s CI has no private BD token; it cannot auto-fetch newer BD commits. Advance snapshot via docs/BD-TO-S-SEED-SYNC.md.


## Pass 2 seed snapshot

- Ten shared datasets are synchronized from BD commit ed00cc51c2c49955dc8781f7f4facd74bcf9ba97.
- See data/seed-manifest.json for Git blob hashes and source metadata.
- See docs/BD-TO-S-SEED-SYNC.md for the explicit sync and drift-check procedure.
- Public CI validates the approved manifest only; it has no private BD credential and cannot automatically fetch a newer private branch head.
- SEO hash_route maps the current SPA router; it does not assert clean-path crawlability.
