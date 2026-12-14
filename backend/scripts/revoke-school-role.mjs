import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const USER_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const SCHOOL_ROLES = new Set(["owner", "admin", "trainer", "parent", "student"]);
const CONFIRMATION = "REVOKE SCHOOL ROLE";

export function validateRevokeInput(input) {
  const actorUserId = String(input?.actorUserId || "").trim();
  const assignmentId = String(input?.assignmentId || "").trim();
  const confirmation = String(input?.confirmation || "").trim();
  if (!USER_ID_RE.test(actorUserId)) throw new Error("Укажите корректный ID действующего owner.");
  if (!UUID_RE.test(assignmentId)) throw new Error("ID назначения роли должен быть UUID.");
  if (confirmation !== CONFIRMATION) throw new Error("Требуется точная фраза: " + CONFIRMATION);
  return { actorUserId, assignmentId, confirmation };
}

async function assertOperatorDatabase(pool) {
  const result = await pool.query(
    "SELECT current_user AS current_user, r.rolsuper, r.rolbypassrls " +
    "FROM pg_roles r WHERE r.rolname = current_user"
  );
  const role = result.rows[0];
  if (!role || role.current_user !== "school_owner" || role.rolsuper || role.rolbypassrls) {
    throw new Error("Операторское подключение должно быть school_owner без SUPERUSER/BYPASSRLS.");
  }
}

export async function revokeSchoolRole({ pool, input }) {
  if (!pool) throw new Error("Operator database pool is required.");
  const data = validateRevokeInput(input);
  await assertOperatorDatabase(pool);

  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    // Serializes this operator workflow. Owner rows are also locked below so concurrent
    // owner revocations cannot each observe a stale count and remove the final owner.
    await client.query("SELECT pg_advisory_xact_lock(hashtext('voinsvetaru:school-role-revocation'))");
    const owners = await client.query(
      "SELECT assignment_id, user_id FROM school.user_role_assignments " +
      "WHERE role = 'owner' AND scope_type = 'school' AND revoked_at IS NULL " +
      "ORDER BY assignment_id FOR UPDATE"
    );
    const actor = await client.query(
      "SELECT ura.assignment_id FROM school.user_role_assignments ura " +
      'JOIN auth."user" u ON u.id = ura.user_id ' +
      "WHERE ura.user_id = $1 AND ura.role = 'owner' AND ura.scope_type = 'school' AND ura.revoked_at IS NULL " +
      "AND COALESCE(u.banned, false) = false " +
      "ORDER BY assignment_id LIMIT 1 FOR UPDATE",
      [data.actorUserId]
    );
    if (!actor.rowCount) throw new Error("Операцию может подтверждать только действующий школьный owner.");

    const target = await client.query(
      "SELECT assignment_id, user_id, role FROM school.user_role_assignments " +
      "WHERE assignment_id = $1 AND scope_type = 'school' AND revoked_at IS NULL FOR UPDATE",
      [data.assignmentId]
    );
    if (!target.rowCount) throw new Error("Активное назначение школьной роли не найдено.");
    const assignment = target.rows[0];
    if (!SCHOOL_ROLES.has(assignment.role)) throw new Error("Недопустимая школьная роль в назначении.");
    if (assignment.user_id === data.actorUserId) {
      throw new Error("Оператор не может отозвать собственную роль через эту процедуру.");
    }
    if (assignment.role === "owner" && owners.rowCount <= 1) {
      throw new Error("Нельзя отозвать последнюю активную роль owner.");
    }

    const revoked = await client.query(
      "UPDATE school.user_role_assignments SET revoked_at = now() " +
      "WHERE assignment_id = $1 AND revoked_at IS NULL " +
      "RETURNING assignment_id, user_id, role",
      [data.assignmentId]
    );
    if (!revoked.rowCount) throw new Error("Назначение уже отозвано другой операцией.");
    await client.query(
      "INSERT INTO school.audit_events " +
      "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
      "VALUES ($1, $2, 'user_role_assignment', $3, $4, 'success')",
      [data.actorUserId, "school.role.revoked." + assignment.role, data.assignmentId, randomUUID()]
    );
    await client.query("COMMIT");
    return { revoked: true, assignmentId: data.assignmentId, userId: assignment.user_id, role: assignment.role };
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Preserve the originating failure. */ }
    throw error;
  } finally {
    client.release();
  }
}

async function main() {
  const { operatorPool } = await import("../src/auth-operator.mjs");
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    console.log("ОТЗЫВ ШКОЛЬНОЙ РОЛИ — необратимое изменение доступа (история сохраняется).");
    const actorUserId = await rl.question("ID действующего owner, выполняющего операцию: ");
    const assignmentId = await rl.question("UUID назначения роли из проверенного источника: ");
    const confirmation = await rl.question("Для подтверждения введите REVOKE SCHOOL ROLE: ");
    const result = await revokeSchoolRole({
      pool: operatorPool,
      input: { actorUserId, assignmentId, confirmation }
    });
    console.log(JSON.stringify({ ...result, marker: "ROLE_REVOKED_AND_AUDITED" }, null, 2));
  } finally {
    rl.close();
    await operatorPool.end();
  }
}

if (import.meta.url === new URL(process.argv[1], "file:").href) {
  main().catch((error) => {
    console.error("Операция не выполнена:", error.message);
    process.exitCode = 1;
  });
}
