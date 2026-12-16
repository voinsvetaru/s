import { createDataAdapter } from "./data-adapter.js";
import { mountServerWorkspace } from "./server-workspace.js";

const runtimeConfig = globalThis.SCHOOL_RUNTIME_CONFIG || {};
const dataAdapter = createDataAdapter(runtimeConfig);
const IMAGE_BASE = "https://274418.selcdn.ru/cv08300-33250f0d-0664-43fc-9dbf-9d89738d114e/uploads/690152/";
const STORAGE_KEY = "voinsvetaru-app-v2";
const DATA_FILES = {
  products: "./data/products.json",
  pricingOptions: "./data/pricing-options.json",
  scheduleGroups: "./data/schedule-groups.json",
  trainers: "./data/trainers.json",
  faq: "./data/faq.json",
  trainingPrograms: "./data/training-programs.json",
  seoPages: "./data/seo-pages.json",
  contentPlan: "./data/content-plan.json",
  analyticsEvents: "./data/analytics-event-catalog.json",
  mediaAssets: "./data/media-assets.json",
  bookings: "./data/bookings.json"
};

const defaults = {
  leads: [], bookings: [], students: [], memberships: [], attendance: [],
  chinaRequests: [], campApplications: [], individualRequests: [],
  mediaAssets: [],
  merchandise: [
    { item_id: "merch-concept-shirt", name: "Футболка «Воин Света» — макет", sku: "VOIN-TEE-CONCEPT", price: 0, currency: "RUB", quantity: 0, status: "concept", notes: "Демонстрационная карточка для заполнения владельцем." },
    { item_id: "merch-concept-bag", name: "Тренировочная сумка — макет", sku: "VOIN-BAG-CONCEPT", price: 0, currency: "RUB", quantity: 0, status: "concept", notes: "Демонстрационная карточка для заполнения владельцем." }
  ],
  settings: {
    schoolName: "Школа ушу «Воин Света»",
    email: "lubov.mir@mail.ru",
    phoneMain: "+79636700640",
    phoneBooking: "+79105353240",
    role: "owner"
  }
};

let seed = {};
let state = {};
let toastTimer = null;

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
const escapeHtml = value => String(value == null ? "" : value).replace(/[&<>"']/g, char => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));
const image = id => IMAGE_BASE + id;
const currency = (value, code = "RUB") => {
  try { return new Intl.NumberFormat("ru-RU", { style: "currency", currency: code, maximumFractionDigits: 0 }).format(Number(value) || 0); }
  catch { return String(value || 0) + " " + code; }
};
const uid = prefix => prefix + "-" + Math.random().toString(36).slice(2, 10);

const uuid = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, char => {
    const value = Math.random() * 16 | 0;
    return (char === "x" ? value : (value & 3 | 8)).toString(16);
  });
};
const currentRoute = () => {
  const raw = (location.hash || "#/home").replace(/^#\/?/, "");
  return decodeURIComponent(raw.split("?")[0] || "home");
};
const routeQuery = () => new URLSearchParams((location.hash || "").split("?")[1] || "");
const labelStatus = value => ({
  current_site: "Цена текущего сайта", proposed: "Предложение", historical: "Историческая цена",
  confirmed: "Подтверждено", needs_confirmation: "Уточнить", source_fact: "Факт источника",
  owner_review: "На согласовании", owner_approved: "Одобрено владельцем", trainer_review: "На проверке тренера",
  draft: "Черновик", published: "Опубликовано", archived: "Архив", active: "Активно",
  inactive: "Неактивно", concept: "Концепция", paid: "Оплачено", new: "Новое",
  contacted: "Связались", trial_booked: "Пробное назначено", consultation_booked: "Консультация назначена",
  offer_sent: "Предложение отправлено", lost: "Не продолжено", paused: "Приостановлено",
  expired: "Истёк", present: "Присутствовал", absent: "Отсутствовал", trial: "Пробное занятие",
  rescheduled: "Перенос", idea: "Идея", review: "Проверка", approved: "Одобрено",
  scheduled: "Запланировано", retired: "Снято", owner_confirmation_required: "Нужно подтверждение",
  proposed_status: "Предложение", noindex: "Не индексировать", index: "Индексировать"
}[value] || value || "—");
const statusPill = value => '<span class="ws-status">' + escapeHtml(labelStatus(value)) + "</span>";
function setMetaTag(attribute, key, value) {
  let node = document.head.querySelector('meta[' + attribute + '="' + key + '"]');
  if (!node) {
    node = document.createElement("meta");
    node.setAttribute(attribute, key);
    document.head.append(node);
  }
  node.setAttribute("content", value);
}
function setCanonicalUrl(url) {
  let node = document.head.querySelector('link[rel="canonical"]');
  if (!url) {
    node?.remove();
    return;
  }
  if (!node) {
    node = document.createElement("link");
    node.setAttribute("rel", "canonical");
    document.head.append(node);
  }
  node.setAttribute("href", url);
}
function setPrivateRouteMetadata() {
  setMetaTag("name", "robots", "noindex,nofollow");
  setCanonicalUrl(null);
}
const safeJson = value => JSON.stringify(value, null, 2);

async function loadSeedData() {
  const pairs = await Promise.all(Object.entries(DATA_FILES).map(async ([key, url]) => {
    try {
      const response = await fetch(url, { cache: "no-cache" });
      if (!response.ok) throw new Error("HTTP " + response.status);
      return [key, await response.json()];
    } catch (error) {
      console.warn("Seed data not loaded:", url, error);
      return [key, []];
    }
  }));
  return Object.fromEntries(pairs);
}

function loadState() {
  const saved = dataAdapter.loadLocalState(STORAGE_KEY);
  return {
    ...structuredClone(defaults),
    products: structuredClone(seed.products || []),
    mediaAssets: structuredClone(seed.mediaAssets || []),
    bookings: structuredClone(seed.bookings || []),
    pricingOptions: structuredClone(seed.pricingOptions || []),
    scheduleGroups: structuredClone(seed.scheduleGroups || []),
    trainers: structuredClone(seed.trainers || []),
    faq: structuredClone(seed.faq || []),
    trainingPrograms: structuredClone(seed.trainingPrograms || []),
    seoPages: structuredClone(seed.seoPages || []),
    contentPlan: structuredClone(seed.contentPlan || []),
    analyticsEvents: structuredClone(seed.analyticsEvents || []),
    ...saved,
    // SEO publication state is repository-controlled; browser-local edits must never enable indexing.
    seoPages: structuredClone(seed.seoPages || []),
    settings: { ...defaults.settings, ...(saved.settings || {}) }
  };
}

function saveState() {
  if (dataAdapter.isServerMode) return false;
  const persisted = dataAdapter.saveLocalState(STORAGE_KEY, state);
  if (!persisted) showToast("Не удалось сохранить данные в браузере. Возможно, заполнено локальное хранилище.");
  return persisted;
}

function showToast(message) {
  let box = $(".ws-toast");
  if (!box) {
    box = document.createElement("div");
    box.className = "ws-toast";
    document.body.append(box);
  }
  box.textContent = message;
  box.classList.add("visible");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => box.classList.remove("visible"), 3200);
}

function publicHeader(active) {
  const links = [
    ["home", "Главная"], ["about", "О школе"], ["master", "Школа мастера"], ["classes", "Занятия"],
    ["schedule", "Расписание"], ["china", "Китай"], ["camp", "Зарница"],
    ["merch", "Мерч"], ["individual", "Индивидуально"], ["gallery", "Галерея"],
    ["faq", "FAQ"], ["contacts", "Контакты"]
  ];
  return '<header class="site-header"><div class="container site-nav">' +
    '<a class="site-brand" href="#/home"><span class="site-seal">武</span><span><b>ВОИН СВЕТА</b><small>традиционная школа ушу</small></span></a>' +
    '<button class="site-menu-toggle" data-action="menu" aria-label="Меню">☰</button>' +
    '<nav class="site-links" id="site-links">' + links.map(item =>
      '<a class="' + (active === item[0] ? "active" : "") + '" href="#/' + item[0] + '">' + item[1] + "</a>"
    ).join("") + "</nav>" +
    '<div class="site-nav-cta"><a class="site-phone" href="tel:' + escapeHtml(state.settings.phoneMain) + '">' + escapeHtml(state.settings.phoneMain) + '</a>' +
    '<a class="site-btn site-btn-primary site-btn-compact" href="#/contacts?product=P1">Бесплатное пробное</a></div></div></header>';
}

function publicFooter() {
  return '<footer class="site-footer"><div class="container footer-columns">' +
    '<div><a class="site-brand footer-brand" href="#/home"><span class="site-seal">武</span><span><b>ВОИН СВЕТА</b><small>традиционная школа ушу</small></span></a>' +
    '<p>Традиционное шаолиньское кунг-фу, ушу и практики движения для детей и взрослых.</p></div>' +
    '<div><h4>Разделы</h4><a href="#/classes">Очные занятия</a><a href="#/master">Школа мастера</a><a href="#/china">Программы в Китае</a><a href="#/camp">«Зарница»</a><a href="#/gallery">Фото и видео</a></div>' +
    '<div><h4>Контакты</h4><a href="tel:' + escapeHtml(state.settings.phoneMain) + '">' + escapeHtml(state.settings.phoneMain) + '</a><a href="tel:' + escapeHtml(state.settings.phoneBooking) + '">' + escapeHtml(state.settings.phoneBooking) + '</a><a href="mailto:' + escapeHtml(state.settings.email) + '">' + escapeHtml(state.settings.email) + '</a></div>' +
    '</div><div class="container footer-bottom"><span>© ' + new Date().getFullYear() + ' «Воин Света»</span><span>Сайт и рабочее пространство школы</span></div></footer>';
}

function pageHero(kicker, title, description, extraClass = "") {
  return '<section class="page-hero ' + extraClass + '"><div class="container"><div class="eyebrow">' +
    escapeHtml(kicker) + '</div><h1>' + title + '</h1><p>' + description + "</p></div></section>";
}

function leadForm(productId = "P1") {
  const runtime = window.SCHOOL_RUNTIME_CONFIG || {};
  const intakeEnabled = runtime.publicLeadIntakeEnabled === true && Boolean(String(runtime.publicLeadConsentVersion || "").trim());
  const disabled = intakeEnabled ? "" : " disabled";
  const status = intakeEnabled
    ? "Перед отправкой ознакомьтесь с отдельным согласием на обработку персональных данных и политикой."
    : "Приём заявок через сайт временно отключён: оператор и документы обработки данных ещё проходят проверку. Не вводите реальные персональные данные.";
  return '<form class="public-lead-form" data-product="' + escapeHtml(productId) + '">' +
    '<div class="site-form-grid">' +
    '<label>Ваше имя<input name="name" autocomplete="name" required placeholder="Как к вам обращаться"' + disabled + '></label>' +
    '<label>Телефон<input name="phone" type="tel" autocomplete="tel" required placeholder="+7 ___ ___-__-__"' + disabled + '></label>' +
    '<label>Направление<select name="product_id"' + disabled + '>' +
    '<option value="P1" ' + (productId === "P1" ? "selected" : "") + '>Очные занятия</option>' +
    '<option value="P2" ' + (productId === "P2" ? "selected" : "") + '>Обучение в Китае</option>' +
    '<option value="P3" ' + (productId === "P3" ? "selected" : "") + '>«Зарница»</option>' +
    '<option value="P4" ' + (productId === "P4" ? "selected" : "") + '>Мерч</option>' +
    '<option value="P5" ' + (productId === "P5" ? "selected" : "") + '>Индивидуальные занятия</option></select></label>' +
    '<label>Для кого<select name="audience"' + disabled + '><option>Для себя</option><option>Для ребёнка</option><option>Для семьи</option></select></label>' +
    '<label>Предпочтительная дата<input name="booking_date" type="date"' + disabled + '></label><label>Предпочтительное время<input name="booking_time" type="time"' + disabled + '></label>' +
    '<label class="full-field">Комментарий<textarea name="message" rows="3" placeholder="Удобное время, площадка или желаемые даты"' + disabled + '></textarea></label>' +
    '<label class="full-field consent-field"><input type="checkbox" name="consent_accepted" value="true" required' + disabled + '> <span>Отдельное согласие на обработку персональных данных — <a href="#/consent">проект документа</a>; <a href="#/privacy">проект политики</a>.</span></label>' +
    '<div class="full-field"><button class="site-btn site-btn-primary site-btn-wide" type="submit"' + disabled + '>Отправка обращений временно отключена</button></div>' +
    '</div><p class="form-hint" role="status">' + escapeHtml(status) + '</p></form>';
}

function currentPrices(productId) {
  return state.pricingOptions.filter(item => item.product_id === productId && item.status === "current_site");
}

function productCard(title, description, price, imageId, productId = "P1") {
  return '<article class="site-card"><img src="' + image(imageId) + '" alt="' + escapeHtml(title) + '" loading="lazy"><div class="site-card-body">' +
    '<span class="eyebrow">НАПРАВЛЕНИЕ</span><h3>' + escapeHtml(title) + '</h3><p>' + escapeHtml(description) + '</p>' +
    '<div class="site-card-foot"><strong>' + price + '</strong><a class="site-btn site-btn-primary site-btn-compact" href="#/contacts?product=' + productId + '">Записаться</a></div></div></article>';
}

function renderVideoCards(limit = 7) {
  const videos = [
    ["Школа мастера Ши Янчена", "adc8174fbc5d00a27058382121992b83"],
    ["Шаолиньская практика", "07bd430be2154cb21b98b1c2c4d99b70"],
    ["Тренировки в школе", "a37065c122605a3c4e4e82e5c980b867"],
    ["Тайна Зачарованного Леса", "47846951c6580253070b6e5449fd1679"],
    ["Тайна пропавшей бабочки", "f863959e7faec3e38a18b83624339ab9"],
    ["Дружки", "9d14afccdd781da3fce03be592edd473"],
    ["«Немцы» — Ералаш", "fb7e2c8a885331338d2eda835035e4af"],
    ["«Спасти Мир» 4", "5accda5687b8beea2d65ea5f82c6b85b"],
    ["«Спасти Мир» 3", "f4a40b715fe72baa831b4f6570fe7981"],
    ["Последняя модель", "604fb22aeb29a57d9debc34f1218e26d"]
  ];
  return videos.slice(0, limit).map(item =>
    '<article class="video-card"><iframe loading="lazy" title="' + escapeHtml(item[0]) +
    '" src="https://rutube.ru/play/embed/' + item[1] + '?&autoplay=0&mute=0&loop=1&controls=1&playlist=' + item[1] +
    '" allow="clipboard-write; autoplay" allowfullscreen></iframe><h3>' + escapeHtml(item[0]) + "</h3></article>"
  ).join("");
}

function renderHome() {
  const p = currentPrices("P1");
  const priceByName = id => {
    const item = p.find(value => value.price_id === id);
    return item && item.owner_confirmation_required === false ? currency(item.amount, item.currency) + " / месяц" : "Стоимость уточняется";
  };
  return '<section class="hero"><div class="container hero-grid"><div><div class="eyebrow">ТРАДИЦИОННАЯ ШКОЛА ШАОЛИНЬСКОГО КУНГ-ФУ</div>' +
    '<h1>Традиция<br><em>в движении.</em></h1><p class="hero-lead">Школа ушу «Воин Света». Техника с оружием и без оружия, дуйлянь, элементы акробатики и цигун. Занятия для детей и взрослых, новичков и продолжающих.</p>' +
    '<div class="hero-buttons"><a class="site-btn site-btn-gold" href="#/contacts?product=P1">Бесплатная пробная тренировка ↗</a><a class="site-btn site-btn-outline" href="#/classes">Изучить направления</a></div>' +
    '<div class="hero-facts"><span>6 ступеней обучения</span><span>Солнечногорск</span><span>Летняя «Зарница»</span></div></div>' +
    '<div class="hero-visual"><img src="' + image("05428da3-ab98-4528-98f8-6f9e730280b0.jpg") + '" alt="Практика ушу" fetchpriority="high"><div class="hero-sticker"><b>Воин Света</b><small>Осваивай технику шаг за шагом</small></div></div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ПРАКТИКА И НАПРАВЛЕНИЯ</span><h2>Найди свой путь<br>в ушу</h2></div><p>Три направления очных занятий. Познакомьтесь со школой и форматом на бесплатной пробной тренировке.</p></div>' +
    '<div class="site-cards">' +
    productCard("Техника с оружием", "Традиционные виды оружия и работа над точностью движений.", priceByName("p1-weapons-monthly-current"), "3ffe9c73-9487-469c-b476-a4d6583ba6ea.jpg") +
    productCard("Техника без оружия", "Стойки, перемещения, формы и последовательности шаолиньского ушу.", priceByName("p1-unarmed-monthly-current"), "9ac66680-13d0-4ee1-9c17-771208e5689c.jpg") +
    productCard("Дуйлянь — парная работа", "Парная практика и согласованность действий.", priceByName("p1-duilian-monthly-current"), "e7234933-0480-488a-aa7a-039065d6c4b2.jpg") +
    '</div><p class="source-note">Владелец подтвердил стоимость месячного абонемента — 4 500 ₽ за каждое из трёх направлений. Состав направлений подтверждён; детали частоты занятий уточняйте по выбранной группе.</p></div></section>' +
    '<section class="site-section section-paper"><div class="container two-col"><div class="photo-feature"><img src="' + image("cbd414a4-a9c6-4af9-a6f0-1d9724e4768a.jpg") + '" alt="Школа мастера Ши Янчена" loading="lazy"></div><div><span class="eyebrow">КИТАЙ · ШКОЛА МАСТЕРА ШИ ЯНЧЕНА</span><h2>Погружение<br>в практику</h2><p>Краткосрочные и длительные программы обучения в Китае. В базе сайта указаны сроки от пяти дней до десяти месяцев и стоимость в юанях.</p><ul class="feature-list"><li>Программы от 5 дней</li><li>Длительные курсы до 10 месяцев</li><li>Консультация по срокам и составу программы</li></ul><a class="site-btn site-btn-primary" href="#/china">Программы в Китае →</a></div></div></section>' +
    '<section class="site-section site-dark"><div class="container stat-grid"><div><strong>6</strong><span>ступеней обучения</span></div><div><strong>3</strong><span>направления очных занятий</span></div><div><strong>2018</strong><span>год начала смен в Конаково</span></div><div><strong>2</strong><span>подтверждённые площадки</span></div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">СИСТЕМА ОБУЧЕНИЯ</span><h2>Ступень за ступенью</h2></div><p>На текущем сайте описаны шесть ступеней. После каждой предусмотрена внутренняя аттестация.</p></div>' +
    '<div class="steps-grid">' + [1,2,3,4,5,6].map(n => '<div class="step-card"><b>0' + n + '</b><span>Ступень обучения</span><small>Техника · форма · практика</small></div>').join("") + '</div></div></section>' +
    '<section class="site-section section-paper"><div class="container two-col"><div><span class="eyebrow">ЛЕТНЯЯ ПРОГРАММА</span><h2>«Зарница»</h2><p>Ушу, кино, ремёсла, природа и командные активности. Новый модуль поможет управлять сезонами, заявками и вариантами размещения.</p><a class="site-btn site-btn-primary" href="#/camp">О программе «Зарница» →</a></div><img class="rounded-photo" src="' + image("0fc55937-5f6a-4236-96f5-40de1c1423eb.jpg") + '" alt="Летняя программа" loading="lazy"></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ВИДЕО</span><h2>Школа в движении</h2></div><a class="site-btn site-btn-light" href="#/gallery">Вся галерея →</a></div><div class="video-grid">' + renderVideoCards(3) + '</div></div></section>' +
    '<section class="site-section"><div class="container contact-panel"><div><span class="eyebrow">ПЕРВЫЙ ШАГ</span><h2>Попробуй<br>бесплатно.</h2><p>Познакомься со школой, тренером и направлениями занятий.</p></div><div>' + leadForm("P1") + '</div></div></section>';
}


function renderMaster() {
  const facts = [
    ["2002", "Путешествия с труппой по миру"],
    ["2009", "Стал Шифу для шести мальчиков из родной деревни"],
    ["2011", "Мастер и учитель в собственной школе"],
    ["2019", "Старший монах-воин; переезд школы к храму Байтусы"],
    ["2020", "Переезд в город Жучжоу"]
  ];
  const photos = [
    "fc7912a6-1999-41f9-bb2d-6863fe675450.jpg",
    "34090fc1-710e-41e7-abda-0cc9ae405aa1.jpg",
    "b9a2174f-05dd-4878-893c-1fa4bd15f94e.jpg",
    "a2c342c4-7482-46e5-9636-ad73158f7a99.jpg",
    "5f438f76-4b1f-49dc-a3ef-026f43a01fbf.jpg"
  ];
  return pageHero("ШКОЛА МАСТЕРА ШИ ЯНЧЕНА", "Традиция передачи<br>мастерства", "Школа мастера Ши Янчена — обучение кунг-фу рядом с храмом Шаолинь. Факты и формулировки приведены по базе текущего сайта.") +
    '<section class="site-section"><div class="container two-col"><div><span class="eyebrow">МАСТЕР ШИ ЯНЧЕН</span><h2>Ученик,<br>наставник,<br>учитель</h2><p>В базе сайта Ши Янчен представлен как воин-монах 34-го поколения. В 2009 году, будучи старшим учеником, он стал Шифу для шести мальчиков из родной деревни. В источнике указано, что позднее к нему обращались более 700 учеников.</p><p>В том же источнике указано, что мастер занимается кунг-фу с шести лет, является носителем 72 стилей и владеет 18 видами оружия.</p></div><img class="rounded-photo" src="' + image(photos[0]) + '" alt="Мастер Ши Янчен" loading="lazy"></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">БИОГРАФИЧЕСКИЕ ФАКТЫ</span><h2>Путь школы</h2></div><p>Хронология собрана из текстовой базы текущего сайта.</p></div><div class="timeline-grid">' +
    facts.map(f => '<article><b>' + f[0] + '</b><span>' + escapeHtml(f[1]) + '</span></article>').join("") +
    '</div><div class="stat-grid"><div><strong>72</strong><span>стиля кунг-фу — по сведениям сайта</span></div><div><strong>18</strong><span>видов оружия — по сведениям сайта</span></div><div><strong>700+</strong><span>учеников в формулировке источника</span></div><div><strong>34</strong><span>поколение — формулировка базы сайта</span></div></div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ПРАКТИКА И ПРЕЕМСТВЕННОСТЬ</span><h2>Мастер и обучение</h2></div></div><p class="reading-copy">В текстах школы подчёркивается передача знаний от учителя к ученику, личная ответственность мастера за содержание обучения и развитие самостоятельности ученика. В описании также говорится о принципах смирения, терпения, уважения и сосредоточенности.</p><div class="gallery-grid">' +
    photos.map((id, index) => '<button class="gallery-button" data-action="lightbox" data-image="' + image(id) + '" aria-label="Фото мастера ' + (index + 1) + '"><img src="' + image(id) + '" alt="Фото мастера Ши Янчена ' + (index + 1) + '" loading="lazy"><span>' + (index + 1) + '</span></button>').join("") +
    '</div><div class="hero-buttons" style="margin-top:24px"><a class="site-btn site-btn-primary" href="#/china">Программы обучения в Китае</a><a class="site-btn site-btn-light" href="#/contacts?product=P2">Задать вопрос</a></div></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">ВИДЕО</span><h2>Школа мастера</h2></div></div><div class="video-grid">' + renderVideoCards(1) +
    '<article class="video-card"><iframe loading="lazy" title="Школа мастера — Дзен" src="https://dzen.ru/embed/omEZZygMJAAA?&autoplay=0&mute=0&loop=1&tv=0&playlist=omEZZygMJAAA" allowfullscreen></iframe><h3>Видео о школе мастера</h3></article></div></div></section>';
}

function renderAbout() {
  return pageHero("О ШКОЛЕ", "Школа ушу<br>«Воин Света»", "Школа традиционного шаолиньского кунг-фу и ушу. Путь обучения проходит от знакомства с базовыми движениями до освоения техник и форм.") +
    '<section class="site-section"><div class="container two-col"><div><span class="eyebrow">ТРАДИЦИЯ В ДВИЖЕНИИ</span><h2>Практика,<br>дисциплина,<br>развитие</h2><p>В школе представлены техника с оружием и без оружия, парная работа дуйлянь, элементы акробатики и цигун.</p><p>На текущем сайте описаны шесть ступеней обучения. Конкретные критерии каждой ступени и экзамена можно уточнять и редактировать в рабочем пространстве.</p><a class="site-btn site-btn-primary" href="#/classes">Направления занятий</a></div><img class="rounded-photo" src="' + image("05428da3-ab98-4528-98f8-6f9e730280b0.jpg") + '" alt="Тренировка ушу"></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">ТРЕНЕРЫ</span><h2>Наши тренеры</h2></div><p>Имена и должности приведены по базе текущего сайта; биографии и квалификации в источнике не указаны.</p></div><div class="site-cards">' +
    state.trainers.map((trainer, i) => '<article class="site-card trainer-card"><img src="' + image(i === 0 ? "3778e305-c9a6-4634-991a-6d4fc01791e5.jpg" : "8983f5d9-2d2b-42e2-b72f-7be9754719e1.jpg") + '" alt="' + escapeHtml(trainer.display_name) + '" loading="lazy"><div class="site-card-body"><h3>' + escapeHtml(trainer.display_name) + '</h3><p>' + escapeHtml(trainer.role) + '</p></div></article>').join("") +
    '</div></div></section>';
}

function renderPublicScheduleCards() {
  return state.scheduleGroups.map(group => {
    const ownerConfirmed = group.status === "confirmed" && group.owner_confirmation_required === false;
    if (!ownerConfirmed) {
      return '<article class="site-card"><div class="site-card-body"><span class="eyebrow">РАСПИСАНИЕ</span><h3>Площадка и время уточняются</h3><p>Адрес, дни и время из прежней базы пока не подтверждены владельцем или тренером. Перед визитом уточните детали у школы.</p>' + statusPill(group.status) + '<p><a class="site-btn site-btn-primary site-btn-compact" href="#/contacts?product=P1">Уточнить расписание</a></p></div></article>';
    }
    return '<article class="site-card"><div class="site-card-body"><span class="eyebrow">' + escapeHtml(group.city) + '</span><h3>' + escapeHtml(group.venue) + '</h3><p>' + escapeHtml(group.address) + '</p><p><b>' + escapeHtml((group.days || []).join(", ")) + '</b><br>С ' + escapeHtml(group.start_time) + '</p><p class="small-muted">' + escapeHtml(group.notes || "") + '</p>' + statusPill(group.status) + '<p><a class="site-btn site-btn-primary site-btn-compact" href="#/contacts?product=P1">Уточнить расписание</a></p></div></article>';
  }).join("");
}

function renderClasses() {
  const entries = currentPrices("P1");
  const byId = id => entries.find(p => p.price_id === id);
  const price = id => byId(id) && byId(id).owner_confirmation_required === false ? currency(byId(id).amount, byId(id).currency) + " / месяц" : "Стоимость уточняется";
  const publicPrograms = state.trainingPrograms.filter(p => p.product_id === "P1" && p.status === "approved");
  return pageHero("P1 · ОЧНЫЕ ТРЕНИРОВКИ", "Ушу для детей<br>и взрослых", "Три направления практики, система шести ступеней и бесплатная пробная тренировка.") +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ТРИ НАПРАВЛЕНИЯ</span><h2>Выбери формат<br>занятий</h2></div><p>Владелец подтвердил стоимость месячного абонемента — 4 500 ₽ за каждое из трёх направлений. Общее расписание площадок приведено ниже.</p></div><div class="site-cards">' +
    productCard("Техника с оружием", "Традиционные виды оружия ушу и работа над точностью движений.", price("p1-weapons-monthly-current"), "3ffe9c73-9487-469c-b476-a4d6583ba6ea.jpg") +
    productCard("Техника без оружия", "Стойки, перемещения, формы и последовательности шаолиньского ушу.", price("p1-unarmed-monthly-current"), "9ac66680-13d0-4ee1-9c17-771208e5689c.jpg") +
    productCard("Дуйлянь — парная работа", "Парная практика и согласованность движений.", price("p1-duilian-monthly-current"), "e7234933-0480-488a-aa7a-039065d6c4b2.jpg") +
    '</div><p class="source-note">Бесплатное пробное занятие подтверждено владельцем. Число посещений и продолжительность занятия не указаны в общей карточке; уточняйте детали выбранной группы.</p></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">ПРОГРАММЫ</span><h2>Учебная последовательность</h2></div><p>Учебные программы в базе BD являются настраиваемыми проектными модулями и могут редактироваться.</p></div><div class="site-cards">' +
    (publicPrograms.length ? publicPrograms.map(p => '<article class="site-card"><div class="site-card-body"><span class="eyebrow">' + escapeHtml(p.level || "Программа") + '</span><h3>' + escapeHtml(p.name) + '</h3><p>' + escapeHtml(p.objective) + '</p><ul>' + (p.modules || []).slice(0,4).map(m => "<li>" + escapeHtml(m) + "</li>").join("") + '</ul></div></article>').join("") : '<p class="source-note">Публичные учебные программы пока не утверждены. Содержание занятий можно уточнить у тренера.</p>') +
    '</div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ПЛОЩАДКИ</span><h2>Где проходят тренировки</h2></div><p>Площадки и общее расписание подтверждены владельцем; уточните доступную группу перед визитом.</p></div><div class="site-cards">' +
    renderPublicScheduleCards() +
    '</div><div class="source-note">Общее расписание и площадки подтверждены владельцем. Время окончания и продолжительность конкретного занятия в этой записи не указаны.</div></div></section>';
}

function renderSchedule() {
  return pageHero("РАСПИСАНИЕ", "Площадки и время<br>занятий", "Площадки и общее расписание подтверждены владельцем. Перед визитом уточните, какая группа занимается в выбранное время.") +
    '<section class="site-section"><div class="container"><div class="site-cards">' +
    renderPublicScheduleCards() +
    '</div></div></section>';
}

function renderChina() {
  const options = currentPrices("P2");
  return pageHero("P2 · ОБУЧЕНИЕ В КИТАЕ", "Обучение кунг-фу<br>в Китае", "Краткосрочные и длительные программы школы мастера Ши Янчена. В таблице ниже сохранён ценовой снимок прежней версии сайта в китайских юанях.") +
    '<section class="site-section"><div class="container two-col"><div><span class="eyebrow">ШКОЛА МАСТЕРА ШИ ЯНЧЕНА</span><h2>От первого шага<br>до долгого пути</h2><p>В прежней версии сайта описаны тренировки, проживание, питание, Wi-Fi и дополнительные культурные возможности. Состав конкретного пакета и даты необходимо подтвердить для выбранного заезда.</p><ul class="feature-list"><li>Сроки от 5 дней до 10 месяцев</li><li>Краткосрочные и длительные программы</li><li>Консультация по датам и составу поездки</li></ul><a class="site-btn site-btn-primary" href="#/contacts?product=P2">Получить консультацию</a></div><img class="rounded-photo" src="' + image("f472f7d5-6741-4e1e-b156-0a57f5a1a0d7.jpg") + '" alt="Поездка в Китай"></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">АРХИВНЫЙ ПРАЙС ПРЕЖНЕЙ ВЕРСИИ САЙТА</span><h2>Выбери длительность</h2></div><p>Стоимость приводится в CNY как исторический снимок прежней версии сайта. Это не подтверждённая цена принимающей стороны и не предложение с гарантированной доступностью.</p></div>' +
    '<div class="responsive-table"><table class="public-table"><thead><tr><th>Программа</th><th>Срок</th><th>Стоимость</th></tr></thead><tbody>' +
    options.map(p => '<tr><td>' + escapeHtml(p.name.replace("Китай — ", "")) + '</td><td>' + escapeHtml(p.duration_days || "") + ' дней</td><td><b>' + currency(p.amount, p.currency) + '</b></td></tr>').join("") +
    '</tbody></table></div><p class="source-note">Цены, даты заездов, расписание, состав включений и наличие мест должен письменно подтвердить принимающий оператор для конкретного периода. Перелёт, страховка, виза, трансфер и личные расходы уточняются отдельно. Суммы указаны только в CNY: рублёвый пересчёт не является ценой или курсом оплаты.</p><div class="notice-panel"><h3>Что указывалось в прежнем описании</h3><p>Тренировки, трёхразовое питание, спальное место и Wi-Fi; для программ дольше двух недель также упоминалась форма. В описании также заявлялись сертификат/диплом, приглашение для оформления учебной визы и бытовые удобства. Это сведения старой страницы, а не подтверждённая комплектация конкретного заезда.</p><p><b>До бронирования:</b> получить от принимающей школы письменное подтверждение дат, расписания, комнаты, питания, трансфера, документов, договора, порядка оплаты и возврата. Не считать приглашение гарантией визы и отдельно проверять допустимую цель въезда.</p></div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ВИДЕО</span><h2>Школа и практика</h2></div></div><div class="video-grid">' + renderVideoCards(3) + '</div></div></section>' +
    '<section class="site-section"><div class="container contact-panel"><div><span class="eyebrow">ПОДБОР ПРОГРАММЫ</span><h2>Подберём<br>длительность</h2><p>Сообщите желаемый период и опыт в ушу.</p></div><div>' + leadForm("P2") + '</div></div></section>';
}

function renderCamp() {
  const historic = state.pricingOptions.filter(p => p.product_id === "P3" && p.status === "historical");
  const films = [
    ["Тайна Зачарованного Леса", "47846951c6580253070b6e5449fd1679"],
    ["Тайна пропавшей бабочки", "f863959e7faec3e38a18b83624339ab9"],
    ["Дружки", "9d14afccdd781da3fce03be592edd473"],
    ["«Немцы» — Ералаш", "fb7e2c8a885331338d2eda835035e4af"],
    ["«Спасти Мир» 4", "5accda5687b8beea2d65ea5f82c6b85b"],
    ["«Спасти Мир» 3", "f4a40b715fe72baa831b4f6570fe7981"],
    ["Последняя модель", "604fb22aeb29a57d9debc34f1218e26d"]
  ];
  return pageHero("P3 · ПЛАНИРОВАНИЕ СЕЗОНА 2027", "«Зарница» — команда,<br>ушу, кино и ремёсла", "Концепция летней программы в Конаково. Сезон 2027, даты, оператор и условия участия пока не утверждены.", "camp-hero") +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ПРОГРАММА</span><h2>Каждый день — новый опыт</h2></div><p>Архив прошлых смен описывает тренировки ушу, создание фильмов, ремесленные мастерские, экскурсии и командные активности. Это описание прошлого опыта, а не утверждённое расписание сезона 2027.</p></div><div class="site-cards">' +
    [["Ушу", "Практика два раза в день по описанию прошлых смен."], ["Кино", "Идея, сценарий, съёмка и показ собственных фильмов."], ["Ремёсла", "Глина, рисунок, плетение и творческие мастер-классы."], ["Команда", "Игры, общие дела и проектные задания."], ["Природа", "Волга, Сосновый Бор и прогулки."], ["Культура", "История пионерского движения и культурные события."]].map(item =>
      '<article class="site-card"><div class="site-card-body"><h3>' + item[0] + '</h3><p>' + item[1] + "</p></div></article>"
    ).join("") + '</div></div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">АРХИВНЫЕ ЦЕНЫ СЕЗОНА 2026</span><h2>Исторические условия</h2></div><p>Цены ниже относятся только к архиву 2026 года. Для сезона 2027 не утверждены даты, тарифы, размещение и набор участников; внутренние ценовые гипотезы не являются публичными предложениями.</p></div><div class="site-cards">' +
    historic.map(p => '<article class="site-card"><div class="site-card-body"><h3>' + escapeHtml(p.name) + '</h3><strong class="big-price">' + currency(p.amount, p.currency) + '</strong><p>Историческая цена 2026 года; около двух недель.</p></div></article>').join("") +
    '</div><div class="notice-panel"><h3>Статус сезона 2027</h3><p>Возраст 9–14 лет, место, размещение и программа взяты из материалов прошлых сезонов и требуют подтверждения. Даты 2027, стоимость, количество мест и условия возврата не опубликованы.</p><p><b>Набор не открыт.</b> Публикация дат, цены и формы бронирования возможна только после определения оператора, проверки реестрового статуса, площадки, медицинского обеспечения, персонала, пожарной безопасности, договоров и документов для родителей. Не отправляйте через эту страницу сведения о здоровье ребёнка.</p></div></div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ФИЛЬМЫ ПРОШЛЫХ СМЕН</span><h2>Наши фильмы</h2></div></div><div class="video-grid">' + films.map(film =>
      '<article class="video-card"><iframe loading="lazy" title="' + escapeHtml(film[0]) + '" src="https://rutube.ru/play/embed/' + film[1] + '?&autoplay=0&mute=0&loop=1&controls=1&playlist=' + film[1] + '" allowfullscreen></iframe><h3>' + escapeHtml(film[0]) + "</h3></article>"
    ).join("") + '</div></div></section>' +
    '<section class="site-section"><div class="container contact-panel"><div><span class="eyebrow">ИНТЕРЕС К ПРОГРАММЕ</span><h2>Узнать о<br>«Зарнице»</h2><p>Оставьте обращение по программе или будущему сезону.</p></div><div>' + leadForm("P3") + '</div></div></section>';
}

function renderMerch() {
  const publishedItems = state.merchandise.filter(item => ["active", "preorder"].includes(item.status));
  return pageHero("P4 · ФИРМЕННАЯ КОЛЛЕКЦИЯ", "Мерч школы<br>«Воин Света»", "Раздел подготовлен для будущей коллекции. Сейчас подтверждённого публичного каталога товаров нет.") +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">КАТАЛОГ</span><h2>Коллекция в разработке</h2></div><p>Демонстрационные макеты не являются товарами и не доступны для заказа. В публичном каталоге появятся только утверждённые владельцем позиции.</p></div>' +
    (publishedItems.length ? '<div class="site-cards">' + publishedItems.map(item => '<article class="site-card"><div class="site-card-body"><h3>' + escapeHtml(item.name) + '</h3><p>' + escapeHtml(item.notes || "") + '</p>' + (Number(item.price) > 0 ? '<strong class="big-price">' + currency(item.price, item.currency || "RUB") + '</strong>' : '<p>Стоимость уточняется</p>') + '</div></article>').join("") + '</div>' : '<div class="notice-panel"><h3>Пока без товаров и продаж</h3><p>Модели, фотографии, материалы, размеры, цены, наличие, способы оплаты и получения ещё не подтверждены. Заказы и оплата через сайт не принимаются.</p></div>') +
    '</div></section><section class="site-section section-paper"><div class="container"><h2>Что появится в карточке товара</h2><ul class="feature-list"><li>Название и фотографии утверждённой модели</li><li>Материал, размерная сетка и уход</li><li>Цена и наличие</li><li>Способ получения и условия возврата</li></ul><p class="source-note">Сведения о старых демонстрационных корзинах и макетах не являются частью действующего каталога.</p></div></section>';
}

function renderIndividual() {
  return pageHero("P5 · ФОРМАТ В РАЗРАБОТКЕ", "Индивидуальные<br>занятия", "Возможный персональный формат обсуждается отдельно. Подтверждённого публичного тарифа и расписания пока нет.") +
    '<section class="site-section"><div class="container two-col"><div><span class="eyebrow">ПЕРСОНАЛЬНЫЙ ФОРМАТ</span><h2>Сначала — согласование</h2><p>До подтверждения занятия необходимо согласовать с тренером:</p><ul class="feature-list"><li>цель, направление и уровень подготовки;</li><li>длительность и возможную периодичность;</li><li>доступную площадку или возможность выезда;</li><li>дату, время и состав участников;</li><li>стоимость, порядок оплаты и отмены.</li></ul><div class="notice-panel"><h3>Условия не утверждены</h3><p>Прайс, доступность тренеров, география выезда, аренда площадки и минимальная длительность занятия не подтверждены. Страница не является офертой и не подтверждает наличие свободных слотов.</p></div></div><img class="rounded-photo" src="' + image("3778e305-c9a6-4634-991a-6d4fc01791e5.jpg") + '" alt="Тренер школы" loading="lazy"></div></section>' +
    '<section class="site-section section-paper"><div class="container contact-panel"><div><span class="eyebrow">ЗАПРОС ФОРМАТА</span><h2>Персональная<br>практика</h2><p>Приём обращений через сайт пока отключён. Не вводите контактные или иные персональные данные.</p></div><div>' + leadForm("P5") + '</div></div></section>';
}

function renderGallery() {
  const images2024 = [
    "39332c77-0e35-42bd-a428-88bc0ea1701b.jpg","555f33fe-aa39-4fbe-a3c2-b608cc4def74.jpg","6dde1b29-2a00-40fa-aeb9-2896ff9355b5.jpg",
    "c4c5986e-8907-4f69-a614-82d399125710.jpg","5b86a0b1-5a96-414c-aeb4-703c9fb719ae.jpg","adf2b34b-9cfa-4058-a359-1762a3e1f175.jpg",
    "c50d305e-1ed5-48ff-b7aa-4c1a0f6e8337.jpg","d26a2ade-9941-449f-869c-0fd98eee9d90.jpg","98e10b30-f6a0-4fd9-925e-89a5c57910f2.jpg",
    "feebb320-0dc2-4f8c-9ab7-a9ef9c1d7213.jpg","2d0052b4-8764-4698-b489-debab85e1865.jpg","3b661293-0f73-420d-8d10-683ad69651db.jpg",
    "82f00235-48d8-4f49-9f2c-beecdc894166.jpg","659a7758-ba96-444f-ab52-b148d3eafdd3.jpg","5ef565f8-c219-4f7e-b273-3afb81d76318.jpg",
    "b86663e8-8487-4d86-8eb1-e18b5757a45e.jpg","81cd85ad-d9fb-4660-8c7f-282cbaff1520.jpg","1b0ca3c9-33d9-4542-80bc-c8082827ae62.jpg",
    "fdfc887b-3ca7-430d-bcbd-ee5020b75dbb.jpg","c507cb4c-c3c1-4344-af43-ffc05e3ac576.jpg","99dcc62a-e68a-4855-97e6-53c70209a0fb.jpg"
  ];
  const campImages = [
    "f0076c48-0626-4d1e-84d8-dbe26f1dd38f.jpg","500c2d74-b483-4d53-86e2-60fe93816a52.jpg","1458ac30-6f4e-4826-8bc9-e77694a44522.jpg",
    "09bcb93d-651f-4a7b-a62e-1d1616a1b505.jpg","237b3d0b-9bb3-4b24-98ae-ea210b0748f7.jpg","713607d4-5791-4bf4-a2f8-44688ed83e20.jpg",
    "601e5e8b-aade-44ce-a1d0-9bc7ac137e7a.jpg","791108d6-7849-440d-880b-410aae54c13c.jpg","793c163d-3c14-41ff-a51f-22202ba425c1.jpg",
    "7e5b14e8-dbe8-4787-a5cf-589abc85ed06.jpg","b7c0ce5b-61d0-4ce0-9d15-940ab432106d.jpg","20116f8c-e965-48a1-9050-4ef8fce09737.jpg",
    "269ad6b5-5286-4290-b2ed-ed3923fb61d2.jpg","b3bcf836-3e34-4ea9-a0ea-38ae6639795e.jpg","d66befc5-6c02-4952-8138-a5fececb6222.jpg",
    "a384168c-1222-496e-9624-247b580409cb.jpg","4d001bbd-8e6c-4309-a370-a87abe258ad9.jpg","1cd0ea01-5d0b-4fc7-ab18-a0da9d9acac3.jpg",
    "85534f1f-444e-4497-a7ff-8b3bd8fe3086.jpg","2fbe75e6-2a79-45db-95ab-29aa93e627ad.jpg","27349f71-29ec-4d38-b2fb-518c607cbb8a.jpg",
    "150ea957-0040-47ec-95f0-24d132830236.jpg","31e1a626-737c-415d-af8a-f589994de820.jpg","34e97306-b334-4f5e-92b2-3c76a36e29fe.jpg",
    "f573d5d6-728d-4bb9-bc45-68426e310606.jpg","a728e02e-79ac-461f-8c85-cb7dd7e09ad1.jpg"
  ];
  const gallery = (items, caption) => '<div class="gallery-grid">' + items.map((id, index) =>
    '<button class="gallery-button" data-action="lightbox" data-image="' + image(id) + '" aria-label="Открыть изображение ' + (index + 1) + '"><img src="' + image(id) + '" alt="' + caption + ' ' + (index + 1) + '" loading="lazy"><span>' + (index + 1) + '</span></button>'
  ).join("") + "</div>";
  return pageHero("ФОТО И ВИДЕО", "Галерея школы<br>«Воин Света»", "Тренировки, поездки в Китай, летние смены и творческие проекты.") +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ФОТО ГАЛЕРЕЯ 2024</span><h2>Китай · горы Суньшань<br>и храм Шаолинь</h2></div><p>Изображения текущей галереи, без повторного отображения дубликатов.</p></div>' + gallery(images2024, "Фото галереи") + '</div></section>' +
    '<section class="site-section section-paper"><div class="container"><div class="section-heading"><div><span class="eyebrow">ЛЕТНИЕ СМЕНЫ</span><h2>«Зарница»</h2></div></div>' + gallery(campImages, "Фото летней программы") + '</div></section>' +
    '<section class="site-section"><div class="container"><div class="section-heading"><div><span class="eyebrow">ВИДЕО</span><h2>Фильмы и тренировки</h2></div></div><div class="video-grid">' + renderVideoCards(10) + '</div></div></section>';
}

function renderFaq() {
  const publicFaq = state.faq.filter(item => item.public_status === "published");
  return pageHero("ВОПРОСЫ И ОТВЕТЫ", "Частые вопросы", "Ответы о пробной тренировке, расписании, программах и формате школы.") +
    '<section class="site-section"><div class="container faq-list">' +
    (publicFaq.length ? publicFaq.map((item, index) => '<details class="faq-entry" ' + (index === 0 ? "open" : "") + '><summary>' + escapeHtml(item.question) + '</summary><div>' + escapeHtml(item.answer) + '</div></details>').join("") :
      '<p class="workspace-empty">Ответы на вопросы скоро появятся.</p>') +
    '</div></section>';
}

function renderContacts() {
  const product = routeQuery().get("product") || "P1";
  return pageHero("КОНТАКТЫ И ЗАПИСЬ", "Начни с разговора", "Свяжись со школой или подготовь обращение по интересующему направлению.") +
    '<section class="site-section"><div class="container contact-panel"><div><span class="eyebrow">СВЯЗАТЬСЯ СО ШКОЛОЙ</span><h2>Мы на связи</h2><p>Оба телефонных номера и e-mail принадлежат главному тренеру и владельцу школы ушу.</p>' +
    '<div class="contact-lines"><p><small>Телефон в шапке старого сайта</small><a href="tel:' + escapeHtml(state.settings.phoneMain) + '">' + escapeHtml(state.settings.phoneMain) + '</a></p>' +
    '<p><small>Телефон для записи / «Зарница»</small><a href="tel:' + escapeHtml(state.settings.phoneBooking) + '">' + escapeHtml(state.settings.phoneBooking) + '</a></p>' +
    '<p><small>E-mail</small><a href="mailto:' + escapeHtml(state.settings.email) + '">' + escapeHtml(state.settings.email) + '</a></p></div>' +
    '<div class="source-note">Оба номера и e-mail подтверждены владельцем как контакты главного тренера и владельца школы.</div></div><div>' + leadForm(product) + '</div></div></section>';
}


function renderLegalNotice(title, description) {
  return pageHero("ЮРИДИЧЕСКИЙ ДОКУМЕНТ · ЧЕРНОВИК", title, description) +
    '<section class="site-section"><div class="container"><div class="workspace-notice"><h2>Не опубликовано и не действует</h2><p>Документ готовится для проверки владельцем и профильным юристом. Публичный сбор заявок отключён.</p><a class="site-btn site-btn-light" href="#/contacts">Вернуться к контактам</a></div></div></section>';
}

function renderNotFound() {
  return pageHero("404 · СТРАНИЦА НЕ НАЙДЕНА", "Такой страницы<br>пока нет", "Проверьте адрес или вернитесь к основным разделам школы.") +
    '<section class="site-section"><div class="container"><a class="site-btn site-btn-primary" href="#/home">На главную</a></div></section>';
}

function renderPublic(route) {
  const pages = {
    home: renderHome, about: renderAbout, master: renderMaster, classes: renderClasses, schedule: renderSchedule,
    china: renderChina, camp: renderCamp, merch: renderMerch, individual: renderIndividual,
    gallery: renderGallery, faq: renderFaq, contacts: renderContacts,
    privacy: () => renderLegalNotice("Проект политики конфиденциальности", "Политика ещё не утверждена. Не подтверждены сведения об операторе, целях, правовых основаниях, сроках хранения и обработчиках. До утверждения документов приём заявок отключён."),
    consent: () => renderLegalNotice("Проект согласия на обработку персональных данных", "Этот документ находится в разработке и не является действующим согласием. Не отправляйте через сайт персональные данные до публикации утверждённого текста.")
  };
  const renderer = pages[route] || renderNotFound;
  const titles = {
    home: "Школа ушу «Воин Света» — Солнечногорск",
    about: "О школе — Воин Света", master: "Школа мастера Ши Янчена — Воин Света", classes: "Занятия и абонементы — Воин Света",
    schedule: "Расписание — Воин Света", china: "Обучение кунг-фу в Китае — Воин Света",
    camp: "«Зарница» — Воин Света", merch: "Мерч — Воин Света",
    individual: "Индивидуальные занятия — Воин Света", gallery: "Галерея — Воин Света",
    faq: "Вопросы и ответы — Воин Света", contacts: "Контакты — Воин Света",
    privacy: "Проект политики конфиденциальности — Воин Света",
    consent: "Проект согласия на обработку данных — Воин Света"
  };
  const pageSeo = state.seoPages.find(page => page.hash_route === "#/" + route);
  const pageTitle = pageSeo?.title || titles[route] || "Страница не найдена — Воин Света";
  const pageDescription = pageSeo?.description || "Школа ушу «Воин Света»: информация о школе, занятиях и программах.";
  const isIndexable = Boolean(pageSeo && pageSeo.index_status === "index" && pageSeo.content_status === "published");
  $("#app").innerHTML = publicHeader(route) + "<main>" + renderer() + "</main>" + publicFooter() +
    '<a class="workspace-fab" href="#/workspace/dashboard">⚙ <span>Рабочее пространство</span></a>';
  document.title = pageTitle;
  setMetaTag("name", "description", pageDescription);
  setMetaTag("property", "og:title", pageTitle);
  setMetaTag("property", "og:description", pageDescription);
  setMetaTag("name", "robots", isIndexable ? "index,follow" : "noindex,nofollow");
  setCanonicalUrl(isIndexable && route === "home" ? "https://voinsvetaru.github.io/s/" : null);
}

const moduleDefinitions = {
  leads: {
    title: "Обращения", collection: "leads", idField: "lead_id",
    description: "Запись на пробное занятие, консультации и входящие обращения.",
    fields: [
      ["contact_name", "Имя", "text"], ["phone", "Телефон", "text"], ["email", "E-mail", "email"],
      ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5"]],
      ["audience", "Для кого", "text"], ["stage", "Этап", "select", ["new","contacted","trial_booked","consultation_booked","offer_sent","paid","lost"]],
      ["source_channel", "Источник", "select", ["website","telegram","vk","max","phone","referral","other"]], ["message", "Сообщение", "textarea"], ["created_at", "Дата создания", "text"], ["updated_at", "Обновлено", "text"]
    ]
  },
  bookings: {
    title: "Записи и бронирование", collection: "bookings", idField: "booking_id",
    description: "Запросы на пробные занятия, даты, время и статусы бронирования.",
    fields: [
      ["name", "Имя", "text"], ["phone", "Телефон", "text"], ["student_id", "Код ученика", "text"],
      ["group_id", "Код группы", "text"], ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5"]],
      ["booking_date", "Дата", "date"], ["booking_time", "Время", "text"],
      ["status", "Статус", "select", ["new","confirmed","waiting","cancelled","attended","absent"]],
      ["notes", "Заметки", "textarea"]
    ]
  },
  students: {
    title: "Ученики и семьи", collection: "students", idField: "student_id",
    description: "Карточки учеников, родителей, представителей и учебного прогресса.",
    fields: [
      ["name", "Имя / код ученика", "text"], ["age_band", "Возрастная группа", "select", ["under_7","7_9","10_14","15_17","18_plus"]],
      ["guardian", "Родитель / представитель", "text"], ["phone", "Контактный телефон", "text"],
      ["group_id", "Группа", "text"], ["level", "Ступень", "select", ["1","2","3","4","5","6"]],
      ["status", "Состояние", "select", ["active","paused","archived"]], ["notes", "Заметки", "textarea"]
    ]
  },
  schedule: {
    title: "Расписание", collection: "scheduleGroups", idField: "group_id",
    description: "Площадки, группы, время занятий и часовые пояса.",
    fields: [
      ["city", "Город / населённый пункт", "text"], ["venue", "Площадка", "text"], ["address", "Адрес", "text"],
      ["days", "Дни недели (через запятую)", "list"], ["start_time", "Время начала", "text"],
      ["duration_minutes", "Длительность, минут", "number"], ["timezone", "Часовой пояс", "text"],
      ["status", "Статус данных", "select", ["confirmed","needs_confirmation","inactive"]], ["source_ref", "Источник (URL)", "text"],
      ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"], ["notes", "Заметки", "textarea"]
    ]
  },
  memberships: {
    title: "Абонементы", collection: "memberships", idField: "membership_id",
    description: "Период действия, тариф, оплата и продления.",
    fields: [
      ["student_id", "Код ученика", "text"], ["price_id", "ID тарифа", "text"], ["name", "Название абонемента", "text"],
      ["amount", "Стоимость", "number"], ["currency", "Валюта", "select", ["RUB","CNY","USD"]],
      ["starts_at", "Начало", "date"], ["ends_at", "Окончание", "date"],
      ["status", "Статус", "select", ["active","paused","expired","paid"]], ["notes", "Заметки", "textarea"]
    ]
  },
  attendance: {
    title: "Посещаемость", collection: "attendance", idField: "attendance_id",
    description: "Журнал занятий и отметки посещения.",
    fields: [
      ["student_id", "Код ученика", "text"], ["group_id", "Код группы", "text"], ["date", "Дата", "date"],
      ["status", "Отметка", "select", ["present","absent","trial","rescheduled"]], ["trainer_id", "Код тренера", "text"], ["notes", "Комментарий", "textarea"]
    ]
  },
  programs: {
    title: "Программы и ступени", collection: "trainingPrograms", idField: "program_id",
    description: "Цели, учебные модули, уровень подготовки и заметки тренера.",
    fields: [
      ["name", "Название программы", "text"], ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5"]],
      ["level", "Уровень", "select", ["beginner","regular","intensive","advanced","all_levels","not_applicable"]],
      ["objective", "Цель", "textarea"], ["modules", "Модули (по одному на строку)", "list"],
      ["safety_notes", "Заметки по безопасности (по одному на строку)", "list"],
      ["status", "Статус", "select", ["proposed","trainer_review","approved","retired"]],
      ["audience", "Аудитория", "text"], ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"]
    ]
  },
  products: {
    title: "Продукты", collection: "products", idField: "product_id",
    description: "Каталог P1–P5. Статусы — информационные поля, не ограничения функций.",
    fields: [
      ["name", "Название", "text"], ["slug", "Slug", "text"],
      ["category", "Категория", "select", ["in_person_training","china_training","children_camp","merchandise","private_training"]],
      ["lifecycle_status", "Этап", "select", ["confirmed","proposed","research_required","active","retired"]],
      ["public_status", "Публичный статус", "select", ["draft","published","archived"]],
      ["audience", "Аудитория", "textarea"], ["description", "Описание", "textarea"],
      ["currency", "Валюта", "select", ["RUB","CNY","USD","none"]], ["price_amount", "Базовая сумма", "number"],
      ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"]
    ]
  },
  prices: {
    title: "Тарифы и цены", collection: "pricingOptions", idField: "price_id",
    description: "Текущие цены сайта, предложения и исторические варианты.",
    fields: [
      ["name", "Название тарифа", "text"], ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5"]],
      ["amount", "Сумма", "number"], ["currency", "Валюта", "select", ["RUB","CNY","USD"]],
      ["billing_period", "Период", "select", ["per_session","per_month","per_program","one_time","quote"]],
      ["duration_days", "Длительность, дней", "number"], ["status", "Статус цены", "select", ["current_site","proposed","historical","needs_confirmation","retired"]],
      ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"]
    ]
  },
  china: {
    title: "Поездки в Китай", collection: "chinaRequests", idField: "china_request_id",
    description: "Срок программы, период поездки, уровень, пожелания и этап заявки.",
    fields: [
      ["contact_ref", "Контакт / код обращения", "text"], ["duration", "Желаемый срок", "text"],
      ["period", "Желаемые даты", "text"], ["level", "Уровень подготовки", "text"],
      ["budget", "Бюджет", "text"], ["stage", "Этап", "select", ["new","consultation","options_sent","confirmed","completed","cancelled"]],
      ["notes", "Заметки", "textarea"]
    ]
  },
  camp: {
    title: "«Зарница»", collection: "campApplications", idField: "camp_application_id",
    description: "Сезоны, заявки, участники, варианты размещения и статусы.",
    fields: [
      ["season", "Сезон", "text"], ["participant_ref", "Участник / код", "text"],
      ["age_band", "Возрастная группа", "text"], ["accommodation", "Размещение", "text"],
      ["stage", "Этап", "select", ["new","contacted","reserved","confirmed","completed","cancelled"]],
      ["notes", "Заметки", "textarea"]
    ]
  },
  merch: {
    title: "Мерч и заказы", collection: "merchandise", idField: "item_id",
    description: "Каталог, SKU, цены, размеры, остатки и состояние товара.",
    fields: [
      ["name", "Название", "text"], ["sku", "SKU", "text"], ["price", "Стоимость", "number"],
      ["currency", "Валюта", "select", ["RUB","CNY","USD"]], ["size_options", "Размеры", "list"],
      ["quantity", "Остаток", "number"], ["status", "Состояние", "select", ["concept","active","preorder","sold_out","archived"]],
      ["notes", "Описание", "textarea"]
    ]
  },
  individual: {
    title: "Индивидуальные занятия", collection: "individualRequests", idField: "individual_request_id",
    description: "Формат, место, длительность, стоимость и согласование выезда тренера.",
    fields: [
      ["contact_ref", "Контакт / код обращения", "text"], ["format", "Формат", "text"],
      ["area", "Район / площадка", "text"], ["duration", "Длительность", "text"],
      ["amount", "Стоимость", "number"], ["currency", "Валюта", "select", ["RUB","CNY","USD"]],
      ["status", "Статус", "select", ["new","consultation","scheduled","completed","cancelled"]],
      ["notes", "Заметки", "textarea"]
    ]
  },
  trainers: {
    title: "Тренеры", collection: "trainers", idField: "trainer_id",
    description: "Карточки тренеров, должности и публичная информация.",
    fields: [
      ["display_name", "Имя", "text"], ["role", "Роль", "text"],
      ["public_profile_status", "Публичный статус", "select", ["draft","published","archived"]],
      ["public_bio", "Биография", "textarea"], ["source_ref", "Источник (URL)", "text"],
      ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"], ["notes", "Внутренние заметки", "textarea"]
    ]
  },
  content: {
    title: "Контент-план", collection: "contentPlan", idField: "content_id",
    description: "Материалы, каналы, форматы и редакционные этапы.",
    fields: [
      ["title", "Заголовок", "text"], ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5"]],
      ["channel", "Канал", "select", ["website","telegram","vk","max","email","offline"]],
      ["format", "Формат", "select", ["page","post","story","video","short_video","pdf","banner","faq"]],
      ["status", "Статус", "select", ["idea","draft","review","approved","scheduled","published","archived"]],
      ["approval_status", "Согласование", "select", ["pending","approved","rejected","not_required"]]
    ]
  },
  media: {
    title: "Медиатека", collection: "mediaAssets", idField: "asset_id",
    description: "Фото, видео, постеры, источник и метаданные.",
    fields: [
      ["source_type", "Источник", "select", ["official_site","owner_upload","ai_generated","third_party"]],
      ["source_url", "URL источника", "text"], ["subject_type", "Содержимое", "select", ["adult","minor","group","training","location","illustration","unknown"]],
      ["alt_text", "Alt-текст", "text"], ["caption", "Подпись", "textarea"], ["tags", "Теги", "list"],
      ["media_status", "Статус", "select", ["new","draft","ready","published","archived"]],
      ["notes", "Описание", "textarea"]
    ]
  },
  pages: {
    title: "Страницы и SEO", collection: "seoPages", idField: "page_id",
    description: "Маршруты, Title, Description, H1 и состояние контента.",
    fields: [
      ["path", "URL-путь", "text"], ["h1", "H1", "text"], ["title", "Title", "text"],
      ["description", "Description", "textarea"], ["primary_keyword", "Ключевой запрос", "text"],
      ["page_type", "Тип страницы", "select", ["home","product","schedule","about","contact","legal","gallery","faq"]],
      ["index_status", "Индексация", "select", ["draft","index","noindex"]],
      ["content_status", "Контент", "select", ["draft","owner_review","owner_approved","published"]], ["canonical_path", "Canonical path", "text"]
    ]
  },
  faq: {
    title: "FAQ", collection: "faq", idField: "faq_id",
    description: "Вопросы, ответы, продуктовая привязка и статусы публикации.",
    fields: [
      ["question", "Вопрос", "text"], ["answer", "Ответ", "textarea"],
      ["product_id", "Продукт", "select", ["P1","P2","P3","P4","P5","GENERAL"]],
      ["category", "Категория", "select", ["prices","schedule","trial","training","china","camp","merch","private_training","payments","legal","contacts"]],
      ["answer_status", "Статус ответа", "select", ["source_fact","draft","owner_review","owner_approved"]],
      ["public_status", "Публикация", "select", ["draft","published","archived"]],
      ["owner_confirmation_required", "Нужно подтверждение владельца", "checkbox"]
    ]
  }
};

const modules = [
  ["dashboard","Обзор","▦"],["leads","Обращения","↗"],["bookings","Записи и бронирование","◷"],["students","Ученики и семьи","◉"],
  ["schedule","Расписание","▦"],["memberships","Абонементы","◈"],["attendance","Посещаемость","✓"],
  ["programs","Программы и ступени","✧"],["products","Продукты","◫"],["prices","Тарифы и цены","₽"],
  ["china","Поездки в Китай","中"],["camp","«Зарница»","⌂"],["merch","Мерч и заказы","◇"],
  ["individual","Индивидуальные занятия","1:1"],["trainers","Тренеры","♟"],["portal","Кабинет по роли","◎"],["content","Контент-план","▤"],
  ["media","Медиатека","▧"],["pages","Страницы и SEO","⌕"],["faq","FAQ","?"],["analytics","Аналитика","▥"],["settings","Настройки","⚙"]
];

function getCollection(module) {
  return moduleDefinitions[module] ? state[moduleDefinitions[module].collection] : [];
}
function getRecordId(module, record) {
  return moduleDefinitions[module] ? record[moduleDefinitions[module].idField] : "";
}

function workspaceShell(route) {
  const active = moduleDefinitions[route] ? route : route === "portal" ? "portal" : "dashboard";
  const title = active === "dashboard" ? "Обзор" : active === "portal" ? "Кабинет по роли" : active === "analytics" ? "Аналитика" : active === "settings" ? "Настройки" : moduleDefinitions[active].title;
  return '<div class="workspace-shell" id="workspace-shell"><aside class="workspace-sidebar">' +
    '<div class="workspace-brand"><span class="site-seal">武</span><span><b>ВОИН СВЕТА</b><small>РАБОЧЕЕ ПРОСТРАНСТВО</small></span></div>' +
    '<div class="workspace-nav-label">Управление школой</div><nav class="workspace-nav">' +
    modules.map(m => '<a class="' + (active === m[0] ? "active" : "") + '" href="#/workspace/' + m[0] + '"><span>' + m[2] + "</span>" + m[1] + "</a>").join("") +
    '</nav><div class="workspace-nav-label">Публичный сайт</div><nav class="workspace-nav"><a href="#/home"><span>↗</span>Открыть сайт</a></nav></aside>' +
    '<main class="workspace-main"><header class="workspace-topbar"><div><button class="workspace-mobile-toggle" data-action="ws-menu">☰</button><b>' + escapeHtml(title) + '</b></div>' +
    '<div class="workspace-top-actions"><select id="role-select" aria-label="Режим интерфейса"><option value="owner">Владелец</option><option value="admin">Администратор</option><option value="trainer">Тренер</option><option value="parent">Родитель</option><option value="student">Ученик</option></select><a class="site-btn site-btn-light site-btn-compact" href="#/home">На сайт</a></div></header>' +
    '<div class="workspace-content" id="workspace-content">' + renderWorkspaceContent(active) + '</div></main></div>';
}

function metricCard(label, value, hint) {
  return '<article class="metric-card"><span>' + escapeHtml(label) + '</span><strong>' + escapeHtml(value) + '</strong><small>' + escapeHtml(hint) + '</small></article>';
}

function renderDashboard() {
  const recent = state.leads.slice(-5).reverse();
  const activeMemberships = state.memberships.filter(item => item.status === "active").length;
  return '<div class="workspace-page-heading"><div><h1>Обзор школы</h1><p>Единое рабочее пространство проекта «Воин Света».</p></div><a class="site-btn site-btn-primary site-btn-compact" href="#/workspace/leads">＋ Новое обращение</a></div>' +
    '<div class="metric-grid">' +
    metricCard("Продукты", state.products.length, "P1–P5 в каталоге") +
    metricCard("Обращения", state.leads.length, "Записи в этом браузере") +
    metricCard("Ученики", state.students.length, "Карточки участников") +
    metricCard("Активные абонементы", activeMemberships, "Текущие записи") +
    '</div><div class="workspace-section-heading"><h2>Быстрые действия</h2><span>Перейти к операциям</span></div>' +
    '<div class="quick-actions">' +
    modules.filter(m => ["leads","bookings","students","schedule","attendance","memberships","china","camp","merch"].includes(m[0])).map(m =>
      '<a class="quick-action" href="#/workspace/' + m[0] + '"><span>' + m[2] + '</span><b>' + m[1] + '</b><small>Открыть модуль →</small></a>'
    ).join("") +
    '</div><div class="workspace-section-heading"><h2>Последние обращения</h2><a href="#/workspace/leads">Все обращения →</a></div>' +
    (recent.length ? renderTable("leads", recent) : '<div class="workspace-empty">Обращений пока нет. Новые заявки с публичной формы будут отображаться здесь в этом браузере.</div>') +
    '<div class="workspace-section-heading"><h2>Каталог продуктов</h2><a href="#/workspace/products">Управление каталогом →</a></div>' +
    '<div class="product-summary-grid">' + state.products.map(p =>
      '<article><span>' + escapeHtml(p.product_id) + '</span><b>' + escapeHtml(p.name) + '</b><small>' + statusPill(p.lifecycle_status) + '</small></article>'
    ).join("") + '</div>';
}

function renderTable(module, rows) {
  const def = moduleDefinitions[module];
  if (!def) return "";
  const fields = def.fields.slice(0, 5);
  const current = rows || getCollection(module);
  return '<div class="workspace-table-wrap"><table class="workspace-table"><thead><tr>' +
    fields.map(f => "<th>" + escapeHtml(f[1]) + "</th>").join("") + "<th>Операции</th></tr></thead><tbody>" +
    (current.length ? current.map(record => {
      const id = getRecordId(module, record);
      return "<tr>" + fields.map(f => {
        let value = record[f[0]];
        if (Array.isArray(value)) value = value.join(", ");
        if (f[2] === "select" && f[0] === "status") return "<td>" + statusPill(value) + "</td>";
        return "<td>" + escapeHtml(value == null || value === "" ? "—" : value) + "</td>";
      }).join("") +
        '<td class="table-operations"><button class="mini-button" data-action="edit-record" data-module="' + module + '" data-id="' + escapeHtml(id) + '">Изменить</button>' +
        '<button class="mini-button danger" data-action="delete-record" data-module="' + module + '" data-id="' + escapeHtml(id) + '">Удалить</button></td></tr>';
    }).join("") : '<tr><td colspan="' + (fields.length + 1) + '" class="empty-cell">Записей пока нет</td></tr>') +
    "</tbody></table></div>";
}

function renderModule(module) {
  const def = moduleDefinitions[module];
  if (!def) return '<div class="workspace-empty">Раздел не найден.</div>';
  const rows = getCollection(module);
  return '<div class="workspace-page-heading"><div><h1>' + escapeHtml(def.title) + '</h1><p>' + escapeHtml(def.description) + '</p></div>' +
    '<button class="site-btn site-btn-primary site-btn-compact" data-action="new-record" data-module="' + module + '">＋ Добавить</button></div>' +
    '<div class="workspace-toolbar"><input type="search" id="module-search" placeholder="Поиск по записям…"><span>' + rows.length + ' записей</span>' +
    '<button class="site-btn site-btn-light site-btn-compact" data-action="export">Экспорт данных</button></div>' +
    '<div id="module-table">' + renderTable(module, rows) + '</div>' +
    '<p class="workspace-help">Записи сохраняются локально в этом браузере. Экспортируйте резервную копию для переноса или хранения.</p>';
}

function renderAnalytics() {
  const countEvents = state.analyticsEvents.length;
  return '<div class="workspace-page-heading"><div><h1>Аналитика и события</h1><p>Каталог событий и простые показатели текущей локальной базы.</p></div><button class="site-btn site-btn-light site-btn-compact" data-action="export">Экспорт JSON</button></div>' +
    '<div class="metric-grid">' + metricCard("События в каталоге", countEvents, "В базе BD") +
    metricCard("Обращения", state.leads.length, "В локальном журнале") +
    metricCard("Посещения", state.attendance.length, "Отметки занятий") +
    metricCard("Материалы", state.contentPlan.length, "В контент-плане") + '</div>' +
    '<div class="workspace-section-heading"><h2>Каталог аналитических событий</h2><span>Определения из BD</span></div>' +
    renderSimpleTable(state.analyticsEvents, ["event_name","purpose","data_policy_status"], ["Событие","Назначение","Политика данных"]) +
    '<p class="workspace-help">Реальные счётчики визитов и рекламные конверсии не подключены. Для них нужен выбранный владельцем analytics adapter.</p>';
}

function renderSimpleTable(rows, keys, labels) {
  return '<div class="workspace-table-wrap"><table class="workspace-table"><thead><tr>' + labels.map(x => "<th>" + escapeHtml(x) + "</th>").join("") + "</tr></thead><tbody>" +
    rows.map(row => "<tr>" + keys.map(k => "<td>" + escapeHtml(Array.isArray(row[k]) ? row[k].join(", ") : row[k]) + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
}

function renderSettings() {
  const s = state.settings;
  return '<div class="workspace-page-heading"><div><h1>Настройки приложения</h1><p>Контакты и перенос демонстрационных данных.</p></div></div>' +
    '<form id="settings-form" class="workspace-form-card"><div class="editor-grid">' +
    '<label>Название школы<input name="schoolName" value="' + escapeHtml(s.schoolName) + '"></label>' +
    '<label>E-mail<input type="email" name="email" value="' + escapeHtml(s.email) + '"></label>' +
    '<label>Основной телефон<input name="phoneMain" value="' + escapeHtml(s.phoneMain) + '"></label>' +
    '<label>Телефон записи<input name="phoneBooking" value="' + escapeHtml(s.phoneBooking) + '"></label>' +
    '<label>Режим интерфейса<select name="role"><option value="owner">Владелец</option><option value="admin">Администратор</option><option value="trainer">Тренер</option><option value="parent">Родитель</option><option value="student">Ученик</option></select></label>' +
    '</div><div class="workspace-form-actions"><button class="site-btn site-btn-primary" type="submit">Сохранить настройки</button></div></form>' +
    '<div class="workspace-section-heading"><h2>Резервное копирование</h2></div><div class="settings-actions">' +
    '<article><h3>Экспорт</h3><p>Сохранить все редактируемые данные в JSON.</p><button class="site-btn site-btn-light site-btn-compact" data-action="export">Скачать копию</button></article>' +
    '<article><h3>Импорт</h3><p>Загрузить файл резервной копии приложения.</p><button class="site-btn site-btn-light site-btn-compact" data-action="import">Загрузить JSON</button><input id="import-file" class="hidden-input" type="file" accept="application/json"></article>' +
    '<article><h3>Восстановление</h3><p>Вернуть начальные JSON-наборы BD и пустые рабочие журналы.</p><button class="site-btn site-btn-danger site-btn-compact" data-action="reset">Сбросить локальные изменения</button></article>' +
    '</div><div class="workspace-notice"><b>Технический статус.</b> Сейчас панель работает как local-first MVP: данные хранятся в браузере. Переключение ролей не является системой авторизации. Для совместной работы с нескольких устройств потребуются backend, база данных и серверные права доступа. Не храните здесь чувствительные данные, пока backend и контроль доступа не подключены.</div>';
}


function renderPortal() {
  const role = state.settings.role || "owner";
  const roleNames = { parent: "Кабинет родителя", student: "Кабинет ученика", trainer: "Кабинет тренера", owner: "Кабинет владельца", admin: "Кабинет администратора" };
  if (role === "trainer") {
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
    const todayBookings = state.bookings.filter(item => item.booking_date === today);
    const pending = state.bookings.filter(item => ["new","waiting"].includes(item.status));
    return '<div class="workspace-page-heading"><div><h1>' + roleNames[role] + '</h1><p>Демонстрационный режим сотрудника. Здесь собраны записи и группы из локальной базы.</p></div></div>' +
      '<div class="metric-grid">' + metricCard("Записи на сегодня", todayBookings.length, today) + metricCard("Ожидают подтверждения", pending.length, "Статусы бронирования") + metricCard("Группы", state.scheduleGroups.length, "В расписании") + metricCard("Отметки посещения", state.attendance.length, "Журнал занятий") + '</div>' +
      '<div class="workspace-section-heading"><h2>Записи на сегодня</h2><a href="#/workspace/bookings">Все записи →</a></div>' +
      (todayBookings.length ? renderTable("bookings", todayBookings) : '<div class="workspace-empty">На выбранную дату записей нет.</div>') +
      '<div class="workspace-section-heading"><h2>Группы</h2><a href="#/workspace/schedule">Расписание →</a></div>' + renderTable("schedule", state.scheduleGroups);
  }
  const students = state.students;
  const selectedId = state.settings.portalStudentId || (students[0] ? students[0].student_id : "");
  const student = students.find(item => item.student_id === selectedId) || students[0];
  const bookings = student ? state.bookings.filter(item => item.student_id === student.student_id) : [];
  const attendance = student ? state.attendance.filter(item => item.student_id === student.student_id) : [];
  const memberships = student ? state.memberships.filter(item => item.student_id === student.student_id) : [];
  return '<div class="workspace-page-heading"><div><h1>' + (roleNames[role] || "Личный кабинет") + '</h1><p>Предпросмотр пользовательского кабинета на локальных демонстрационных данных. Защищённая авторизация ещё не подключена.</p></div></div>' +
    (students.length ? '<div class="workspace-form-card"><label class="portal-picker">Выберите карточку участника<select id="portal-student-select">' +
      students.map(item => '<option value="' + escapeHtml(item.student_id) + '" ' + (student && item.student_id === student.student_id ? "selected" : "") + '>' + escapeHtml(item.name || item.student_id) + '</option>').join("") +
      '</select></label></div>' : '<div class="workspace-notice">Карточки учеников пока не созданы. Добавьте участника в разделе «Ученики и семьи» — после этого можно будет просматривать связанные записи, абонементы и посещаемость.</div>') +
    (student ? '<div class="metric-grid">' + metricCard("Ученик", student.name || student.student_id, student.group_id || "Группа не указана") +
      metricCard("Записи", bookings.length, "Бронирования и пробные") + metricCard("Посещения", attendance.length, "Отметки в журнале") +
      metricCard("Абонементы", memberships.length, "История абонементов") + '</div>' +
      '<div class="workspace-section-heading"><h2>Мои записи</h2><a href="#/workspace/bookings">Управление →</a></div>' +
      (bookings.length ? renderTable("bookings", bookings) : '<div class="workspace-empty">Связанных записей пока нет.</div>') +
      '<div class="workspace-section-heading"><h2>Посещаемость</h2><a href="#/workspace/attendance">Журнал →</a></div>' +
      (attendance.length ? renderTable("attendance", attendance) : '<div class="workspace-empty">Отметок посещения пока нет.</div>') +
      '<div class="workspace-section-heading"><h2>Абонементы</h2><a href="#/workspace/memberships">Открыть журнал →</a></div>' +
      (memberships.length ? renderTable("memberships", memberships) : '<div class="workspace-empty">Абонементы не добавлены.</div>') : "");
}

function renderWorkspaceContent(route) {
  if (route === "dashboard") return renderDashboard();
  if (route === "portal") return renderPortal();
  if (route === "analytics") return renderAnalytics();
  if (route === "settings") return renderSettings();
  return renderModule(route);
}

function renderWorkspace(route) {
  const selected = moduleDefinitions[route] || {};
  $("#app").innerHTML = workspaceShell(route);
  const role = $("#role-select");
  if (role) role.value = state.settings.role || "owner";
  document.title = (selected.title || (route === "dashboard" ? "Обзор" : "Рабочее пространство")) + " — Воин Света";
  const settingsRole = $("#settings-form [name=role]");
  if (settingsRole) settingsRole.value = state.settings.role || "owner";
}

function renderField(field, record) {
  const key = field[0], label = field[1], type = field[2], options = field[3] || [];
  const value = record[key] == null ? "" : Array.isArray(record[key]) ? record[key].join("\n") : record[key];
  const cls = type === "textarea" || type === "list" ? "wide-field" : "";
  if (type === "select") return '<label>' + escapeHtml(label) + '<select name="' + key + '">' +
    options.map(option => '<option value="' + escapeHtml(option) + '" ' + (String(value) === option ? "selected" : "") + '>' + escapeHtml(labelStatus(option)) + "</option>").join("") +
    "</select></label>";
  if (type === "checkbox") return '<label class="checkbox-field"><input type="checkbox" name="' + key + '" ' + (value === true ? "checked" : "") + "> " + escapeHtml(label) + "</label>";
  if (type === "textarea" || type === "list") return '<label class="' + cls + '">' + escapeHtml(label) + '<textarea name="' + key + '" rows="3">' + escapeHtml(value) + "</textarea>" + (type === "list" ? "<small>Каждое значение с новой строки</small>" : "") + "</label>";
  return '<label>' + escapeHtml(label) + '<input name="' + key + '" type="' + (type === "number" ? "number" : type === "date" ? "date" : type === "email" ? "email" : "text") + '" value="' + escapeHtml(value) + '"></label>';
}

function openRecordEditor(module, id = null) {
  const def = moduleDefinitions[module];
  if (!def) return;
  const records = getCollection(module);
  const recordsBeforeEdit = records.slice();
  const existing = id == null ? {} : records.find(record => String(getRecordId(module, record)) === String(id));
  const record = existing || {};
  const body = '<div class="editor-panel"><div class="editor-heading"><h2>' + (existing ? "Редактировать запись" : "Новая запись") + '</h2><button type="button" class="editor-close" data-action="close-editor">×</button></div>' +
    '<form id="record-editor-form" data-module="' + module + '" data-id="' + escapeHtml(id || "") + '"><div class="editor-grid">' +
    def.fields.map(field => renderField(field, record)).join("") +
    '</div><div class="workspace-form-actions"><button type="button" class="site-btn site-btn-light" data-action="close-editor">Отмена</button><button class="site-btn site-btn-primary" type="submit">Сохранить запись</button></div></form></div>';
  $("#editor-modal").innerHTML = body;
  $("#editor-modal").classList.add("open");
  $("#editor-modal").setAttribute("aria-hidden", "false");
  $("#record-editor-form").addEventListener("submit", event => {
    event.preventDefault();
    const form = event.currentTarget;
    const formData = new FormData(form);
    const item = { ...record };
    for (const field of def.fields) {
      const key = field[0];
      if (field[2] === "checkbox") item[key] = form.elements[key].checked;
      else if (field[2] === "number") item[key] = formData.get(key) === "" ? 0 : Number(formData.get(key));
      else if (field[2] === "list") item[key] = String(formData.get(key) || "").split(/\n|,/).map(value => value.trim()).filter(Boolean);
      else item[key] = String(formData.get(key) || "").trim();
    }
    if (!existing) item[def.idField] = uid(module);
    item.updated_at = new Date().toISOString();
    if (existing) {
      const index = records.indexOf(existing);
      records[index] = item;
    } else {
      records.push(item);
    }
    const persisted = saveState();
    if (!persisted) state[def.collection] = recordsBeforeEdit;
    closeEditor();
    renderWorkspace(module);
    showToast(persisted ? "Запись сохранена" : "Изменение не сохранено в браузере. Проверьте доступное место.");
  });
}

function closeEditor() {
  const modal = $("#editor-modal");
  if (modal) {
    modal.classList.remove("open");
    modal.setAttribute("aria-hidden", "true");
    modal.innerHTML = "";
  }
}

function exportBackup() {
  const blob = new Blob([safeJson(state)], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = "voin-sveta-workspace-backup.json";
  anchor.click();
  URL.revokeObjectURL(url);
  showToast("Резервная копия выгружена");
}

function importBackup(file) {
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed || typeof parsed !== "object" || !Array.isArray(parsed.products)) throw new Error("Unexpected backup");
      const previousState = state;
      state = { ...loadState(), ...parsed, settings: { ...defaults.settings, ...(parsed.settings || {}) } };
      if (!saveState()) {
        state = previousState;
        navigate();
        return;
      }
      navigate();
      showToast("Резервная копия импортирована");
    } catch (error) {
      showToast("Файл не похож на резервную копию этого приложения");
    }
  };
  reader.readAsText(file);
}

async function submitLead(form) {
  if (form.dataset.submitting === "true") return;
  const runtime = window.SCHOOL_RUNTIME_CONFIG || {};
  if (runtime.publicLeadIntakeEnabled !== true || !String(runtime.publicLeadConsentVersion || "").trim()) {
    showToast("Приём заявок через сайт временно отключён.");
    return;
  }
  const data = new FormData(form);
  const payload = {
    contact_name: String(data.get("name") || "").trim(),
    phone: String(data.get("phone") || "").trim(),
    product_id: String(data.get("product_id") || form.dataset.product || "P1"),
    audience: String(data.get("audience") || ""),
    consent_accepted: data.get("consent_accepted") === "true",
    consent_version: String(runtime.publicLeadConsentVersion || ""),
    ...(String(data.get("booking_date") || "").trim() ? { booking_date: String(data.get("booking_date")).trim() } : {}),
    ...(String(data.get("booking_time") || "").trim() ? { booking_time: String(data.get("booking_time")).trim() } : {}),
    message: String(data.get("message") || ""),
    utm_source: routeQuery().get("utm_source") || new URLSearchParams(location.search).get("utm_source") || "",
    utm_medium: routeQuery().get("utm_medium") || new URLSearchParams(location.search).get("utm_medium") || "",
    utm_campaign: routeQuery().get("utm_campaign") || new URLSearchParams(location.search).get("utm_campaign") || "",
    utm_content: routeQuery().get("utm_content") || new URLSearchParams(location.search).get("utm_content") || "",
    utm_term: routeQuery().get("utm_term") || new URLSearchParams(location.search).get("utm_term") || "",
    landing_path: (location.hash.split("?")[0] || "#/home").slice(0, 300)
  };
  if (!payload.contact_name || !payload.phone) {
    showToast("Заполните имя и телефон");
    return;
  }

  if (dataAdapter.isServerMode) {
    form.dataset.submitting = "true";
    const submitButton = form.querySelector('[type="submit"]');
    if (submitButton) submitButton.disabled = true;
    form.dataset.idempotencyKey ||= uuid();
    try {
      const result = await dataAdapter.submitPublicLead(payload, form.dataset.idempotencyKey);
      delete form.dataset.idempotencyKey;
      form.reset();
      showToast(result.booking_created ? "Заявка и запрос на запись приняты сервером." : "Заявка принята сервером.");
    } catch {
      showToast("Сервер не подтвердил заявку. Данные не сохранены; повторите отправку.");
    } finally {
      form.dataset.submitting = "false";
      if (submitButton) submitButton.disabled = false;
    }
    return;
  }

  const createdAt = new Date().toISOString();
  const demoPayload = {
    ...payload,
    lead_id: uuid(),
    stage: "new",
    source_channel: "website",
    guardian_contact_required: ["Для ребёнка", "Для семьи"].includes(payload.audience),
    created_at: createdAt,
    updated_at: createdAt
  };
  const leadsBefore = state.leads.slice();
  const bookingsBefore = state.bookings.slice();
  state.leads.push(demoPayload);
  if (demoPayload.booking_date || demoPayload.booking_time) {
    state.bookings.push({
      booking_id: uid("booking"),
      lead_id: demoPayload.lead_id,
      name: demoPayload.contact_name,
      phone: demoPayload.phone,
      product_id: demoPayload.product_id,
      booking_date: demoPayload.booking_date,
      booking_time: demoPayload.booking_time,
      status: "new",
      notes: demoPayload.message
    });
  }
  const locallySaved = saveState();
  if (!locallySaved) {
    state.leads = leadsBefore;
    state.bookings = bookingsBefore;
  }

  showToast(locallySaved
    ? "Заявка сохранена только в демонстрационном браузере. Открываем письмо."
    : "Локальное сохранение недоступно. Можно отправить обращение письмом.");
  const subject = encodeURIComponent("Обращение в школу «Воин Света» — " + demoPayload.product_id);
  const body = encodeURIComponent(
    "Имя: " + demoPayload.contact_name + "\nТелефон: " + demoPayload.phone + "\nНаправление: " + demoPayload.product_id +
    "\nДля кого: " + demoPayload.audience + "\nКомментарий: " + demoPayload.message
  );  location.href = "mailto:" + encodeURIComponent(state.settings.email) + "?subject=" + subject + "&body=" + body;
  form.reset();
}

function navigate() {
  const route = currentRoute();
  const workspaceRoute = route.startsWith("workspace/") ? route.split("/")[1] : route === "workspace" ? "dashboard" : null;
  if (workspaceRoute) setPrivateRouteMetadata();
  if (workspaceRoute && dataAdapter.isServerMode) {
    mountServerWorkspace($("#app"), runtimeConfig);
    document.title = "Защищённое рабочее пространство — Воин Света";
    return;
  }
  if (workspaceRoute) renderWorkspace(workspaceRoute);
  else renderPublic(route);
}

document.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  if (!button) {
    if (event.target.id === "editor-modal") closeEditor();
    return;
  }
  const action = button.dataset.action;
  if (action === "menu") $("#site-links")?.classList.toggle("open");
  if (action === "ws-menu") $("#workspace-shell")?.classList.toggle("sidebar-open");
  if (action === "new-record") openRecordEditor(button.dataset.module);
  if (action === "edit-record") openRecordEditor(button.dataset.module, button.dataset.id);
  if (action === "delete-record") {
    const module = button.dataset.module;
    const def = moduleDefinitions[module];
    if (!def) return;
    const records = getCollection(module);
    const record = records.find(item => String(getRecordId(module, item)) === String(button.dataset.id));
    if (record && confirm("Удалить эту запись?")) {
      state[def.collection] = records.filter(item => item !== record);
      const persisted = saveState();
      if (!persisted) state[def.collection] = records;
      renderWorkspace(module);
      showToast(persisted ? "Запись удалена" : "Удаление не сохранено. Записи восстановлены.");
    }
  }
  if (action === "close-editor") closeEditor();
  if (action === "export") exportBackup();
  if (action === "import") $("#import-file")?.click();
  if (action === "reset") {
    if (confirm("Восстановить начальные наборы данных BD? Все локальные изменения будут удалены.")) {
      dataAdapter.clearLocalState(STORAGE_KEY);
      state = loadState();
      navigate();
      showToast("Начальная база восстановлена");
    }
  }
  if (action === "lightbox") {
    $("#editor-modal").innerHTML = '<div class="lightbox-panel"><button class="editor-close" data-action="close-editor">×</button><img src="' +
      escapeHtml(button.dataset.image) + '" alt="Фото школы"></div>';
    $("#editor-modal").classList.add("open");
    $("#editor-modal").setAttribute("aria-hidden", "false");
  }
});

document.addEventListener("submit", event => {
  const form = event.target;
  if (form.matches(".public-lead-form")) {
    event.preventDefault();
    submitLead(form);
  }
  if (form.id === "settings-form") {
    event.preventDefault();
    const formData = new FormData(form);
    const previousSettings = { ...state.settings };
    state.settings = { ...state.settings, ...Object.fromEntries(formData.entries()) };
    const persisted = saveState();
    if (!persisted) state.settings = previousSettings;
    showToast(persisted ? "Настройки сохранены" : "Настройки не сохранены в браузере.");
  }
});

document.addEventListener("input", event => {
  if (event.target.id !== "module-search") return;
  const route = currentRoute().split("/")[1];
  const def = moduleDefinitions[route];
  if (!def) return;
  const term = event.target.value.toLocaleLowerCase("ru");
  const filtered = getCollection(route).filter(record =>
    JSON.stringify(record).toLocaleLowerCase("ru").includes(term)
  );
  $("#module-table").innerHTML = renderTable(route, filtered);
});

document.addEventListener("change", event => {
  if (event.target.id === "role-select") {
    const previousRole = state.settings.role;
    state.settings.role = event.target.value;
    const persisted = saveState();
    if (!persisted) state.settings.role = previousRole;
    if (persisted && ["parent","student","trainer"].includes(event.target.value)) location.hash = "#/workspace/portal";
    else if (persisted && currentRoute().startsWith("workspace/portal")) location.hash = "#/workspace/dashboard";
    else navigate();
    showToast(persisted ? "Режим интерфейса изменён. Это не заменяет серверную авторизацию." : "Режим не сохранён в браузере.");
  }
  if (event.target.id === "portal-student-select") {
    const previousStudentId = state.settings.portalStudentId;
    state.settings.portalStudentId = event.target.value;
    const persisted = saveState();
    if (!persisted) state.settings.portalStudentId = previousStudentId;
    renderWorkspace("portal");
    if (!persisted) showToast("Выбор не сохранён в браузере.");
  }
  if (event.target.id === "import-file" && event.target.files && event.target.files[0]) {
    importBackup(event.target.files[0]);
    event.target.value = "";
  }
});

window.addEventListener("hashchange", navigate);

async function init() {
  seed = await loadSeedData();
  state = loadState();
  if (!location.hash) location.hash = "#/home";
  if (!$("#app")) return;
  navigate();
}
init().catch(error => {
  console.error(error);
  $("#app").innerHTML = '<main class="fatal-error"><h1>Не удалось открыть сайт</h1><p>Проверьте подключение к данным и перезагрузите страницу.</p></main>';
});
