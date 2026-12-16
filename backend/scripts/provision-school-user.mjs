import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import { auth as operatorAuth, operatorPool } from "../src/auth-operator.mjs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const ALLOWED_ROLES = new Set(["owner", "admin", "trainer", "parent", "student"]);

export function validateProvisionInput(input) {
  const name = String(input?.name || "").trim();
  const email = String(input?.email || "").trim().toLowerCase();
  const role = String(input?.role || "").trim().toLowerCase();
  const actorUserId = String(input?.actorUserId || "").trim() || null;
  const relationshipId = String(input?.relationshipId || "").trim() || null;
  const confirmation = String(input?.confirmation || "").trim();

  if (name.length < 2 || name.length > 120) throw new Error("Имя должно содержать от 2 до 120 символов.");
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Проверьте формат e-mail.");
  }
  if (!ALLOWED_ROLES.has(role)) throw new Error("Неизвестная школьная роль.");
  if (role === "trainer" && !UUID_RE.test(relationshipId || "")) throw new Error("Для тренера требуется UUID существующей группы.");
  if (role === "parent" && !UUID_RE.test(relationshipId || "")) throw new Error("Для родителя требуется UUID существующей семьи.");
  if (role === "student" && !UUID_RE.test(relationshipId || "")) throw new Error("Для ученика требуется UUID существующего ученика.");
  if ((role === "owner" || role === "admin") && relationshipId) {
    throw new Error("Для owner/admin дополнительная связь не задаётся.");
  }
  if (actorUserId && !/^[A-Za-z0-9_-]{8,128}$/.test(actorUserId)) throw new Error("ID действующего оператора должен быть корректным строковым ID Better Auth.");
  if (role === "owner" && confirmation !== "GRANT SCHOOL OWNER") {
    throw new Error("Для назначения owner введите точную фразу GRANT SCHOOL OWNER.");
  }
  if (role === "admin" && confirmation !== "GRANT SCHOOL ADMIN") {
    throw new Error("Для назначения admin введите точную фразу GRANT SCHOOL ADMIN.");
  }
  if (role !== "owner" && role !== "admin" && confirmation !== "PROVISION " + role.toUpperCase()) {
    throw new Error("Подтверждение не совпало.");
  }
  return { name, email, role, actorUserId, relationshipId, confirmation };
}

function readHidden(label) {
  if (!stdin.isTTY || typeof stdin.setRawMode !== "function") {
    return Promise.reject(new Error("Пароль можно вводить только в интерактивном PowerShell/Terminal."));
  }
  return new Promise((resolve, reject) => {
    stdout.write(label);
    const previousRawMode = Boolean(stdin.isRaw);
    let value = "";
    const finish = (error) => {
      stdin.removeListener("data", onData);
      stdin.setRawMode(previousRawMode);
      stdin.pause();
      stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    };
    const onData = (chunk) => {
      for (const char of chunk.toString("utf8")) {
        if (char === "\u0003") return finish(new Error("Операция отменена."));
        if (char === "\r" || char === "\n") return finish();
        if (char === "\u007f" || char === "\b") value = value.slice(0, -1);
        else if (char >= " " && char !== "\u007f") value += char;
      }
    };
    stdin.setRawMode(true);
    stdin.resume();
    stdin.on("data", onData);
  });
}

async function ensureOperator(pool, actorUserId, role, confirmation) {
  const flags = await pool.query(
    "SELECT current_user AS current_user, r.rolsuper, r.rolbypassrls " +
    "FROM pg_roles r WHERE r.rolname = current_user"
  );
  const operator = flags.rows[0];
  if (!operator || operator.current_user !== "school_owner" || operator.rolsuper || operator.rolbypassrls) {
    throw new Error("Операторское подключение должно быть school_owner без SUPERUSER/BYPASSRLS.");
  }

  if (!actorUserId) {
    if (role !== "owner" || confirmation !== "GRANT SCHOOL OWNER") {
      throw new Error("Только первичное создание owner допускает отсутствие actor ID.");
    }
    const owners = await pool.query(
      "SELECT count(*)::int AS count FROM school.user_role_assignments " +
      "WHERE role = 'owner' AND scope_type = 'school' AND revoked_at IS NULL"
    );
    if (owners.rows[0]?.count !== 0) {
      throw new Error("Первичный owner уже существует. Укажите ID действующего owner/admin.");
    }
    return null;
  }

  const actor = await pool.query(
    'SELECT ura.role FROM school.user_role_assignments ura ' +
    'JOIN auth."user" u ON u.id = ura.user_id ' +
    "WHERE ura.user_id = $1 AND ura.scope_type = 'school' AND ura.revoked_at IS NULL " +
    "AND ura.role IN ('owner', 'admin') AND COALESCE(u.banned, false) = false LIMIT 1",
    [actorUserId]
  );
  if (actor.rowCount !== 1) {
    throw new Error("Операцию должен подтверждать существующий и не заблокированный школьный owner/admin.");
  }
  return actorUserId;
}

async function ensureRelationship(pool, role, relationshipId) {
  if (role === "trainer") {
    const result = await pool.query(
      "SELECT 1 FROM school.training_groups WHERE group_id = $1 AND status = 'active'",
      [relationshipId]
    );
    if (!result.rowCount) throw new Error("Активная учебная группа не найдена.");
  } else if (role === "parent") {
    const result = await pool.query(
      "SELECT 1 FROM school.families WHERE family_id = $1 AND status = 'active'",
      [relationshipId]
    );
    if (!result.rowCount) throw new Error("Активная семья не найдена.");
  } else if (role === "student") {
    const result = await pool.query(
      "SELECT 1 FROM school.pupils WHERE pupil_id = $1 AND status = 'active'",
      [relationshipId]
    );
    if (!result.rowCount) throw new Error("Активный ученик не найден.");
  }
}

async function recheckGrantInsideTransaction(client, data) {
  if (!data.actorUserId) {
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtext('voinsvetaru:first-school-owner'))"
    );
    const ownerCount = await client.query(
      "SELECT count(*)::int AS count FROM school.user_role_assignments " +
      "WHERE role = 'owner' AND scope_type = 'school' AND revoked_at IS NULL"
    );
    if (ownerCount.rows[0]?.count !== 0) {
      throw new Error("Первичный owner уже создан другим оператором.");
    }
  } else {
    const actor = await client.query(
      'SELECT ura.assignment_id FROM school.user_role_assignments ura ' +
      'JOIN auth."user" u ON u.id = ura.user_id ' +
      "WHERE ura.user_id = $1 AND ura.scope_type = 'school' AND ura.revoked_at IS NULL " +
      "AND ura.role IN ('owner', 'admin') AND COALESCE(u.banned, false) = false " +
      "LIMIT 1 FOR UPDATE OF ura",
      [data.actorUserId]
    );
    if (!actor.rowCount) {
      throw new Error("Полномочия owner/admin были отозваны до завершения операции.");
    }
  }

  if (data.role === "trainer") {
    const group = await client.query(
      "SELECT group_id FROM school.training_groups WHERE group_id = $1 AND status = 'active' FOR SHARE",
      [data.relationshipId]
    );
    if (!group.rowCount) throw new Error("Группа стала недоступна до завершения назначения.");
  } else if (data.role === "parent") {
    const family = await client.query(
      "SELECT family_id FROM school.families WHERE family_id = $1 AND status = 'active' FOR SHARE",
      [data.relationshipId]
    );
    if (!family.rowCount) throw new Error("Семья стала недоступна до завершения назначения.");
  } else if (data.role === "student") {
    const pupil = await client.query(
      "SELECT pupil_id FROM school.pupils WHERE pupil_id = $1 AND status = 'active' FOR SHARE",
      [data.relationshipId]
    );
    if (!pupil.rowCount) throw new Error("Ученик стал недоступен до завершения назначения.");
  }
}

export async function provisionSchoolUser({ authApi, pool, input, password }) {
  if (!authApi || !pool) throw new Error("Auth API and operator pool are required.");
  if (typeof password !== "string" || password.length < 16 || password.length > 128) {
    throw new Error("Временный пароль должен содержать от 16 до 128 символов.");
  }
  const data = validateProvisionInput(input);

  await ensureOperator(pool, data.actorUserId, data.role, data.confirmation);
  await ensureRelationship(pool, data.role, data.relationshipId);

  const duplicate = await pool.query(
    'SELECT 1 FROM auth."user" WHERE lower(email) = $1 LIMIT 1',
    [data.email]
  );
  if (duplicate.rowCount) throw new Error("Учётная запись с таким e-mail уже существует.");

  // This call is only made from this terminal-only operator tool, without an HTTP route.
  // The Better Auth Admin API hashes the password and stores only the credential hash.
  const created = await authApi.createUser({
    body: {
      name: data.name,
      email: data.email,
      password,
      role: "user"
    }
  });
  const userId = created?.user?.id || created?.id;
  if (!userId) throw new Error("Better Auth не вернул ID новой учётной записи.");

  try {
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      await recheckGrantInsideTransaction(client, data);
      const assignment = await client.query(
        "INSERT INTO school.user_role_assignments " +
        "(user_id, role, scope_type, scope_id, granted_by) " +
        "VALUES ($1, $2, 'school', NULL, $3) RETURNING assignment_id",
        [userId, data.role, data.actorUserId || "bootstrap-cli"]
      );
      const assignmentId = assignment.rows[0]?.assignment_id;
      if (!assignmentId) throw new Error("Не удалось создать школьное назначение роли.");

      let relationId = null;
      if (data.role === "trainer") {
        const relation = await client.query(
          "INSERT INTO school.group_trainer_assignments (group_id, trainer_user_id) " +
          "VALUES ($1, $2) RETURNING trainer_assignment_id",
          [data.relationshipId, userId]
        );
        relationId = relation.rows[0]?.trainer_assignment_id || null;
      } else if (data.role === "parent") {
        const relation = await client.query(
          "INSERT INTO school.family_guardians (family_id, guardian_user_id, relationship_label) " +
          "VALUES ($1, $2, 'guardian') RETURNING guardian_link_id",
          [data.relationshipId, userId]
        );
        relationId = relation.rows[0]?.guardian_link_id || null;
      } else if (data.role === "student") {
        const relation = await client.query(
          "INSERT INTO school.student_identity_links (user_id, pupil_id) " +
          "VALUES ($1, $2) RETURNING student_link_id",
          [userId, data.relationshipId]
        );
        relationId = relation.rows[0]?.student_link_id || null;
      }

      await client.query(
        "INSERT INTO school.audit_events " +
        "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
        "VALUES ($1, $2, 'user_role_assignment', $3, $4, 'success')",
        [data.actorUserId, "school.role.granted." + data.role, assignmentId, randomUUID()]
      );
      if (relationId) {
        await client.query(
          "INSERT INTO school.audit_events " +
          "(actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
          "VALUES ($1, $2, 'user_relationship', $3, $4, 'success')",
          [data.actorUserId, "school.relationship.linked." + data.role, relationId, randomUUID()]
        );
      }
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    } finally {
      client.release();
    }
  } catch (error) {
    throw new Error(
      "Auth user created but school role/link was not granted. No school access is active. " +
      "That Auth account is unassigned and receives no school-data access; remove or ban it manually after reviewing the failed operation. Cause: " + error.message
    );
  }

  return { userId, role: data.role };
}

async function main() {
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    stdout.write("\nProvisioning пользователя школы «Воин Света»\n");
    stdout.write("Это локальная операторская операция. Пароль не выводится и не записывается в журнал.\n\n");
    const name = await rl.question("Имя пользователя: ");
    const email = await rl.question("E-mail: ");
    const role = (await rl.question("Роль (owner/admin/trainer/parent/student): ")).trim().toLowerCase();
    let relationshipId = "";
    if (role === "trainer") relationshipId = await rl.question("UUID активной группы: ");
    if (role === "parent") relationshipId = await rl.question("UUID активной семьи: ");
    if (role === "student") relationshipId = await rl.question("UUID активного ученика: ");
    const actorUserId = await rl.question("ID действующего owner/admin (первый owner — пусто): ");
    let confirmation = "";
    if (role === "owner") confirmation = await rl.question("Для подтверждения введите GRANT SCHOOL OWNER: ");
    else if (role === "admin") confirmation = await rl.question("Для подтверждения введите GRANT SCHOOL ADMIN: ");
    else confirmation = await rl.question("Для подтверждения введите PROVISION " + role.toUpperCase() + ": ");
    rl.close();

    const password = await readHidden("Временный пароль (не менее 16 символов, ввод скрыт): ");
    const repeatedPassword = await readHidden("Повторите временный пароль: ");
    if (password !== repeatedPassword) throw new Error("Пароли не совпали.");

    const result = await provisionSchoolUser({
      authApi: operatorAuth.api,
      pool: operatorPool,
      input: { name, email, role, relationshipId, actorUserId, confirmation },
      password
    });
    stdout.write("\nГотово. Учётная запись создана и школьная роль назначена.\n");
    stdout.write("User ID: " + result.userId + "\n");
    stdout.write("School role: " + result.role + "\n");
    stdout.write("Пароль не сохраняйте в Git/чате; передайте пользователю по отдельному защищённому каналу.\n");
  } finally {
    if (!rl.closed) rl.close();
    await operatorPool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    stdout.write("\nОшибка provisioning: " + error.message + "\n");
    process.exitCode = 1;
  });
}
