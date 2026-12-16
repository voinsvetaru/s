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

async function runMembershipPortalChecks(browser, role) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
  const membershipId = "11111111-1111-4111-8111-111111111111";
  const expiredMembershipId = "22222222-2222-4222-8222-222222222222";
  const pupilId = "33333333-3333-4333-8333-333333333333";
  const groupId = "44444444-4444-4444-8444-444444444444";
  const ledgerEntryId = "55555555-5555-4555-8555-555555555555";
  let signedIn = false;
  let membershipStatus = "active";
  let ledgerEntries = role === "owner" ? [{
    ledger_entry_id: ledgerEntryId, membership_id: membershipId, pupil_id: pupilId,
    entry_type: "charge", amount_minor: 5000, currency: "RUB",
    effective_at: "2026-12-14T10:00:00Z", description: "Synthetic ledger QA", reverses_entry_id: null
  }] : [];
  const lifecycleRequests = [];
  const reversalRequests = [];
  const apiPaths = [];
  const membership = (id, status, effectiveStatus) => ({
    group_membership_id: id, pupil_id: pupilId, group_id: groupId,
    display_name: "Синтетический ученик", group_name: "Тестовая группа",
    status, effective_status: effectiveStatus, starts_on: "2026-12-01", ends_on: "2027-01-31"
  });

  await page.route("**/assets/js/runtime-config.js", route => route.fulfill({
    status: 200, contentType: "application/javascript",
    body: 'window.SCHOOL_RUNTIME_CONFIG = Object.freeze({ mode: "server", apiBaseUrl: "" });'
  }));
  await page.route("**/api/**", async route => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    apiPaths.push(path);
    const method = request.method();
    const json = (status, body) => route.fulfill({
      status, contentType: "application/json", body: JSON.stringify(body)
    });

    if (path === "/api/auth/sign-in/email" && method === "POST") {
      signedIn = true;
      return json(200, { user: { id: "synthetic-user", email: "qa@example.invalid" } });
    }
    if (path === "/api/v1/me") {
      if (!signedIn) return json(401, { error: { code: "UNAUTHENTICATED" } });
      return json(200, {
        user: { name: "Synthetic QA", email: "qa@example.invalid" },
        roles: role === "owner" ? ["owner"] : ["parent"],
        capabilities: { can_manage_leads: role === "owner" }
      });
    }
    if (path === "/api/v1/admin/group-memberships/" + membershipId && method === "PATCH") {
      const payload = request.postDataJSON();
      lifecycleRequests.push(payload);
      membershipStatus = payload.status;
      return json(200, { item: membership(membershipId, membershipStatus, membershipStatus) });
    }
    if (path === "/api/v1/admin/group-memberships" && method === "POST") {
      return json(409, { error: {
        code: "MEMBERSHIP_ALREADY_CURRENT",
        message: "Для этого ученика в группе уже есть активный или приостановленный абонемент."
      } });
    }
    if (path === "/api/v1/admin/leads") return json(200, { items: [] });
    if (path === "/api/v1/me/group-memberships") {
      return json(200, { items: role === "owner"
        ? [membership(membershipId, membershipStatus, membershipStatus), membership(expiredMembershipId, "active", "expired")]
        : [membership(membershipId, "active", "active")] });
    }
    if (path === "/api/v1/me/group-memberships/" + membershipId + "/events") {
      return json(200, { items: [{
        event_type: "paused", created_at: "2026-12-14T10:00:00Z",
        reason: "SENSITIVE_REASON_SHOULD_NOT_RENDER",
        actor_user_id: "SENSITIVE_ACTOR_SHOULD_NOT_RENDER",
        request_id: "SENSITIVE_REQUEST_SHOULD_NOT_RENDER"
      }] });
    }
    if (path === "/api/v1/me/membership-ledger") return json(200, { items: ledgerEntries });
    if (path === "/api/v1/admin/membership-ledger-entries/" + ledgerEntryId + "/reverse" && method === "POST") {
      const payload = request.postDataJSON();
      reversalRequests.push(payload);
      const existing = ledgerEntries.find((entry) => entry.reverses_entry_id === ledgerEntryId);
      if (existing) return json(200, { item: existing, duplicate: true });
      const reversal = {
        ledger_entry_id: "66666666-6666-4666-8666-666666666666",
        membership_id: membershipId, pupil_id: pupilId, entry_type: "reversal",
        amount_minor: 5000, currency: "RUB", effective_at: payload.effective_at,
        description: "Компенсирующая запись", reverses_entry_id: ledgerEntryId
      };
      ledgerEntries = [reversal, ...ledgerEntries];
      return json(201, { item: reversal, duplicate: false });
    }
    if (path === "/api/v1/admin/membership-ledger/reconciliation") {
      return json(200, {
        balance_note: "PROVISIONAL ONLY: currencies remain separate; no conversion.",
        items: [{
          group_membership_id: membershipId, display_name: "Синтетический ученик",
          group_name: "Тестовая группа", effective_status: membershipStatus,
          currency: "RUB", entry_count: 2, charges_minor: 15000,
          payments_minor: 2500, credits_minor: 0, refunds_minor: 0,
          adjustments_minor: 0, unclassified_adjustments_minor: 0,
          unclassified_adjustment_count: 0, reversal_effect_minor: 0,
          candidate_balance_minor: 12500, needs_review: false
        }]
      });
    }
    if (path === "/api/v1/me/pupils") return json(200, { items: [{ pupil_id: pupilId, display_name: "Синтетический ученик" }] });
    if (path === "/api/v1/me/groups") return json(200, { items: [{ group_id: groupId, group_name: "Тестовая группа" }] });
    return json(200, { items: [] });
  });

  await page.goto(baseUrl + "/#/workspace/portal", { waitUntil: "domcontentloaded" });
  await page.locator("#server-login-form").waitFor({ state: "visible" });
  await page.locator("#server-login-email").fill("qa@example.invalid");
  await page.locator("#server-login-password").fill("Synthetic-Only-Password-123!");
  await page.locator("#server-login-form button[type=submit]").click();

  if (role === "parent") {
    await page.getByText("История абонементов", { exact: true }).waitFor({ state: "visible" });
    const content = await page.locator("#server-workspace-content").innerText();
    assert.match(content, /История изменений абонементов/);
    assert.match(content, /Приостановлен/);
    assert.doesNotMatch(content, /SENSITIVE_REASON_SHOULD_NOT_RENDER|SENSITIVE_ACTOR_SHOULD_NOT_RENDER|SENSITIVE_REQUEST_SHOULD_NOT_RENDER/);
  } else {
    await page.getByText("Жизненный цикл абонементов", { exact: true }).waitFor({ state: "visible" });
    await page.getByText("Сверка по абонементам", { exact: true }).waitFor({ state: "visible" });
    assert.ok(await page.locator('[data-membership-id="' + expiredMembershipId + '"][data-membership-action="renew"]').count() === 1);
    assert.equal(await page.locator('[data-membership-id="' + expiredMembershipId + '"][data-membership-action="pause"]').count(), 0);
    page.on("dialog", dialog => dialog.accept("Synthetic lifecycle QA"));
    await page.locator('[data-membership-id="' + membershipId + '"][data-membership-action="pause"]').click();
    await page.waitForFunction((id) => document.querySelector('[data-membership-id="' + id + '"][data-membership-action="resume"]') !== null, membershipId);
    assert.equal(lifecycleRequests.length, 1);
    assert.equal(lifecycleRequests[0].status, "paused");
    assert.equal(lifecycleRequests[0].reason, "Synthetic lifecycle QA");
    assert.equal(await page.locator(".server-membership-lifecycle").count(), 1, "Lifecycle refresh must replace, not duplicate, admin panels");
    await page.getByText("Сверка по абонементам", { exact: true }).waitFor({ state: "visible" });
    await page.getByText("Корректировки без классификации", { exact: true }).waitFor({ state: "visible" });
    const contentText = await page.locator("#server-workspace-content").innerText();
    assert.ok(contentText.includes("Сверка по абонементам"), "Reconciliation panel missing after lifecycle refresh; status: " + await page.locator("#server-workspace-message").innerText() + "; API paths: " + apiPaths.join(", "));
    assert.match(contentText, /12500/);
    const reverseButton = page.locator('[data-ledger-reverse="' + ledgerEntryId + '"]');
    await reverseButton.click();
    await page.waitForFunction((id) => {
      const button = document.querySelector('[data-ledger-reverse="' + id + '"]');
      return button && button.disabled && button.textContent.includes("Уже сторнировано");
    }, ledgerEntryId);
    assert.equal(reversalRequests.length, 1);
    assert.match(reversalRequests[0].idempotency_key, /^[0-9a-f-]{36}$/i);
    assert.match(reversalRequests[0].effective_at, /^\d{4}-\d{2}-\d{2}T/);
    const membershipForm = page.locator('form[data-admin-school-action="membership"]');
    await membershipForm.locator('select[name="group_id"]').selectOption(groupId);
    await membershipForm.locator('select[name="pupil_id"]').selectOption(pupilId);
    await membershipForm.locator('button[type="submit"]').click();
    await page.waitForFunction(() => document.querySelector("#server-workspace-message")?.textContent.includes("уже есть активный"));
    assert.match(await page.locator("#server-workspace-message").innerText(), /уже есть активный или приостановленный абонемент/i);
  }
  await page.close();
  return role + " membership portal: PASS";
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

  // SEO metadata must remain correct while navigating between SPA routes.
  await desktop.goto(baseUrl + "/#/home", { waitUntil: "domcontentloaded" });
  await desktop.locator("#app h1").first().waitFor({ state: "visible" });
  assert.equal(await desktop.locator('meta[name="robots"]').getAttribute("content"), "index,follow");
  assert.equal(await desktop.locator('link[rel="canonical"]').getAttribute("href"), "https://voinsvetaru.github.io/s/");

  await desktop.goto(baseUrl + "/#/schedule", { waitUntil: "domcontentloaded" });
  await desktop.locator("#app h1").first().waitFor({ state: "visible" });
  assert.equal(await desktop.locator('meta[name="robots"]').getAttribute("content"), "noindex,nofollow");
  assert.equal(await desktop.locator('link[rel="canonical"]').count(), 0, "Draft schedule must not have a canonical URL");

  await desktop.goto(baseUrl + "/#/workspace/dashboard", { waitUntil: "domcontentloaded" });
  await desktop.locator("#workspace-shell").waitFor({ state: "visible" });
  assert.equal(await desktop.locator('meta[name="robots"]').getAttribute("content"), "noindex,nofollow");
  assert.equal(await desktop.locator('link[rel="canonical"]').count(), 0, "Workspace must not have a canonical URL");

  await desktop.goto(baseUrl + "/#/home", { waitUntil: "domcontentloaded" });
  await desktop.locator("#app h1").first().waitFor({ state: "visible" });
  assert.equal(await desktop.locator('meta[name="robots"]').getAttribute("content"), "index,follow");
  assert.equal(await desktop.locator('link[rel="canonical"]').getAttribute("href"), "https://voinsvetaru.github.io/s/", "Canonical must be restored after leaving the private workspace");

  await desktop.getByText(/4\s?500\s?₽/i).first().waitFor({ state: "visible" });
  const homeText = await desktop.locator("#app").innerText();
  assert.match(homeText, /4\s?500\s?₽/i, "Home must display owner-confirmed P1 monthly prices");
  assert.doesNotMatch(homeText, /Стоимость уточняется/i, "Confirmed P1 prices must not remain in the pending state");

  await desktop.goto(baseUrl + "/#/classes", { waitUntil: "domcontentloaded" });
  await desktop.getByText(/4\s?500\s?₽/i).first().waitFor({ state: "visible" });
  const classesText = await desktop.locator("#app").innerText();
  assert.match(classesText, /4\s?500\s?₽/i, "Classes page must display owner-confirmed P1 prices");
  assert.match(classesText, /Рекинцо, д\. 32, стр\. 5/i, "Confirmed Solnechnogorsk venue must render");
  assert.match(classesText, /Сургутский проезд, д\. 1, корп\. 1/i, "Confirmed Goluboe venue must render");
  assert.match(classesText, /Вторник, Среда, Четверг, Пятница/i, "Confirmed general schedule must render");
  assert.match(classesText, /15:00|17:00/i, "Confirmed start times must render");
  assert.doesNotMatch(classesText, /Площадка и время уточняются/i, "Confirmed schedule must not remain in the pending state");

  await desktop.goto(baseUrl + "/#/schedule", { waitUntil: "domcontentloaded" });
  const scheduleText = await desktop.locator("#app").innerText();
  assert.match(scheduleText, /Рекинцо, д\. 32, стр\. 5/i, "Confirmed Solnechnogorsk venue must render on schedule page");
  assert.match(scheduleText, /Сургутский проезд, д\. 1, корп\. 1/i, "Confirmed Goluboe venue must render on schedule page");
  assert.match(scheduleText, /Понедельник, Четверг/i, "Confirmed Goluboe schedule must render");
  assert.doesNotMatch(scheduleText, /Площадка и время уточняются/i, "Confirmed schedule must not remain in the pending state");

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

  const portalResults = [];
  portalResults.push(await runMembershipPortalChecks(browser, "parent"));
  portalResults.push(await runMembershipPortalChecks(browser, "owner"));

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
    serverPortals: portalResults,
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
