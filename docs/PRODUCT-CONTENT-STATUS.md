> **ОБНОВЛЕНИЕ РЕЛИЗА — 16.12.2026.** Статический демонстрационный сайт опубликован: https://voinsvetaru.github.io/s/ (ветка `main`, коммит `9adc1c7acd69403e7203a00d2515c8e1dc079cb4`). Развёртывание Pages #49692841287 (попытка 2) и послепубликационная проверка сайта #49692841311 завершились успешно. Режим остаётся `demo`; приём заявок и сбор реальных данных выключены. Исходный документ ниже — аудит контента от 12.12.2026; старые утверждения об отсутствии публикации и слияния PR являются историческими.
>
> **Уточнение по ценам P1 и расписанию — 16.12.2026:** опубликованная версия `main` пока показывает старые суммы P1 и записи расписания с предупреждениями, но эти значения не утверждены владельцем. В текущей ветке `fix/unconfirmed-pricing-schedule-visibility-2026-12-16` подготовлено изменение публичного отображения: цены P1 показываются только при `owner_confirmation_required=false`, а адреса и детали расписания — только при статусе `confirmed` и `owner_confirmation_required=false`. После слияния PR и успешного Pages deployment на новом SHA `main` эти правила становятся активными на публичном сайте; факт публикации проверяется по GitHub Actions.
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
