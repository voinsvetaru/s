import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { auth as operatorAuth, operatorPool } from "../src/auth-operator.mjs";
import { config } from "../src/config.mjs";
import { createPool, setIdentityContext } from "../src/db.mjs";
import { buildApp } from "../src/server.mjs";
import { assertDisposablePostgresIntegrationEnv } from "./helpers/assert-disposable-postgres.mjs";

const enabled = process.env.RUN_POSTGRES_INTEGRATION === "true";

function authAs(id, email) {
  return {
    api: {
      async getSession() {
        return {
          user: { id, name: "Synthetic membership fixture", email },
          session: { expiresAt: new Date(Date.now() + 60_000).toISOString() }
        };
      }
    }
  };
}

function todayMoscow() {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow", year: "numeric", month: "2-digit", day: "2-digit"
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.filter((p) => p.type !== "literal").map((p) => [p.type, p.value]));
  return values.year + "-" + values.month + "-" + values.day;
}

function addDays(value, days) {
  const date = new Date(value + "T00:00:00.000Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

test("membership lifecycle, historical RLS and provisional ledger reconciliation work in PostgreSQL", {
  skip: !enabled,
  timeout: 45_000
}, async () => {
  assertDisposablePostgresIntegrationEnv();
  assert.ok(config.databaseUrl, "DATABASE_URL must be configured");
  const suffix = randomUUID();
  const ownerEmail = "membership-owner-" + suffix + "@example.invalid";
  const parentEmail = "membership-parent-" + suffix + "@example.invalid";
  const password = randomBytes(32).toString("base64url");
  const groupId = randomUUID();
  const pupilId = randomUUID();
  const concurrentPupilId = randomUUID();
  const familyId = randomUUID();
  const createdUsers = [];

  const createUser = async (name, email) => {
    const created = await operatorAuth.api.createUser({
      body: { name, email, password, role: "user" }
    });
    const id = created?.user?.id || created?.id;
    assert.ok(id, "Better Auth must return a synthetic user ID");
    createdUsers.push(id);
    return id;
  };

  const ownerId = await createUser("Synthetic membership owner", ownerEmail);
  const parentId = await createUser("Synthetic membership parent", parentEmail);
  const studentId = await createUser("Synthetic membership student", "membership-student-" + suffix + "@example.invalid");
  const trainerId = await createUser("Synthetic membership trainer", "membership-trainer-" + suffix + "@example.invalid");

  await operatorPool.query(
    "INSERT INTO school.user_role_assignments (user_id, role, scope_type, granted_by) " +
    "VALUES ($1, 'owner', 'school', 'ci-membership-fixture'), ($2, 'parent', 'school', 'ci-membership-fixture'), ($3, 'student', 'school', 'ci-membership-fixture'), ($4, 'trainer', 'school', 'ci-membership-fixture')",
    [ownerId, parentId, studentId, trainerId]
  );
  await operatorPool.query(
    "INSERT INTO school.training_groups (group_id, group_name, status) VALUES ($1, 'Synthetic membership group', 'active')",
    [groupId]
  );
  await operatorPool.query(
    "INSERT INTO school.pupils (pupil_id, display_name, status) VALUES ($1, 'Synthetic membership pupil', 'active'), ($2, 'Synthetic concurrent pupil', 'active')",
    [pupilId, concurrentPupilId]
  );
  await operatorPool.query(
    "INSERT INTO school.families (family_id, family_label, status) VALUES ($1, 'Synthetic membership family', 'active')",
    [familyId]
  );
  await operatorPool.query(
    "INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label) VALUES ($1, $2, 'parent')",
    [familyId, parentId]
  );
  await operatorPool.query(
    "INSERT INTO school.family_pupils (family_id, pupil_id, relationship_label) VALUES ($1, $2, 'child')",
    [familyId, pupilId]
  );
  await operatorPool.query(
    "INSERT INTO school.student_identity_links (user_id, pupil_id) VALUES ($1, $2)",
    [studentId, pupilId]
  );
  await operatorPool.query(
    "INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id) VALUES ($1, $2)",
    [groupId, trainerId]
  );

  const runtimePool = createPool(config.databaseUrl, { max: 4 });
  const ownerApp = await buildApp({ dbPool: runtimePool, authInstance: authAs(ownerId, ownerEmail), enableRateLimit: false });
  const parentApp = await buildApp({ dbPool: runtimePool, authInstance: authAs(parentId, parentEmail), enableRateLimit: false });
  const studentApp = await buildApp({ dbPool: runtimePool, authInstance: authAs(studentId, "membership-student-" + suffix + "@example.invalid"), enableRateLimit: false });

  try {
    const definerAudit = await runtimePool.query(
      "SELECT p.proname, pg_get_userbyid(p.proowner) AS function_owner, p.proconfig, " +
      "EXISTS (SELECT 1 FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) acl " +
      "WHERE acl.grantee = 0 AND acl.privilege_type = 'EXECUTE') AS public_execute " +
      "FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace " +
      "WHERE n.nspname = 'school' AND p.prosecdef ORDER BY p.proname"
    );
    const requiredDefiners = [
      "admin_membership_ledger_lookup", "accept_user_invitation", "active_membership_targets",
      "can_assign_active_school_role", "enforce_membership_ledger_reversal_integrity",
      "get_membership_lifecycle_events", "has_active_auth_email"
    ];
    for (const functionName of requiredDefiners) {
      const fn = definerAudit.rows.find((row) => row.proname === functionName);
      assert.ok(fn, "Missing SECURITY DEFINER function: " + functionName);
      assert.equal(fn.function_owner, "school_owner", functionName + " must be owned by the non-superuser migration role");
      assert.ok(fn.proconfig?.some((setting) => setting.includes("search_path=pg_catalog, school, pg_temp")),
        functionName + " must pin trusted schemas and put pg_temp last");
      assert.equal(fn.public_execute, false, functionName + " must not be executable by PUBLIC");
    }

    const roleGateClient = await runtimePool.connect();
    try {
      await roleGateClient.query("BEGIN");
      await setIdentityContext(roleGateClient, parentId, randomUUID());
      const parentEmailProbe = await roleGateClient.query(
        "SELECT school.has_active_auth_email($1) AS allowed",
        [ownerEmail]
      );
      assert.equal(parentEmailProbe.rows[0].allowed, false,
        "Parent must not enumerate whether an arbitrary auth email is active");
      const parentTargetProbe = await roleGateClient.query(
        "SELECT school.active_membership_targets($1, $2) AS allowed",
        [groupId, pupilId]
      );
      assert.equal(parentTargetProbe.rows[0].allowed, false,
        "Parent must not probe active membership targets");
      await roleGateClient.query("COMMIT");

      await roleGateClient.query("BEGIN");
      await setIdentityContext(roleGateClient, ownerId, randomUUID());
      const ownerEmailProbe = await roleGateClient.query(
        "SELECT school.has_active_auth_email($1) AS allowed",
        [parentEmail]
      );
      assert.equal(ownerEmailProbe.rows[0].allowed, true,
        "Owner may use the active auth email helper for invitation workflows");
      const ownerTargetProbe = await roleGateClient.query(
        "SELECT school.active_membership_targets($1, $2) AS allowed",
        [groupId, pupilId]
      );
      assert.equal(ownerTargetProbe.rows[0].allowed, true,
        "Owner may validate active membership targets");
      await roleGateClient.query("COMMIT");
    } catch (error) {
      try { await roleGateClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      roleGateClient.release();
    }

    const create = await ownerApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-memberships",
      payload: { group_id: groupId, pupil_id: pupilId, starts_on: "2025-01-01", ends_on: "2025-01-31" }
    });
    assert.equal(create.statusCode, 201, create.body);
    const oldMembershipId = create.json().item.group_membership_id;

    // Concurrent attempts to create the same current membership must never produce
    // two active rows or leak a PostgreSQL unique-constraint error as HTTP 500.
    const concurrentCreates = await Promise.all([1, 2].map(() => ownerApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-memberships",
      payload: { group_id: groupId, pupil_id: concurrentPupilId, starts_on: todayMoscow(), ends_on: addDays(todayMoscow(), 90) }
    })));
    assert.equal(concurrentCreates.filter((response) => response.statusCode === 201).length, 1,
      "exactly one concurrent create may succeed; responses=" + JSON.stringify(concurrentCreates.map((response) => ({ status: response.statusCode, body: response.body }))));
    const createConflict = concurrentCreates.find((response) => response.statusCode === 409);
    assert.equal(createConflict?.json().error.code, "MEMBERSHIP_ALREADY_CURRENT");
    const concurrentCreateCount = await operatorPool.query(
      "SELECT count(*)::integer AS total FROM school.group_memberships WHERE group_id = $1 AND pupil_id = $2 AND status IN ('active', 'paused')",
      [groupId, concurrentPupilId]
    );
    assert.equal(concurrentCreateCount.rows[0].total, 1);

    const myMemberships = await ownerApp.inject({ method: "GET", url: "/api/v1/me/group-memberships" });
    assert.equal(myMemberships.statusCode, 200, myMemberships.body);
    assert.equal(myMemberships.json().items.find((item) => item.group_membership_id === oldMembershipId)?.effective_status, "expired");

    const renewalPayload = { starts_on: todayMoscow(), ends_on: addDays(todayMoscow(), 180), reason: "Synthetic concurrent renewal" };
    const renewalAttempts = await Promise.all([1, 2].map(() => ownerApp.inject({
      method: "POST",
      url: "/api/v1/admin/group-memberships/" + oldMembershipId + "/renew",
      payload: renewalPayload
    })));
    assert.equal(renewalAttempts.filter((response) => response.statusCode === 201).length, 1,
      "exactly one concurrent renewal may succeed; responses=" + JSON.stringify(renewalAttempts.map((response) => ({ status: response.statusCode, body: response.body }))));
    const renewalConflict = renewalAttempts.find((response) => response.statusCode === 409);
    assert.equal(renewalConflict?.json().error.code, "MEMBERSHIP_ALREADY_CURRENT");
    const renew = renewalAttempts.find((response) => response.statusCode === 201);
    const newMembershipId = renew.json().item.group_membership_id;
    assert.notEqual(newMembershipId, oldMembershipId);
    const currentTerms = await operatorPool.query(
      "SELECT count(*)::integer AS total FROM school.group_memberships WHERE group_id = $1 AND pupil_id = $2 AND status IN ('active', 'paused')",
      [groupId, pupilId]
    );
    assert.equal(currentTerms.rows[0].total, 1, "concurrent renewal must leave exactly one current term");

    const pause = await ownerApp.inject({
      method: "PATCH", url: "/api/v1/admin/group-memberships/" + newMembershipId,
      payload: { status: "paused", reason: "Synthetic pause" }
    });
    assert.equal(pause.statusCode, 200, pause.body);
    const resume = await ownerApp.inject({
      method: "PATCH", url: "/api/v1/admin/group-memberships/" + newMembershipId,
      payload: { status: "active", reason: "Synthetic resume" }
    });
    assert.equal(resume.statusCode, 200, resume.body);
    const cancel = await ownerApp.inject({
      method: "PATCH", url: "/api/v1/admin/group-memberships/" + newMembershipId,
      payload: { status: "cancelled", reason: "Synthetic cancellation" }
    });
    assert.equal(cancel.statusCode, 200, cancel.body);
    assert.ok(cancel.json().item.cancelled_at);

    const oldEvents = await ownerApp.inject({
      method: "GET", url: "/api/v1/me/group-memberships/" + oldMembershipId + "/events"
    });
    assert.equal(oldEvents.statusCode, 200, oldEvents.body);
    assert.ok(oldEvents.json().items.some((event) => event.event_type === "expired"));
    assert.ok(oldEvents.json().items.some((event) => event.event_type === "renewed"));
    assert.ok(oldEvents.json().items.some((event) => event.reason === "Synthetic concurrent renewal" && event.actor_user_id === ownerId && event.request_id),
      "Owner must retain internal lifecycle audit details");

    // A linked parent must retain read access to historical membership and lifecycle events.
    const parentHistory = await parentApp.inject({
      method: "GET", url: "/api/v1/me/group-memberships/" + oldMembershipId + "/events"
    });
    assert.equal(parentHistory.statusCode, 200, parentHistory.body);
    assert.ok(parentHistory.json().items.length >= 2);
    assert.ok(parentHistory.json().items.every((event) =>
      !("reason" in event) && !("actor_user_id" in event) && !("request_id" in event)
    ), "Parent API timeline must omit internal lifecycle metadata");

    const foreignMembershipResult = await operatorPool.query(
      "SELECT group_membership_id FROM school.group_memberships WHERE pupil_id = $1 ORDER BY created_at LIMIT 1",
      [concurrentPupilId]
    );
    assert.equal(foreignMembershipResult.rowCount, 1);
    const foreignMembershipId = foreignMembershipResult.rows[0].group_membership_id;
    const privacyClient = await runtimePool.connect();
    try {
      await privacyClient.query("BEGIN");
      await setIdentityContext(privacyClient, parentId, randomUUID());
      const ownSafeEvents = await privacyClient.query(
        "SELECT membership_event_id, membership_id, event_type, created_at FROM school.membership_lifecycle_events WHERE membership_id = $1",
        [oldMembershipId]
      );
      assert.ok(ownSafeEvents.rowCount >= 2, "Parent may read safe event fields for their own pupil");
      await privacyClient.query("SAVEPOINT privacy_denied_0");
      await assert.rejects(
        privacyClient.query("SELECT reason FROM school.membership_lifecycle_events WHERE membership_id = $1", [oldMembershipId]),
        (error) => error.code === "42501",
        "Parent must not SELECT internal lifecycle reason directly"
      );
      await privacyClient.query("ROLLBACK TO SAVEPOINT privacy_denied_0");
      await privacyClient.query("RELEASE SAVEPOINT privacy_denied_0");
      await privacyClient.query("SAVEPOINT privacy_denied_1");
      await assert.rejects(
        privacyClient.query("SELECT actor_user_id, request_id FROM school.membership_lifecycle_events WHERE membership_id = $1", [oldMembershipId]),
        (error) => error.code === "42501",
        "Parent must not SELECT actor or request identifiers directly"
      );
      await privacyClient.query("ROLLBACK TO SAVEPOINT privacy_denied_1");
      await privacyClient.query("RELEASE SAVEPOINT privacy_denied_1");
      const safeFunctionEvents = await privacyClient.query(
        "SELECT * FROM school.get_membership_lifecycle_events($1)",
        [oldMembershipId]
      );
      assert.ok(safeFunctionEvents.rowCount >= 2);
      assert.ok(safeFunctionEvents.rows.every((event) =>
        event.reason === null && event.actor_user_id === null && event.request_id === null
      ), "Database function must null internal metadata for parent");
      const crossMembershipEvents = await privacyClient.query(
        "SELECT * FROM school.get_membership_lifecycle_events($1)",
        [foreignMembershipId]
      );
      assert.equal(crossMembershipEvents.rowCount, 0, "Parent must not read another pupil's membership timeline");
      await privacyClient.query("COMMIT");

      await privacyClient.query("BEGIN");
      await setIdentityContext(privacyClient, studentId, randomUUID());
      const studentEvents = await privacyClient.query(
        "SELECT * FROM school.get_membership_lifecycle_events($1)",
        [oldMembershipId]
      );
      assert.ok(studentEvents.rowCount >= 2, "Student may read their own timeline");
      assert.ok(studentEvents.rows.every((event) =>
        event.reason === null && event.actor_user_id === null && event.request_id === null
      ), "Student database timeline must omit internal metadata");
      await privacyClient.query("SAVEPOINT privacy_denied_2");
      await assert.rejects(
        privacyClient.query("SELECT reason FROM school.membership_lifecycle_events WHERE membership_id = $1", [oldMembershipId]),
        (error) => error.code === "42501",
        "Student must not SELECT internal lifecycle reason directly"
      );
      await privacyClient.query("ROLLBACK TO SAVEPOINT privacy_denied_2");
      await privacyClient.query("RELEASE SAVEPOINT privacy_denied_2");
      await privacyClient.query("COMMIT");

      await privacyClient.query("BEGIN");
      await setIdentityContext(privacyClient, trainerId, randomUUID());
      const trainerEvents = await privacyClient.query(
        "SELECT membership_event_id, membership_id, event_type FROM school.membership_lifecycle_events WHERE membership_id = $1",
        [oldMembershipId]
      );
      assert.equal(trainerEvents.rowCount, 0, "Trainer must not read lifecycle event details");
      const trainerFunctionEvents = await privacyClient.query(
        "SELECT * FROM school.get_membership_lifecycle_events($1)",
        [oldMembershipId]
      );
      assert.equal(trainerFunctionEvents.rowCount, 0, "Trainer must not use the privacy-filtered function to read lifecycle details");
      await privacyClient.query("COMMIT");
    } catch (error) {
      try { await privacyClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      privacyClient.release();
    }

    const parentMemberships = await parentApp.inject({
      method: "GET", url: "/api/v1/me/group-memberships"
    });
    assert.equal(parentMemberships.statusCode, 200, parentMemberships.body);
    assert.ok(parentMemberships.json().items.some((item) => item.group_membership_id === oldMembershipId));
    assert.ok(parentMemberships.json().items.some((item) => item.group_membership_id === newMembershipId));

    const effectiveAt = new Date().toISOString().replace("Z", "+00:00");
    const ledgerPayloadKeyForPrivacy = randomUUID();
    const entries = [
      { type: "charge", amount: 10000 },
      { type: "payment", amount: 3000 },
      { type: "adjustment", amount: 500 }
    ];
    const initialLedgerIds = [];
    for (const entry of entries) {
      const createdEntry = await ownerApp.inject({
        method: "POST",
        url: "/api/v1/admin/membership-ledger-entries",
        payload: {
          membership_id: newMembershipId,
          pupil_id: pupilId,
          entry_type: entry.type,
          amount_minor: entry.amount,
          currency: "RUB",
          effective_at: effectiveAt,
          idempotency_key: entry.type === "charge" ? ledgerPayloadKeyForPrivacy : randomUUID(),
          description: "Synthetic reconciliation fixture"
        }
      });
      assert.equal(createdEntry.statusCode, 201, createdEntry.body);
      initialLedgerIds.push(createdEntry.json().item.ledger_entry_id);
    }

    const reconciliation = await ownerApp.inject({
      method: "GET", url: "/api/v1/admin/membership-ledger/reconciliation"
    });
    assert.equal(reconciliation.statusCode, 200, reconciliation.body);
    const projection = reconciliation.json().items.find((item) => item.group_membership_id === newMembershipId && item.currency === "RUB");
    assert.ok(projection, "membership/currency projection must exist");
    assert.equal(Number(projection.candidate_balance_minor), 7000);
    assert.equal(Number(projection.unclassified_adjustments_minor), 500);
    assert.equal(projection.needs_review, true);
    assert.match(reconciliation.json().balance_note, /PROVISIONAL ONLY/);

    const addLedgerEntry = async (entryType, amountMinor, currencyCode = "RUB") => {
      const response = await ownerApp.inject({
        method: "POST",
        url: "/api/v1/admin/membership-ledger-entries",
        payload: {
          membership_id: newMembershipId,
          pupil_id: pupilId,
          entry_type: entryType,
          amount_minor: amountMinor,
          currency: currencyCode,
          effective_at: effectiveAt,
          idempotency_key: randomUUID(),
          description: "Synthetic Pass 16 projection fixture"
        }
      });
      assert.equal(response.statusCode, 201, response.body);
      return response.json().item.ledger_entry_id;
    };
    const reverseLedgerEntry = async (entryId, label) => {
      const response = await ownerApp.inject({
        method: "POST",
        url: "/api/v1/admin/membership-ledger-entries/" + entryId + "/reverse",
        payload: {
          idempotency_key: randomUUID(),
          effective_at: effectiveAt,
          description: "Synthetic Pass 16 reversal " + label
        }
      });
      assert.equal(response.statusCode, 201, response.body);
      return response.json().item.ledger_entry_id;
    };

    const extraIds = {};
    extraIds.refund = await addLedgerEntry("refund", 2000);
    extraIds.credit = await addLedgerEntry("credit", 1000);
    extraIds.charge = await addLedgerEntry("charge", 2500);
    extraIds.payment = await addLedgerEntry("payment", 750);
    extraIds.adjustment = await addLedgerEntry("adjustment", 250);
    await addLedgerEntry("charge", 999, "USD");

    await reverseLedgerEntry(initialLedgerIds[0], "charge");
    await reverseLedgerEntry(initialLedgerIds[1], "payment");
    await reverseLedgerEntry(extraIds.refund, "refund");
    await reverseLedgerEntry(extraIds.credit, "credit");
    await reverseLedgerEntry(initialLedgerIds[2], "adjustment");

    const fullReconciliation = await ownerApp.inject({
      method: "GET", url: "/api/v1/admin/membership-ledger/reconciliation"
    });
    assert.equal(fullReconciliation.statusCode, 200, fullReconciliation.body);
    const rubProjection = fullReconciliation.json().items.find((item) => item.group_membership_id === newMembershipId && item.currency === "RUB");
    const usdProjection = fullReconciliation.json().items.find((item) => item.group_membership_id === newMembershipId && item.currency === "USD");
    assert.ok(rubProjection, "RUB projection must remain separate");
    assert.ok(usdProjection, "USD projection must remain separate");
    assert.equal(Number(rubProjection.charges_minor), 12500);
    assert.equal(Number(rubProjection.payments_minor), 3750);
    assert.equal(Number(rubProjection.credits_minor), 1000);
    assert.equal(Number(rubProjection.refunds_minor), 2000);
    assert.equal(Number(rubProjection.adjustments_minor), 750);
    assert.equal(Number(rubProjection.reversal_effect_minor), -8000);
    assert.equal(Number(rubProjection.candidate_balance_minor), 1750);
    const rawLedgerRows = await operatorPool.query(
      "SELECT entry.entry_type, entry.amount_minor, entry.reverses_entry_id, original.entry_type AS original_type " +
      "FROM school.membership_ledger_entries entry " +
      "LEFT JOIN school.membership_ledger_entries original ON original.ledger_entry_id = entry.reverses_entry_id " +
      "WHERE entry.membership_id = $1 AND entry.currency = 'RUB' ORDER BY entry.created_at",
      [newMembershipId]
    );
    assert.ok(rawLedgerRows.rows.some((entry) =>
      entry.entry_type === "reversal" && entry.original_type === "adjustment" && Number(entry.amount_minor) === 500
    ), "the adjustment reversal must point to its original row: " + JSON.stringify(rawLedgerRows.rows));
    assert.equal(Number(rubProjection.unclassified_adjustments_minor), 1250, "projection must include both adjustment rows and adjustment reversal: " + JSON.stringify(rubProjection));
    assert.equal(Number(rubProjection.unclassified_adjustment_count), 3);
    assert.equal(rubProjection.needs_review, true);
    assert.equal(Number(usdProjection.candidate_balance_minor), 999);
    assert.equal(Number(usdProjection.entry_count), 1);
    assert.equal(Number(usdProjection.needs_review), 0);

    const foreignLedgerEntry = await ownerApp.inject({
      method: "POST",
      url: "/api/v1/admin/membership-ledger-entries",
      payload: {
        membership_id: foreignMembershipId,
        pupil_id: concurrentPupilId,
        entry_type: "charge",
        amount_minor: 8800,
        currency: "RUB",
        effective_at: effectiveAt,
        idempotency_key: randomUUID(),
        external_reference: "synthetic-private-reference",
        description: "Synthetic foreign pupil ledger fixture"
      }
    });
    assert.equal(foreignLedgerEntry.statusCode, 201, foreignLedgerEntry.body);

    const financePrivacyClient = await runtimePool.connect();
    try {
      await financePrivacyClient.query("BEGIN");
      await setIdentityContext(financePrivacyClient, parentId, randomUUID());
      const parentLedgerRows = await financePrivacyClient.query(
        "SELECT ledger_entry_id, pupil_id, entry_type, amount_minor, currency, effective_at FROM school.membership_ledger_entries"
      );
      assert.ok(parentLedgerRows.rowCount > 0, "Parent may read safe ledger facts for linked pupil");
      assert.ok(parentLedgerRows.rows.every((entry) => entry.pupil_id === pupilId),
        "Parent ledger rows must remain restricted to linked pupil");
      await financePrivacyClient.query("SAVEPOINT privacy_denied_3");
      await assert.rejects(
        financePrivacyClient.query("SELECT idempotency_key FROM school.membership_ledger_entries WHERE pupil_id = $1", [pupilId]),
        (error) => error.code === "42501",
        "Parent must not read ledger idempotency keys directly"
      );
      await financePrivacyClient.query("ROLLBACK TO SAVEPOINT privacy_denied_3");
      await financePrivacyClient.query("RELEASE SAVEPOINT privacy_denied_3");
      await financePrivacyClient.query("SAVEPOINT privacy_denied_4");
      await assert.rejects(
        financePrivacyClient.query("SELECT external_reference, description, created_by_user_id FROM school.membership_ledger_entries WHERE pupil_id = $1", [pupilId]),
        (error) => error.code === "42501",
        "Parent must not read internal ledger references, descriptions or creator identity"
      );
      await financePrivacyClient.query("ROLLBACK TO SAVEPOINT privacy_denied_4");
      await financePrivacyClient.query("RELEASE SAVEPOINT privacy_denied_4");
      const parentAdminLookup = await financePrivacyClient.query(
        "SELECT * FROM school.admin_membership_ledger_lookup(NULL, $1, NULL)",
        [ledgerPayloadKeyForPrivacy]
      );
      assert.equal(parentAdminLookup.rowCount, 0, "Parent must not use the administrator-only ledger lookup");
      await financePrivacyClient.query("COMMIT");

      await financePrivacyClient.query("BEGIN");
      await setIdentityContext(financePrivacyClient, studentId, randomUUID());
      const studentLedgerRows = await financePrivacyClient.query(
        "SELECT ledger_entry_id, pupil_id, entry_type, amount_minor, currency, effective_at FROM school.membership_ledger_entries"
      );
      assert.ok(studentLedgerRows.rowCount > 0, "Student may read safe ledger facts for their own pupil");
      assert.ok(studentLedgerRows.rows.every((entry) => entry.pupil_id === pupilId));
      await financePrivacyClient.query("COMMIT");

      await financePrivacyClient.query("BEGIN");
      await setIdentityContext(financePrivacyClient, trainerId, randomUUID());
      const trainerLedgerRows = await financePrivacyClient.query(
        "SELECT ledger_entry_id, pupil_id, entry_type, amount_minor, currency, effective_at FROM school.membership_ledger_entries"
      );
      assert.equal(trainerLedgerRows.rowCount, 0, "Trainer must not read ledger entries");
      await financePrivacyClient.query("COMMIT");
    } catch (error) {
      try { await financePrivacyClient.query("ROLLBACK"); } catch {}
      throw error;
    } finally {
      financePrivacyClient.release();
    }

    const parentReconciliation = await parentApp.inject({
      method: "GET", url: "/api/v1/admin/membership-ledger/reconciliation"
    });
    assert.equal(parentReconciliation.statusCode, 403, "Parent must not access administrator reconciliation API");
    const trainerReconciliation = await buildApp({
      dbPool: runtimePool, authInstance: authAs(trainerId, "membership-trainer-" + suffix + "@example.invalid"), enableRateLimit: false
    });
    try {
      const denied = await trainerReconciliation.inject({
        method: "GET", url: "/api/v1/admin/membership-ledger/reconciliation"
      });
      assert.equal(denied.statusCode, 403, "Trainer must not access administrator reconciliation API");
    } finally {
      await trainerReconciliation.close();
    }

    await assert.rejects(
      operatorPool.query(
        "UPDATE school.membership_lifecycle_events SET reason = 'tampered' WHERE membership_id = $1",
        [oldMembershipId]
      ),
      (error) => error.code === "55000"
    );
  } finally {
    await studentApp.close();
    await parentApp.close();
    await ownerApp.close();
    await runtimePool.end();
    // Fixtures are intentionally synthetic and isolated to the ephemeral CI database.
    // Lifecycle events are append-only and reference memberships, so the fixture is left
    // intact for the database container to discard at job teardown.
  }
});
