import { pathToFileURL } from "node:url";
import { operatorPool } from "../src/auth-operator.mjs";

const STALE_AFTER_HOURS = 24;

export function maskEmail(value) {
  const email = String(value || "");
  const at = email.indexOf("@");
  if (at < 1) return "[invalid-email]";
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  return (local.length < 3 ? local[0] + "*" : local.slice(0, 2) + "***") + "@" + domain;
}

export async function findUnassignedAuthAccounts(pool, { now = new Date(), staleAfterHours = STALE_AFTER_HOURS } = {}) {
  if (!pool || typeof pool.query !== "function") throw new Error("Operator database pool is required.");
  if (!Number.isFinite(staleAfterHours) || staleAfterHours < 1 || staleAfterHours > 24 * 365) {
    throw new Error("staleAfterHours must be between 1 and 8760.");
  }
  const flags = await pool.query(
    "SELECT current_user AS current_user, r.rolsuper, r.rolbypassrls " +
    "FROM pg_roles r WHERE r.rolname = current_user"
  );
  const operator = flags.rows[0];
  if (!operator || operator.current_user !== "school_owner" || operator.rolsuper || operator.rolbypassrls) {
    throw new Error("Read-only reconciliation requires school_owner without SUPERUSER/BYPASSRLS.");
  }

  const result = await pool.query(
    'SELECT u.id, u.email, u."createdAt" AS created_at, COALESCE(u.banned, false) AS banned, ' +
    "EXISTS (SELECT 1 FROM school.family_guardians x WHERE x.guardian_user_id = u.id AND x.revoked_at IS NULL) OR " +
    "EXISTS (SELECT 1 FROM school.group_trainer_assignments x WHERE x.trainer_user_id = u.id AND x.revoked_at IS NULL) OR " +
    "EXISTS (SELECT 1 FROM school.student_identity_links x WHERE x.user_id = u.id AND x.revoked_at IS NULL) AS has_active_relationship " +
    'FROM auth."user" u ' +
    "WHERE NOT EXISTS (SELECT 1 FROM school.user_role_assignments r WHERE r.user_id = u.id AND r.scope_type = 'school' AND r.revoked_at IS NULL) " +
    'ORDER BY u."createdAt" ASC'
  );

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  if (!Number.isFinite(nowMs)) throw new Error("now must be a valid date.");
  const accounts = result.rows.map((row) => {
    const createdMs = new Date(row.created_at).getTime();
    const ageHours = Number.isFinite(createdMs) ? Math.max(0, (nowMs - createdMs) / 3_600_000) : null;
    return {
      userId: String(row.id),
      emailMasked: maskEmail(row.email),
      createdAt: Number.isFinite(createdMs) ? new Date(createdMs).toISOString() : null,
      banned: Boolean(row.banned),
      hasActiveRelationship: Boolean(row.has_active_relationship),
      ageHours: ageHours === null ? null : Math.round(ageHours * 10) / 10,
      classification: row.has_active_relationship ? "REVIEW_RELATIONSHIP_WITHOUT_ROLE" :
        (ageHours !== null && ageHours >= staleAfterHours ? "STALE_UNASSIGNED" : "RECENT_UNASSIGNED")
    };
  });

  return {
    generatedAt: new Date(nowMs).toISOString(),
    staleAfterHours,
    total: accounts.length,
    stale: accounts.filter((item) => item.classification === "STALE_UNASSIGNED").length,
    relationshipMismatch: accounts.filter((item) => item.classification === "REVIEW_RELATIONSHIP_WITHOUT_ROLE").length,
    accounts,
    action: "REPORT_ONLY_NO_ACCOUNT_OR_ROLE_WAS_CHANGED"
  };
}

async function main() {
  try {
    const report = await findUnassignedAuthAccounts(operatorPool);
    process.stdout.write(JSON.stringify(report, null, 2) + "\\n");
    process.stdout.write("\\nNo account was banned, deleted, invited, or granted a role. Review each result manually.\\n");
  } finally {
    await operatorPool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    process.stderr.write("Reconciliation report failed: " + error.message + "\\n");
    process.exitCode = 1;
  });
}
