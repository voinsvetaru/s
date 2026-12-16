> **PASS43 CURRENT CONTENT STATUS — 16.12.2026.** Site PR #24 is merged. P1 prices (4,500 RUB/month for each of three directions), membership composition, two venues and general timetable are owner-confirmed and included in merged main. Exact group ages/levels, lesson duration/end time and monthly visit count remain unspecified. P2 pricing/terms still need receiving-school confirmation; P3 2027 is planning only; P4/P5 development only. Runtime remains DEMO; public intake disabled; API base empty; noindex,nofollow. No production backend, CRM or real-data intake is active. This block supersedes historical Pass40/Pass34 statements below that the P1 prices, timetable or Site PR #24 were unapproved/open.

---

> **OWNER DECISIONS — Pass42 / 16.12.2026.** Владелец подтвердил принадлежность двух телефонных номеров и e-mail главному тренеру/владельцу школы; подтвердил текущие P1 цены, состав, расписание и площадки. P1 seed обновлён: три текущих направления по 4 500 ₽/месяц; две площадки и общее расписание отмечены confirmed. Не добавлялись неизвестные продолжительность занятия, возраст/уровень каждой группы или время окончания.
>
> **Site PR #24 scope расширен:** кроме README и content-status, обновлены P1 data/products.json, data/pricing-options.json, data/schedule-groups.json и assets/js/app.js. Все изменения остаются в PR branch до merge. P2 price table остаётся архивной до письменного подтверждения принимающей школы; P3 2027 — approved for planning only; P4/P5 — approved for development only. No public order/payment/intake was enabled.
>
> Deployed main remains 147e10c7dbc4a60d7655ab387d612dda736f1dbe until PR #24 is merged and Pages deploy succeeds. Runtime remains demo, API base empty, public intake disabled, noindex,nofollow. No production provisioning or SEO indexing approval is implied.
>
> ---


> **АКТУАЛЬНЫЙ RELEASE / CONTENT OVERLAY — Pass40 / 16.12.2026.**
> Публичный сайт: https://voinsvetaru.github.io/s/ ; deployed `main` HEAD `147e10c7dbc4a60d7655ab387d612dda736f1dbe`. GitHub Pages deploy #49698423624 и post-merge check #49698423652 ранее завершились SUCCESS. Runtime остаётся `demo`, `apiBaseUrl=""`, `publicLeadIntakeEnabled=false`; `index.html` задаёт `noindex,nofollow`. Это статический публичный demo, не production CRM.
>
> **Что фактически делает опубликованный код (проверено в `main`):**
> - P1: суммы отображаются только если `owner_confirmation_required === false`. Все три исторические P1 записи в seed сейчас требуют подтверждения; UI выводит «Стоимость уточняется». Пробное занятие обозначено как бесплатное на основании отдельного подтверждения владельца.
> - P1 schedule: адрес/дни/время отображаются только при `status === "confirmed"` и `owner_confirmation_required === false`. Обе записи seed имеют `needs_confirmation`; публичный UI показывает нейтральную карточку «Площадка и время уточняются».
> - FAQ: выводятся только записи с `public_status === "published"`; сейчас опубликована только запись о бесплатной пробной тренировке. Цены, расписание и остальные ответы остаются draft.
> - P2: таблица явно названа архивным прайсом прежней версии сайта, суммы — только CNY; страница предупреждает, что это не подтверждённая цена принимающей стороны, требует письменного подтверждения условий и не обещает визу.
> - P3: страница явно говорит о планировании сезона 2027, архивных ценах 2026 и закрытом наборе.
> - P4: концептуальные макеты не выводятся; публичный каталог пуст, заказ/оплата не предлагаются.
> - P5: формат не подтверждён, тариф/слоты/география не заявляются; форма отключена.
> - Все публичные формы disabled, пока runtime не включает intake и не задана версия согласия; рядом показано предупреждение не вводить реальные персональные данные.
>
> **Найденные редакционные замечания (не меняют коммерческие условия):**
> 1. Контакты: header/footer и страница контактов показывают два телефона и e-mail из default settings. Страница сама указывает, что номера различаются в исходной базе. Основной номер, назначение второго номера, e-mail и каналы требуют решения владельца; этот pass не выбирает и не перепечатывает контакты.
> 2. P2: на главной/в hero остаётся формулировка «программы от 5 дней до 10 месяцев» без столь же явного архивного маркера, как у таблицы цен. Рекомендуемая формулировка: «В прежней версии сайта были описаны сроки от 5 дней до 10 месяцев; актуальные программы, даты и условия подтверждаются принимающей стороной для конкретного заезда».
> 3. P3: тизер на главной называет раздел просто «Летняя программа» и «Летняя „Зарница“». Рекомендуемая формулировка: «Планирование сезона „Зарница“ 2027»; это согласует тизер с закрытым набором на странице продукта.
> 4. Биография мастера: хронология и количественные утверждения атрибутируются базе/источнику в тексте, но заголовок «Биографические факты» может звучать как независимая верификация. Рекомендуемое название: «Хронология по материалам прежнего сайта».
> 5. `docs/PRODUCT-CONTENT-STATUS.md` ранее ошибочно утверждал, что deployed main всё ещё показывает суммы P1 и детали расписания; код `main` уже содержит соответствующие проверки. Этот overlay исправляет документационный статус, не меняя runtime.
>
> **Owner decisions still open:** подтвердить публичные контакты; решить, принимать ли предложенные редакционные формулировки; подтвердить цены/расписание P1; получить актуальные условия P2; отдельно утвердить сезон P3 и любые SKU/условия P4/P5. Никакие цены, даты, контакты или условия услуг в этом pass не утверждались.
>
> **Scope:** документационная/контентная проверка; код сайта, runtime, публичные данные и BD не изменялись. PR остаётся Draft до решения владельца.
>
> ---
>
# Product content status — Pass 7

Date: 2026-12-12  
Website branch: `pass-5-multifunctional-site-2026-12-11`  
Status: content and presentation pass; not an approval to publish, accept orders or collect personal data.

## Editorial rules

- Source priority: owner confirmation, primary verifiable source, archived website snapshot, structured record with source reference, historical data, proposal/hypothesis.
- Historical prices and archived website descriptions are never represented as current offers.
- No unsupported dates, availability, exchange-rate guarantees, travel/visa promises, safety/medical claims or product stock.
- Public lead intake remains disabled. All forms stay disabled until legal, hosting and CRM prerequisites are approved.
- No production deployment or merge is performed in this pass.

## P2 — Training in China

Public page now clarifies:
- The nine duration/price entries are an archived price snapshot from the previous website, in CNY only.
- CNY values are not a fixed RUB price or payment exchange rate.
- The previous website described training, three meals, sleeping place and Wi-Fi; uniform was mentioned for programmes longer than two weeks. It also described a certificate/diploma, invitation for a study visa and accommodation amenities.
- These are statements from the prior site, not verified inclusions for a particular 2027 arrival.
- Receiving school must confirm dates, schedule, room, meals, transfer, documents, contract, payment/refund terms and availability in writing.
- A school invitation is not a visa guarantee; entry purpose must be checked separately.

Owner / receiving-school blockers:
- 2027 dates and prices; actual schedule and training hours by duration.
- Accommodation/room occupancy, meals, uniform and Wi-Fi.
- Transfer, insurance, medical support, extra costs and refund conditions.
- Contracting party, payment recipient and visa-purpose documentation.
- Age and skill restrictions; accompanying-parent arrangements.

## P3 — «Зарница» / 2027

Public page now:
- Describes the 2027 season as planning, not an open booking.
- Keeps only 2026 prices as clearly historical.
- Does not expose internal 2027 price hypotheses.
- Marks prior age range (9–14), venue and activities as needing confirmation.
- Explicitly states that enrolment is not open and booking is unavailable until operator, registry, venue, medical support, staffing, fire safety, contracts and parent documents are checked.
- Does not invite collection of child health information.

Owner blockers:
- Legal operator and contracting entity; registry status for 2027.
- Venue contract, capacity, sanitary/fire safety, transport and safeguarding.
- Medical organisation/licence or contract; staff count and qualifications.
- Actual dates, programme, room types, meal plan, price and refund policy.
- Parent contract, permissions, emergency and incident procedures.

## P4 — Merchandise

- Concept shirt/bag demo records are not displayed as products.
- Public catalogue is empty until a real item has an approved active/preorder status.
- No product is purchasable; no order/payment flow is offered.
- Legacy Craftum cart/demo artefacts are explicitly excluded.

Owner blockers:
- Approved SKU/model, photos, materials, sizes, care, price, stock.
- Production supplier, quality control, fulfilment/pickup/shipping, payment and returns.

## P5 — Individual lessons / trainer visit

- Page states that this is an unconfirmed format, not an active offer.
- No tariff, free slots, trainer availability or service geography is asserted.
- Booking/intake remains disabled.

Owner blockers:
- Which trainers offer individual lessons and in what disciplines.
- Session duration, frequency, location, trainer travel geography and costs.
- Price, venue rental, cancellation/payment terms and participant limits.

## QA added

Browser QA assertions cover:
- P2 historical price labeling, legacy inclusions caveat and no implied RUB payment conversion.
- P3 2027 planning status, closed enrolment and absence of unapproved 2027 price hypotheses.
- P4 no concept/demo SKUs or legacy Craftum cart goods shown publicly.
- P5 unconfirmed conditions and disabled intake.

## Safety and release status

- Runtime remains demo.
- Public lead intake remains disabled; no lead or child personal data was entered or stored.
- No CRM, account, paid resource, production host, domain/DNS or deployment was created.
- PR #1 remains OPEN / Draft / unmerged.
