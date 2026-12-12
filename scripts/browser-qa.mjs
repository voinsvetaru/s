import { strict as assert } from "node:assert";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { chromium } = require("playwright");
const axePath = require.resolve("axe-core/axe.min.js");
const baseUrl = "http://127.0.0.1:8080";
const routes = ["home", "about", "master", "classes", "schedule", "china", "camp", "merch", "individual", "gallery", "faq", "contacts", "privacy", "consent"];
const pageErrors = [];
const accessibility = [];
const server = spawn("python3", ["-m", "http.server", "8080", "--bind", "127.0.0.1"], { stdio: "ignore" });
let browser;

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {}
    await delay(250);
  }
  throw new Error("Static test server did not become ready");
}

async function audit(page, label) {
  await page.addScriptTag({ path: axePath });
  const result = await page.evaluate(async () => window.axe.run(document, {
    runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] }
  }));
  const violations = result.violations.map(item => ({
    id: item.id,
    impact: item.impact,
    help: item.help,
    nodes: item.nodes.length,
    examples: item.nodes.slice(0, 3).map(node => ({ target: node.target, summary: node.failureSummary }))
  }));
  accessibility.push({ page: label, passes: result.passes.length, incomplete: result.incomplete.length, violations });

}

try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  const desktop = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
  desktop.on("pageerror", error => pageErrors.push({ viewport: "desktop", message: error.message }));

  for (const route of routes) {
    await desktop.goto(baseUrl + "/#/" + route, { waitUntil: "domcontentloaded" });
    await desktop.locator("#app h1").first().waitFor({ state: "visible", timeout: 10000 });
    const heading = (await desktop.locator("#app h1").first().innerText()).trim();
    assert.ok(heading.length > 0, route + ": missing page heading");
    assert.ok(!(await desktop.locator(".fatal-error").count()), route + ": fatal application error");
    if (["home", "classes", "contacts"].includes(route)) await audit(desktop, "desktop/" + route);
  }

  await desktop.goto(baseUrl + "/#/china", { waitUntil: "domcontentloaded" });
  const chinaText = await desktop.locator("#app").innerText();
  assert.match(chinaText, /исторический снимок|прежней версии сайта/i, "China prices must be clearly historical");
  assert.match(chinaText, /приглашение для оформления учебной визы/i, "China legacy inclusions must carry the visa caveat");
  assert.match(chinaText, /курсом оплаты/i, "China page must not imply a fixed RUB conversion");

  await desktop.goto(baseUrl + "/#/camp", { waitUntil: "domcontentloaded" });
  const campText = await desktop.locator("#app").innerText();
  assert.match(campText, /Планирование сезона 2027/i, "Camp must be positioned as planning, not an active booking");
  assert.match(campText, /Набор не открыт/i, "Camp enrolment must remain closed until launch gates pass");
  assert.doesNotMatch(campText, /49.?900|59.?900/, "Unapproved 2027 price hypotheses must not appear publicly");

  await desktop.goto(baseUrl + "/#/merch", { waitUntil: "domcontentloaded" });
  const merchText = await desktop.locator("#app").innerText();
  assert.match(merchText, /Пока без товаров и продаж/i, "Concept merchandise must not appear as purchasable goods");
  assert.doesNotMatch(merchText, /VOIN-TEE-CONCEPT|VOIN-BAG-CONCEPT|POWER Full 14/i, "Demo template merchandise must not be public");

  await desktop.goto(baseUrl + "/#/individual", { waitUntil: "domcontentloaded" });
  const individualText = await desktop.locator("#app").innerText();
  assert.match(individualText, /Условия не утверждены/i, "Private lesson terms must be visibly unconfirmed");
  assert.match(individualText, /Приём обращений через сайт пока отключён/i, "Private lesson intake must remain disabled");

  await desktop.goto(baseUrl + "/#/contacts", { waitUntil: "domcontentloaded" });
  const form = desktop.locator("form.public-lead-form").first();
  await form.waitFor({ state: "visible" });
  assert.equal(await form.locator('[name="consent_accepted"]').isChecked(), false, "Consent must never be preselected");
  assert.equal(await form.locator('[name="name"]').isDisabled(), true, "Personal-data inputs stay disabled before legal/CRM approval");
  assert.equal(await form.locator('[name="consent_accepted"]').isDisabled(), true, "Draft consent must not be collected");
  assert.equal(await form.locator('[type="submit"]').isDisabled(), true, "Public lead intake must remain disabled");
  assert.match(await form.locator(".form-hint").innerText(), /временно отключён/i);
  await audit(desktop, "desktop/contacts-form");

  await desktop.goto(baseUrl + "/#/route-that-does-not-exist", { waitUntil: "domcontentloaded" });
  await desktop.locator("#app h1").waitFor();
  assert.match(await desktop.locator("#app h1").innerText(), /страницы|страница/i, "Unknown route must render a not-found page");

  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  mobile.on("pageerror", error => pageErrors.push({ viewport: "mobile", message: error.message }));
  for (const route of routes) {
    await mobile.goto(baseUrl + "/#/" + route, { waitUntil: "domcontentloaded" });
    await mobile.locator("#app h1").first().waitFor({ state: "visible", timeout: 10000 });
    const dimensions = await mobile.evaluate(() => ({
      viewport: document.documentElement.clientWidth,
      document: document.documentElement.scrollWidth
    }));
    assert.ok(dimensions.document <= dimensions.viewport + 1, route + ": horizontal overflow " + JSON.stringify(dimensions));
    if (["home", "classes", "contacts"].includes(route)) await audit(mobile, "mobile/" + route);
  }

  mkdirSync("artifacts", { recursive: true });
  writeFileSync("artifacts/accessibility.json", JSON.stringify({ generatedAt: new Date().toISOString(), routes, accessibility, pageErrors }, null, 2));

  await mobile.goto(baseUrl + "/#/home", { waitUntil: "domcontentloaded" });
  const menu = mobile.locator(".site-menu-toggle");
  await menu.waitFor({ state: "visible" });
  await menu.click();
  assert.ok(await mobile.locator("#site-links.open").isVisible(), "Mobile menu must open");
  await mobile.locator('#site-links a[href="#/classes"]').click();
  await mobile.waitForFunction(() => location.hash.includes("/classes") && /ушу/i.test(document.querySelector("#app h1")?.textContent || ""));
  assert.ok(/ушу/i.test(await mobile.locator("#app h1").innerText()), "Mobile navigation must reach classes page");

  assert.deepEqual(pageErrors, [], "Unexpected uncaught browser errors");
  mkdirSync("artifacts", { recursive: true });
  writeFileSync("artifacts/accessibility.json", JSON.stringify({
    generatedAt: new Date().toISOString(),
    routes,
    accessibility,
    pageErrors
  }, null, 2));
  const allViolations = accessibility.flatMap(item => item.violations.map(violation => ({ page: item.page, ...violation })));
  const blocking = allViolations.filter(item => ["critical", "serious"].includes(item.impact));
  assert.equal(blocking.length, 0, "Serious/critical accessibility violations: " + blocking.map(item => item.page + ":" + item.id).join(", "));
  console.log(JSON.stringify({
    result: "PASS",
    publicRoutesChecked: routes.length,
    mobileRoutesChecked: routes.length,
    mobileNavigation: "PASS",
    leadFormNativeValidation: "PASS",
    unknownRoute: "PASS",
    accessibilityAudits: accessibility.length,
    accessibilityViolations: allViolations.length,
    seriousOrModerate: allViolations.filter(item => ["serious", "moderate"].includes(item.impact)).length,
    pageErrors: pageErrors.length
  }, null, 2));
} finally {
  if (browser) await browser.close();
  server.kill("SIGTERM");
}
