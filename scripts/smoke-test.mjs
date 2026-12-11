import { readFileSync, existsSync } from "node:fs";
import { strict as assert } from "node:assert";

const root = new URL("../", import.meta.url);
const readText = path => readFileSync(new URL(path, root), "utf8");
const readJson = path => JSON.parse(readText(path));

const required = [
  "index.html", "assets/css/site.css", "assets/css/workspace.css", "assets/js/app.js", "assets/favicon.svg",
  "data/products.json", "data/pricing-options.json", "data/schedule-groups.json", "data/bookings.json",
  "data/trainers.json", "data/faq.json", "data/training-programs.json",
  "data/seo-pages.json", "data/content-plan.json", "data/analytics-event-catalog.json",
  "data/media-assets.json", "data/seed-manifest.json",
  "assets/media-gallery.json", "package.json"
];
for (const path of required) assert.ok(existsSync(new URL(path, root)), "Missing file: " + path);

const products = readJson("data/products.json");
const prices = readJson("data/pricing-options.json");
const schedules = readJson("data/schedule-groups.json");
const faq = readJson("data/faq.json");
const programs = readJson("data/training-programs.json");
const seo = readJson("data/seo-pages.json");
const content = readJson("data/content-plan.json");
const events = readJson("data/analytics-event-catalog.json");
const mediaAssets = readJson("data/media-assets.json");
const seedManifest = readJson("data/seed-manifest.json");

assert.equal(products.length, 5, "Expected five products");
assert.deepEqual(products.map(row => row.product_id).sort(), ["P1","P2","P3","P4","P5"]);
assert.ok(prices.some(row => row.price_id === "p1-weapons-monthly-current" && row.amount === 4500 && row.currency === "RUB"));
assert.ok(prices.some(row => row.price_id === "p2-14d-current" && row.amount === 3600 && row.currency === "CNY"));
assert.equal(schedules.length, 2);
assert.equal(faq.length, 11);
assert.ok(programs.length >= 5 && seo.length >= 10 && content.length >= 10 && events.length >= 10);
assert.ok(Array.isArray(mediaAssets), "Media-assets seed must remain an array; its row count may grow");
assert.equal(seedManifest.source.repository, "voinsvetaru/BD");
assert.match(seedManifest.source.commit, /^[0-9a-f]{40}$/);
assert.equal(seedManifest.files.length, 10);
assert.equal(new Set(seedManifest.files.map(item => item.path)).size, 10);
const seoRoutePages = seo.filter(page => page.hash_route);
assert.equal(seoRoutePages.length, 12);
assert.equal(new Set(seoRoutePages.map(page => page.hash_route)).size, 12);
assert.ok(seo.some(page => page.page_id === "master" && page.hash_route === "#/master"));
assert.ok(!seo.some(page => ["privacy","offer"].includes(page.page_id) && page.hash_route));
assert.ok(readText("assets/js/app.js").includes("e7234933-0480-488a-aa7a-039065d6c4b2.jpg"), "The duilian card must point to the source image");

assert.ok(![products, prices, schedules, readJson("data/trainers.json"), faq, programs, seo, content, events, mediaAssets].some(rows => JSON.stringify(rows).includes("BZ/blob/main/yan_chen_shaolin_site_knowledge_base.md")), "Source links must not point to the stale BZ main branch");

const productIds = new Set(products.map(row => row.product_id));
for (const row of prices) assert.ok(productIds.has(row.product_id), "Orphan price: " + row.price_id);
for (const row of programs) assert.ok(productIds.has(row.product_id), "Orphan program: " + row.program_id);
for (const row of content) assert.ok(productIds.has(row.product_id), "Orphan content: " + row.content_id);

const app = readText("assets/js/app.js");
for (const token of [
  "function renderHome", "function renderClasses", "function renderChina", "function renderCamp",
  "function renderGallery", "function renderMaster", "function renderWorkspace", "function renderPortal", "function openRecordEditor",
  "function submitLead", "function exportBackup", "function importBackup", "localStorage",
  'workspace/','/api/leads','data-action="delete-record"'
]) assert.ok(app.includes(token), "Application feature missing: " + token);


assert.ok(app.includes('state.trainingPrograms.filter(p => p.product_id === "P1" && p.status === "approved")'), "Public P1 programme list must contain only approved items");
assert.ok(app.includes("АРХИВНЫЙ ПРАЙС ПРЕЖНЕЙ ВЕРСИИ САЙТА"), "P2 legacy price disclaimer must be present");
assert.ok(app.includes('page.hash_route === "#/" + route'), "SEO registry must map SPA routes");
assert.ok(app.includes('setMetaTag("name", "robots"'), "SEO route logic must update robots meta");

const html = readText("index.html");


assert.ok(app.includes("lead_id: uuid()"), "Lead identifier must be a UUID for the BD lead schema");
assert.ok(app.includes("contact_name: String(data.get(\"name\")"), "Lead payload must use schema property contact_name");
assert.ok(app.includes('source_channel: "website"'), "Lead payload must use schema property source_channel");
assert.ok(app.includes("updated_at: createdAt"), "Lead payload must include updated_at");
assert.ok(app.includes('{ booking_date: String(data.get("booking_date")).trim() }'), "Non-empty booking date must be passed to lead API");
assert.ok(app.includes('{ booking_time: String(data.get("booking_time")).trim() }'), "Non-empty booking time must be passed to lead API");
assert.ok(app.includes('state.faq.filter(item => item.public_status === "published")'), "Public FAQ must not render draft or archived entries");
assert.ok(!app.includes('lead_id: uid("lead")'), "Legacy non-UUID lead IDs must not be generated");

const homeStart = app.indexOf("function renderHome()");
const masterStart = app.indexOf("function renderMaster()");
assert.ok(homeStart >= 0 && masterStart > homeStart, "Home renderer must exist");
const homeRenderer = app.slice(homeStart, masterStart);
assert.ok(homeRenderer.includes('productCard("Дуйлянь — парная работа", "Парная практика и согласованность действий.", priceByName("p1-duilian-monthly-current"), "e7234933-0480-488a-aa7a-039065d6c4b2.jpg")'), "Home duilian card must reference the verified source image");
assert.ok(homeRenderer.includes("Цены воспроизводят опубликованный ранее прайс старого сайта"), "Home page must disclose that P1 prices are from the old source site");
assert.equal((html.match(/id="editor-modal"/g) || []).length, 1, "The page must contain exactly one editor modal");
assert.ok(!app.includes('insertAdjacentHTML("afterend", \'<div id="editor-modal"'), "init must not inject a duplicate editor modal");
assert.ok(app.includes('timeZone: "Europe/Moscow"'), "Trainer portal must use the school's timezone");
assert.ok(app.includes("function renderNotFound"), "Unknown public routes must have a not-found page");
assert.ok(app.indexOf("...structuredClone(defaults)") < app.indexOf("bookings: structuredClone(seed.bookings || [])"), "Seed bookings must override empty defaults");

assert.match(html, /<html lang="ru">/);
assert.match(html, /name="description"/);
assert.match(html, /assets\/js\/app.js/);

console.log("PASS: static files, JSON datasets, product references, public pages, workspace CRUD, local storage and lead adapter verified.");
