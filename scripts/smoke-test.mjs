import { readFileSync, existsSync } from "node:fs";
import { strict as assert } from "node:assert";

const root = new URL("../", import.meta.url);
const readText = path => readFileSync(new URL(path, root), "utf8");
const readJson = path => JSON.parse(readText(path));

const required = [
  "index.html", "robots.txt", "sitemap.xml", "assets/css/site.css", "assets/css/workspace.css", "assets/js/app.js", "assets/js/data-adapter.js", "assets/js/runtime-config.js", "assets/js/server-workspace.js", "assets/css/server-workspace.css", "assets/favicon.svg",
  "data/products.json", "data/pricing-options.json", "data/schedule-groups.json", "data/bookings.json",
  "data/trainers.json", "data/faq.json", "data/training-programs.json",
  "data/seo-pages.json", "data/content-plan.json", "data/analytics-event-catalog.json",
  "data/media-assets.json", "data/seed-manifest.json", "backend/package.json", "backend/package-lock.json", "backend/src/server.mjs", "backend/src/auth.mjs", "backend/src/auth-operator.mjs", "backend/src/school-access-routes.mjs", "backend/src/lead-contract.mjs", "backend/src/config.mjs", "backend/src/db.mjs", "backend/src/migrate.mjs", "backend/db/init/001-local-roles.sql", "backend/db/migrations/001-school-leads-and-access.sql", "backend/db/migrations/002-dedicated-operator-rls.sql", "backend/db/migrations/003-family-pupil-group-rls.sql", "backend/db/migrations/004-provisioning-uniqueness.sql", "backend/db/migrations/005-trainer-attendance-audit.sql", "backend/db/migrations/006-student-identity-unique.sql", "backend/db/migrations/007-trainer-attendance-insert.sql", "backend/db/migrations/008-admin-school-create.sql", "backend/db/migrations/009-admin-school-update.sql", "backend/db/migrations/010-admin-account-relationships.sql", "backend/db/migrations/019-auth-context-security-definer.sql", "backend/scripts/provision-school-user.mjs", "backend/test/provision-user.test.mjs", "backend/test/provision-user-postgres.test.mjs", "backend/test/admin-school-crud-postgres.test.mjs", "backend/test/admin-timezone.test.mjs", "backend/test/auth-session-postgres.test.mjs", "backend/test/school-access-routes.test.mjs", "backend/test/postgres-rls.test.mjs", "backend/test/family-group-rls.test.mjs", ".github/workflows/backend-ci.yml",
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
const backendPackage = readJson("backend/package.json");
const backendLock = readJson("backend/package-lock.json");
assert.equal(backendLock.name, backendPackage.name, "Backend lockfile name must match package.json");
assert.equal(backendLock.version, backendPackage.version, "Backend lockfile version must match package.json");
assert.equal(backendLock.lockfileVersion, 3, "Backend lockfile must use npm lockfile v3");
assert.deepEqual(backendLock.packages[""].dependencies, backendPackage.dependencies, "Backend runtime dependencies must match lockfile root metadata");
assert.deepEqual(backendLock.packages[""].devDependencies, backendPackage.devDependencies, "Backend dev dependencies must match lockfile root metadata");
assert.ok(readText("backend/Dockerfile").includes("npm ci --omit=dev"), "Production API image must install locked production dependencies");
assert.ok(readText("backend/Dockerfile").includes("node:26-bookworm-slim@sha256:"), "Production API base image must be pinned by digest");
assert.ok(readText("backend/docker-compose.staging.yml").includes("postgres:17-alpine@sha256:"), "Staging PostgreSQL image must be pinned by digest");
assert.ok(readText(".github/workflows/backend-ci.yml").includes("npm --prefix backend ci"), "Backend CI must use npm ci");
assert.ok(readText(".github/workflows/backend-ci.yml").includes("postgres:17-alpine@sha256:"), "CI PostgreSQL image must be pinned by digest");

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
  "function submitLead", "function exportBackup", "function importBackup", "dataAdapter.isServerMode",
  'workspace/','data-action="delete-record"'
]) assert.ok(app.includes(token), "Application feature missing: " + token);


assert.ok(app.includes('state.trainingPrograms.filter(p => p.product_id === "P1" && p.status === "approved")'), "Public P1 programme list must contain only approved items");
assert.ok(app.includes("АРХИВНЫЙ ПРАЙС ПРЕЖНЕЙ ВЕРСИИ САЙТА"), "P2 legacy price disclaimer must be present");
assert.ok(app.includes('page.hash_route === "#/" + route'), "SEO registry must map SPA routes");
assert.ok(app.includes('setMetaTag("name", "robots"'), "SEO route logic must update robots meta");
assert.ok(app.includes("function setCanonicalUrl(url)"), "SEO route logic must manage canonical URLs on every SPA navigation");
assert.ok(app.includes('setCanonicalUrl(isIndexable && route === "home" ? "https://voinsvetaru.github.io/s/" : null)'), "Only the approved homepage may restore the canonical URL");
assert.ok(app.includes("setCanonicalUrl(null);"), "Private and non-indexable routes must remove canonical URLs");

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
assert.ok(homeRenderer.includes("Владелец подтвердил стоимость месячного абонемента — 4 500 ₽ за каждое из трёх направлений."), "Home page must reflect owner-confirmed P1 pricing");
assert.ok(app.includes("owner_confirmation_required === false"), "P1 prices must render only after explicit owner confirmation");
assert.ok(app.includes("function renderPublicScheduleCards") && app.includes('group.status === "confirmed" && group.owner_confirmation_required === false'), "Public schedule details must render only after confirmation");
assert.ok(app.includes("Площадка и время уточняются"), "Unconfirmed schedule must show a neutral confirmation message");
assert.equal((html.match(/id="editor-modal"/g) || []).length, 1, "The page must contain exactly one editor modal");
assert.ok(!app.includes('insertAdjacentHTML("afterend", \'<div id="editor-modal"'), "init must not inject a duplicate editor modal");
assert.ok(app.includes('timeZone: "Europe/Moscow"'), "Trainer portal must use the school's timezone");
assert.ok(app.includes("function renderNotFound"), "Unknown public routes must have a not-found page");
assert.ok(app.indexOf("...structuredClone(defaults)") < app.indexOf("bookings: structuredClone(seed.bookings || [])"), "Seed bookings must override empty defaults");

assert.match(html, /<html lang="ru">/);
assert.match(html, /name="description"/);
assert.match(html, /name="robots" content="index,follow"/);
assert.match(html, /rel="canonical" href="https:\/\/voinsvetaru\.github\.io\/s\//);
assert.ok(seo.some(page => page.page_id === "home" && page.index_status === "index" && page.content_status === "published"), "Owner-approved homepage must be indexable");
assert.ok(seo.filter(page => page.page_id !== "home").every(page => page.index_status !== "index" || page.content_status !== "published"), "Other routes must remain non-indexable until individually approved");
assert.match(html, /assets\/js\/runtime-config.js/);
assert.match(html, /assets\/js\/app.js/);

const adapter = readText("assets/js/data-adapter.js");
assert.ok(adapter.includes('mode === "server"'), "Server mode must be explicit");
assert.ok(adapter.includes('if (mode === "server") return {};'), "Server mode must not read browser state");
assert.ok(adapter.includes('credentials: "omit"'), "Public lead request must not forward browser cookies");
assert.ok(adapter.includes("/api/v1/public/leads"), "Adapter must use the versioned API");
const serverWorkspace = readText("assets/js/server-workspace.js");
assert.ok(serverWorkspace.includes("/api/auth/sign-in/email"), "Server workspace must use Better Auth email sign-in");
assert.ok(serverWorkspace.includes("/api/v1/me"), "Server workspace must request server identity");
assert.ok(serverWorkspace.includes("/api/v1/admin/leads"), "CRM listing must use the protected API");
assert.ok(serverWorkspace.includes("function renderFamilyPortal"), "Server workspace must render the parent/student portal");
assert.ok(serverWorkspace.includes("function renderTrainerPortal"), "Server workspace must render the trainer portal");
assert.ok(serverWorkspace.includes("function loadAdminSchoolPanel"), "Owner/admin workspace must load school directory forms");
assert.ok(serverWorkspace.includes("function submitAdminSchoolForm"), "Owner/admin workspace must submit typed creation operations");
assert.ok(serverWorkspace.includes("function appendAdminStatusList") && serverWorkspace.includes("data-admin-update-resource"), "Owner/admin workspace must expose status update controls");
assert.ok(serverWorkspace.includes("function appendAdminRevocableList") && serverWorkspace.includes("data-admin-revoke-path"), "Owner/admin workspace must expose relationship revocation controls");
assert.ok(serverWorkspace.includes('appendAdminForm(guardianForm, "Назначить родителя семье"'), "Admin workspace must expose guardian assignment form");
assert.ok(serverWorkspace.includes('appendAdminForm(trainerForm, "Назначить тренера группе"'), "Admin workspace must expose trainer assignment form");
assert.ok(serverWorkspace.includes('appendAdminForm(studentForm, "Связать ученика с учётной записью"'), "Admin workspace must expose student identity assignment form");
assert.ok(serverWorkspace.includes('action === "family-guardian"') && serverWorkspace.includes('action === "trainer-assignment"') && serverWorkspace.includes('action === "student-identity"'), "Admin workspace must submit all account relationship forms");

assert.ok(serverWorkspace.includes("function dateTimeLocalMoscow"), "Admin session editor must render timestamps in Moscow time");
assert.ok(serverWorkspace.includes('name: "starts_on"') && serverWorkspace.includes('name: "ends_on"'), "Admin UI must expose membership date editing");
assert.ok(serverWorkspace.includes('name: "starts_at"') && serverWorkspace.includes('name: "ends_at"') && serverWorkspace.includes('name: "location_label"'), "Admin UI must expose session time and location editing");
assert.ok(serverWorkspace.includes('timeZone: "Europe/Moscow"'), "Admin session edit controls must not depend on browser timezone");
assert.ok(serverWorkspace.includes('requestValue = dateTimeMoscow(rawValue)'), "Admin session edits must submit an explicit Moscow offset");

assert.ok(serverWorkspace.includes("/api/v1/me/family-pupils") && serverWorkspace.includes("/api/v1/me/family-guardians"), "Owner/admin UI must load family relation lists");
assert.ok(serverWorkspace.includes("/api/v1/me/group-trainer-assignments") && serverWorkspace.includes("/api/v1/me/student-identities"), "Owner/admin UI must load trainer and student identity links");

assert.ok(serverWorkspace.includes("/api/v1/me/group-memberships"), "Admin panel must load RLS-scoped group membership rows");
assert.ok(serverWorkspace.includes("История абонементов") && serverWorkspace.includes("История изменений абонементов"), "Family/student portal must expose membership history and lifecycle events");
assert.ok(serverWorkspace.includes("/api/v1/me/group-memberships/") && serverWorkspace.includes("/events"), "Family/student portal must load scoped lifecycle event timelines");
assert.ok(serverWorkspace.includes("function renderMembershipLifecyclePanel"), "Admin workspace must render lifecycle controls for memberships");
assert.ok(serverWorkspace.includes('data-membership-action') && serverWorkspace.includes('"/renew"'), "Admin workspace must expose audited membership actions and renewal");
assert.ok(serverWorkspace.includes('statusByAction = { pause: "paused", resume: "active", complete: "completed", cancel: "cancelled" }'), "Admin lifecycle controls must map only supported transitions");
assert.ok(serverWorkspace.includes("body.error?.message"), "Client must surface safe server-side 4xx conflict messages");

assert.ok(readText("backend/src/school-access-routes.mjs").includes("MEMBERSHIP_ALREADY_CURRENT") && readText("backend/src/school-access-routes.mjs").includes("group_memberships_current_unique_idx"), "Membership uniqueness races must map to a stable 409 conflict");
const membershipRaceTests = readText("backend/test/membership-lifecycle-postgres.test.mjs");
assert.ok(membershipRaceTests.includes("Concurrent attempts to create the same current membership") && membershipRaceTests.includes("concurrent renewal"), "PostgreSQL integration tests must exercise concurrent membership create and renewal");

assert.ok(serverWorkspace.includes("/api/v1/admin/membership-ledger/reconciliation"), "Admin workspace must load per-membership ledger reconciliation");
assert.ok(serverWorkspace.includes("Сверка по абонементам") && serverWorkspace.includes("Кандидатный остаток"), "Admin workspace must display provisional membership reconciliation");
assert.ok(serverWorkspace.includes("без конвертации") || serverWorkspace.includes("без конвертации"), "Reconciliation UI must disclose that currencies are not converted");
assert.ok(serverWorkspace.includes('content.innerHTML = "";') && serverWorkspace.includes("const refreshedLeads = await api(\"/api/v1/admin/leads\")"), "Lifecycle refresh must replace admin panels without duplicating them");
const browserQa = readText("scripts/browser-qa.mjs");
assert.ok(browserQa.includes("runMembershipPortalChecks") && browserQa.includes("SENSITIVE_REASON_SHOULD_NOT_RENDER"), "Browser QA must exercise parent membership history and privacy rendering");
assert.ok(browserQa.includes("Synthetic lifecycle QA") && browserQa.includes("expiredMembershipId"), "Browser QA must exercise admin lifecycle transitions and expired-term action restrictions");
assert.ok(browserQa.includes("уже есть активный или приостановленный абонемент"), "Browser QA must verify that duplicate-membership conflicts are visible to the operator");
const browserWorkflow = readText(".github/workflows/browser-qa.yml");
assert.ok(browserWorkflow.includes("pass-13-membership-concurrency-2026-12-14") && browserWorkflow.includes("pass-12-membership-ui-2026-12-14"), "Browser QA must run for the Pass 13 branch and stacked Pass 12 PR target");
const ledgerRouteSource = readText("backend/src/booking-ledger-routes.mjs");
assert.ok(ledgerRouteSource.includes("sameEffectiveAt") && ledgerRouteSource.includes("expectedExternalReference") && ledgerRouteSource.includes("expectedDescription"), "Ledger idempotency must compare the complete financial payload");
assert.ok(ledgerRouteSource.includes('required: ["idempotency_key", "effective_at"]') && ledgerRouteSource.includes("priorReversal.description !== expectedDescription"), "Reversal idempotency must require and compare the effective timestamp and normalized description");
assert.ok(ledgerRouteSource.includes("membership_ledger_single_reversal_idx") && ledgerRouteSource.includes("membership_ledger_entries_idempotency_key_key") && ledgerRouteSource.includes("IDEMPOTENCY_CONFLICT"), "Reversal races must distinguish duplicate source reversals from reused idempotency keys");
assert.ok(ledgerRouteSource.includes("pg_advisory_xact_lock") && !ledgerRouteSource.includes("FROM school.membership_ledger_entries WHERE ledger_entry_id = $1 FOR UPDATE"), "Append-only ledger reversal must serialize without UPDATE privilege");

const ledgerRaceTests = readText("backend/test/postgres-booking-ledger.test.mjs");
assert.ok(ledgerRaceTests.includes("concurrent identical ledger writes") && ledgerRaceTests.includes("same-source concurrent reversal") && ledgerRaceTests.includes("one idempotency key cannot reverse two different source entries") && ledgerRaceTests.includes("mismatchedReversalTime") && ledgerRaceTests.includes("mismatchedReversalDescription"), "PostgreSQL tests must cover ledger idempotency and reversal concurrency");
assert.ok(serverWorkspace.includes("reversedEntryIds") && serverWorkspace.includes("ledgerReverseKey") && serverWorkspace.includes("ledgerReverseEffectiveAt"), "Ledger UI must disable already reversed rows and reuse idempotency data on retry");
assert.ok(serverWorkspace.includes("unclassified_adjustments_minor") && serverWorkspace.includes("unclassified_adjustment_count") && serverWorkspace.includes("Корректировки без классификации"), "Reconciliation UI must expose gross unclassified adjustment amount and count");
const ledgerProjectionMigration = readText("backend/db/migrations/016-membership-lifecycle-and-ledger-projection.sql");
assert.ok(ledgerProjectionMigration.includes("entry.entry_type = 'reversal' AND original.entry_type = 'charge'") && ledgerProjectionMigration.includes("original.entry_type IN ('payment', 'credit')") && ledgerProjectionMigration.includes("original.entry_type = 'refund'"), "Projection must apply the provisional inverse sign to each classified entry type");
assert.ok(ledgerProjectionMigration.includes("original.entry_type = 'adjustment'") && ledgerProjectionMigration.includes("PROVISIONAL_SIGN_RULES"), "Adjustment reversals must remain explicitly unclassified and provisional");
const ledgerPrivacyMigration = readText("backend/db/migrations/018-ledger-privacy-rls.sql");
assert.ok(ledgerPrivacyMigration.includes("REVOKE SELECT ON school.membership_lifecycle_events FROM school_runtime") && ledgerPrivacyMigration.includes("GRANT SELECT (") , "Lifecycle history must use column-level grants");
assert.ok(ledgerPrivacyMigration.includes("school.get_membership_lifecycle_events") && ledgerPrivacyMigration.includes("THEN e.reason ELSE NULL") && ledgerPrivacyMigration.includes("THEN e.actor_user_id ELSE NULL") && ledgerPrivacyMigration.includes("THEN e.request_id ELSE NULL"), "Non-admin timeline readers must not receive internal lifecycle metadata");
assert.ok(ledgerPrivacyMigration.includes("REVOKE SELECT ON school.membership_ledger_entries FROM school_runtime") && ledgerPrivacyMigration.includes("school.admin_membership_ledger_lookup") && ledgerPrivacyMigration.includes("has_school_role(ARRAY['owner', 'admin']::text[])"), "Ledger internal metadata must be available only through an admin-checked function");
assert.ok(readText("backend/src/school-access-routes.mjs").includes("school.get_membership_lifecycle_events($1)"), "Lifecycle API must use the privacy-filtered database function");
assert.ok(readText("backend/src/booking-ledger-routes.mjs").includes("school.admin_membership_ledger_lookup"), "Admin ledger routes must use the role-checked lookup function");
const reversalIntegrityMigration = readText("backend/db/migrations/017-membership-ledger-reversal-integrity.sql");
assert.ok(reversalIntegrityMigration.includes("membership_ledger_reversal_integrity") && reversalIntegrityMigration.includes("source_entry.entry_type = 'reversal'"), "Database migration must reject reversal-of-reversal");
assert.ok(reversalIntegrityMigration.includes("NEW.membership_id IS DISTINCT FROM source_entry.membership_id") && reversalIntegrityMigration.includes("NEW.pupil_id IS DISTINCT FROM source_entry.pupil_id") && reversalIntegrityMigration.includes("NEW.currency IS DISTINCT FROM source_entry.currency") && reversalIntegrityMigration.includes("NEW.amount_minor IS DISTINCT FROM source_entry.amount_minor"), "Database migration must bind reversal membership, pupil, currency and amount to the source");
assert.ok(readText("backend/test/postgres-booking-ledger.test.mjs").includes("ledger_wrong_membership_pupil") && readText("backend/test/postgres-booking-ledger.test.mjs").includes("ledger_wrong_amount") && readText("backend/test/postgres-booking-ledger.test.mjs").includes("ledger_wrong_currency") && readText("backend/test/postgres-booking-ledger.test.mjs").includes("ledger_reverse_reversal"), "PostgreSQL tests must cover direct invalid reversal inserts");
const projectionIntegrationTests = readText("backend/test/membership-lifecycle-postgres.test.mjs");
assert.ok(projectionIntegrationTests.includes("unclassified_adjustment_count") && projectionIntegrationTests.includes("rubProjection") && projectionIntegrationTests.includes("usdProjection") && projectionIntegrationTests.includes("reverseLedgerEntry"), "PostgreSQL projection tests must cover reversal classes, adjustment review and currency isolation");




const schoolAccessRoutes = readText("backend/src/school-access-routes.mjs");
for (const route of [
  "/api/v1/admin/families/:familyId",
  "/api/v1/admin/pupils/:pupilId",
  "/api/v1/admin/groups/:groupId",
  "/api/v1/admin/group-memberships/:membershipId",
  "/api/v1/admin/group-sessions/:sessionId",
  "/api/v1/admin/family-pupils/:linkId/revoke",
  "/api/v1/admin/family-guardians/:linkId/revoke",
  "/api/v1/admin/group-trainer-assignments/:assignmentId/revoke",
  "/api/v1/admin/student-identities/:linkId/revoke",
  "/api/v1/admin/family-guardians",
  "/api/v1/admin/group-trainer-assignments",
  "/api/v1/admin/student-identities"
]) assert.ok(schoolAccessRoutes.includes(route), "Missing protected admin route: " + route);
assert.ok(readText("backend/db/migrations/009-admin-school-update.sql").includes("school_admin_update_"), "Admin update paths must have a database RLS policy");
assert.ok(schoolAccessRoutes.includes("/api/v1/me/family-pupils"), "Admin relation list must include family-pupil links");
assert.ok(schoolAccessRoutes.includes("/api/v1/me/family-guardians"), "Admin relation list must include guardian links");
assert.ok(schoolAccessRoutes.includes("/api/v1/me/group-trainer-assignments"), "Admin relation list must include trainer assignments");
assert.ok(schoolAccessRoutes.includes("/api/v1/me/student-identities"), "Admin relation list must include student identity links");
for (const route of ["/api/v1/admin/family-guardians", "/api/v1/admin/group-trainer-assignments", "/api/v1/admin/student-identities"]) {
  assert.ok(schoolAccessRoutes.includes(route), "Missing typed account relationship creation route: " + route);
}
assert.ok(schoolAccessRoutes.includes("school.can_assign_active_school_role"), "Account assignment must check the pre-provisioned school role inside PostgreSQL");
const accountLinkMigration = readText("backend/db/migrations/010-admin-account-relationships.sql");
const authContextMigration = readText("backend/db/migrations/019-auth-context-security-definer.sql");
assert.ok(authContextMigration.includes("SET search_path = pg_catalog, school, pg_temp"), "SECURITY DEFINER functions must pin trusted schemas and put pg_temp last");
assert.ok(authContextMigration.includes("school.has_school_role(ARRAY['owner', 'admin']::text[])") && authContextMigration.includes("RETURN false"), "Boolean lookup helpers must independently require owner/admin authorization");
assert.ok(authContextMigration.includes("REVOKE ALL ON FUNCTION school.has_active_auth_email(text) FROM PUBLIC") && authContextMigration.includes("REVOKE ALL ON FUNCTION school.active_membership_targets(uuid, uuid) FROM PUBLIC"), "SECURITY DEFINER helper execution must not be public");
assert.ok(readText("backend/test/membership-lifecycle-postgres.test.mjs").includes("requiredDefiners") && readText("backend/test/membership-lifecycle-postgres.test.mjs").includes("function_owner") && readText("backend/test/membership-lifecycle-postgres.test.mjs").includes("public_execute"), "PostgreSQL tests must audit SECURITY DEFINER owners, search_path and PUBLIC grants");

assert.ok(accountLinkMigration.includes("SECURITY DEFINER") && accountLinkMigration.includes("REVOKE ALL ON FUNCTION"), "Account role assertion must be narrow and non-public");
assert.ok(accountLinkMigration.includes("GRANT EXECUTE ON FUNCTION school.can_assign_active_school_role(text, text) TO school_runtime"), "Runtime can use only the boolean relationship role assertion");
assert.ok(serverWorkspace.includes("ID заранее созданной учётной записи"), "Admin forms must explicitly require pre-provisioned accounts");




assert.ok(serverWorkspace.includes("/api/v1/me/families") && serverWorkspace.includes("/api/v1/me/attendance"), "Family/student portal must load scoped records");
assert.ok(serverWorkspace.includes("/api/v1/me/groups/") && serverWorkspace.includes("/api/v1/trainer/attendance"), "Trainer portal must load assigned groups and update attendance");
assert.ok(serverWorkspace.includes('const attendanceLocked = member.membership_status !== "active" || session.status === "cancelled"'), "Trainer attendance controls must be disabled for paused/completed memberships and cancelled sessions");
assert.ok(serverWorkspace.includes('control.disabled = attendanceLocked') && serverWorkspace.includes('control.disabled = attendanceLocked;'), "Attendance control must remain disabled after save/error handling");

assert.ok(serverWorkspace.includes('credentials: "include"'), "Auth requests must send HttpOnly session cookies");
assert.ok(app.includes("if (dataAdapter.isServerMode) {"), "Server mode needs a separate lead submission path");
assert.ok(app.includes("delete form.dataset.idempotencyKey"), "Successful form submission must clear idempotency key");
assert.ok(app.includes("form.dataset.idempotencyKey ||= uuid()"), "Retry must preserve idempotency key");
assert.ok(app.includes("Сервер не подтвердил заявку"), "Server errors must not silently fall back to local storage");
assert.ok(app.includes("mountServerWorkspace"), "Server mode must mount the authenticated workspace UI");
assert.ok(!app.includes("localStorage"), "Application code must access persistence through the adapter");
assert.ok(!app.includes("/api/leads"), "Legacy API endpoint must not remain");
console.log("PASS: static pages, seed data, adapters, server login, CRM and protected school administration wiring verified.");

const runtimeConfig = readText("assets/js/runtime-config.js");
const leadContract = readText("backend/src/lead-contract.mjs");
const leadMigration = readText("backend/db/migrations/013-lead-consent-and-attribution.sql");
assert.ok(app.includes('name="consent_accepted"') && app.includes('href="#/consent"'), "Public form must show a separate consent control and link");
assert.ok(app.includes("publicLeadIntakeEnabled !== true"), "Demo lead intake must fail closed before reading form values");
assert.ok(runtimeConfig.includes("publicLeadIntakeEnabled: false"), "Public intake must be disabled in committed runtime config");
assert.ok(runtimeConfig.includes('publicLeadConsentVersion: ""'), "No unapproved consent version may be activated");
assert.ok(leadContract.includes('required: ["contact_name", "product_id", "consent_accepted", "consent_version"]'), "Lead contract must require explicit consent evidence");
assert.ok(leadContract.includes("expectedConsentVersion") && leadContract.includes("landingPath"), "Lead contract must validate consent version and attribution path");
assert.ok(leadMigration.includes("consent_at IS NOT NULL") && leadMigration.includes("consent_version IS NOT NULL"), "Database RLS must enforce consent evidence on public lead writes");

assert.ok(app.includes("function setPrivateRouteMetadata()"), "Workspace routes must use an explicit private SEO policy");
assert.ok(app.includes('setMetaTag("name", "robots", "noindex,nofollow")'), "Workspace routes must be noindex,nofollow");
assert.ok(app.includes("setCanonicalUrl(null);"), "Workspace routes must remove canonical URLs");
assert.ok(app.includes("if (workspaceRoute) setPrivateRouteMetadata();"), "All workspace entry modes must apply private SEO metadata");
assert.ok(app.indexOf("...saved,") < app.lastIndexOf("seoPages: structuredClone(seed.seoPages || [])"), "Local browser state must not override repository SEO publication state");
