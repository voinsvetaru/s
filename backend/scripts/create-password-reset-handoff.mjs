import { randomUUID } from "node:crypto";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";
import { pathToFileURL } from "node:url";
import { config } from "../src/config.mjs";
import { auth as operatorAuth, operatorPool, consumePasswordResetHandoff } from "../src/auth-operator.mjs";

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ACTOR_RE = /^[A-Za-z0-9_-]{8,128}$/;

export function validateRecoveryInput(input) {
  const email = String(input?.email || "").trim().toLowerCase();
  const actorUserId = String(input?.actorUserId || "").trim();
  const confirmation = String(input?.confirmation || "").trim();
  if (email.length > 254 || !EMAIL_RE.test(email)) throw new Error("Проверьте формат e-mail.");
  if (!ACTOR_RE.test(actorUserId)) throw new Error("ID действующего owner/admin должен содержать 8–128 допустимых символов.");
  if (confirmation !== "ISSUE PASSWORD RESET HANDOFF") throw new Error("Подтверждение не совпало.");
  return { email, actorUserId };
}

export function validateResetRedirect(redirectTo, trustedOrigins) {
  let parsed;
  try { parsed = new URL(String(redirectTo || "")); } catch { throw new Error("PASSWORD_RESET_REDIRECT_URL must be a valid absolute URL."); }
  const trusted = Array.isArray(trustedOrigins) && trustedOrigins.includes(parsed.origin);
  const secure = parsed.protocol === "https:" || (parsed.protocol === "http:" && ["localhost", "127.0.0.1"].includes(parsed.hostname));
  if (!trusted || !secure || parsed.username || parsed.password || parsed.hash || parsed.search) {
    throw new Error("Password reset redirect must use an exact trusted HTTPS origin and contain no credentials, query or fragment.");
  }
  return parsed.toString();
}

export async function issuePasswordResetHandoff({ authApi, pool, input, getHandoffUrl, redirectTo }) {
  const data = validateRecoveryInput(input);
  const target = validateResetRedirect(redirectTo, input.trustedOrigins);
  const actor = await pool.query(
    "SELECT ura.role FROM school.user_role_assignments ura JOIN auth.\"user\" u ON u.id = ura.user_id " +
    "WHERE ura.user_id = $1 AND ura.scope_type = 'school' AND ura.revoked_at IS NULL " +
    "AND ura.role IN ('owner', 'admin') AND COALESCE(u.banned, false) = false LIMIT 1",
    [data.actorUserId]
  );
  if (!actor.rowCount) throw new Error("Операцию должен подтверждать активный, не заблокированный школьный owner/admin.");

  const account = await pool.query(
    "SELECT id FROM auth.\"user\" WHERE lower(email) = lower($1) AND COALESCE(banned, false) = false LIMIT 1",
    [data.email]
  );
  await authApi.requestPasswordReset({ body: { email: data.email, redirectTo: target } });
  const handoff = getHandoff();
  if (!handoff?.token || !account.rowCount) return { issued: false };
  const resetUrl = new URL(target);
  resetUrl.searchParams.set("token", handoff.token);

  const requestId = randomUUID();
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      "INSERT INTO school.audit_events (actor_user_id, action, resource_type, resource_id, request_id, outcome) " +
      "VALUES ($1, 'school.account_recovery.handoff_created', 'auth_user', $2, $3, 'success')",
      [data.actorUserId, account.rows[0].id, requestId]
    );
    await client.query("COMMIT");
  } catch (error) {
    try { await client.query("ROLLBACK"); } catch { /* Preserve original error. */ }
    throw error;
  } finally {
    client.release();
  }
  return { issued: true, userId: account.rows[0].id, resetUrl: resetUrl.toString() };
}

async function main() {
  const redirectTo = process.env.PASSWORD_RESET_REDIRECT_URL || "";
  const rl = createInterface({ input: stdin, output: stdout });
  try {
    stdout.write("\nОдноразовая ссылка восстановления — школа «Воин Света»\n");
    stdout.write("Только локальная операторская процедура. Письмо не отправляется.\n");
    stdout.write("Перед продолжением независимо подтвердите личность пользователя по известному школе каналу.\n");
    stdout.write("ID оператора проверяется по активной школьной роли, но ввод ID в терминале сам по себе не является аутентификацией человека.\n\n");
    const email = await rl.question("E-mail учётной записи: ");
    const actorUserId = await rl.question("ID действующего owner/admin: ");
    const confirmation = await rl.question("Введите ISSUE PASSWORD RESET HANDOFF: ");
    rl.close();

    const result = await issuePasswordResetHandoff({
      authApi: operatorAuth.api,
      pool: operatorPool,
      input: { email, actorUserId, confirmation, trustedOrigins: config.trustedOrigins },
      getHandoff: consumePasswordResetHandoff,
      redirectTo
    });
    if (!result.issued) {
      stdout.write("\nСсылка не создана. Если учётная запись существует и активна, повторите процедуру после проверки адреса.\n");
      return;
    }
    stdout.write("\nСсылка создана. Она действует 15 минут и может быть использована один раз.\n");
    stdout.write("Передайте её пользователю только через независимо подтверждённый защищённый канал.\n");
    stdout.write("ONE-TIME RESET URL (не сохраняйте в Git, тикеты или общие чаты):\n");
    stdout.write(result.resetUrl + "\n");
    stdout.write("После успешного сброса Better Auth отзывает все активные сессии пользователя.\n");
  } finally {
    if (!rl.closed) rl.close();
    await operatorPool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    stdout.write("\nОшибка восстановления: " + error.message + "\n");
    process.exitCode = 1;
  });
}
