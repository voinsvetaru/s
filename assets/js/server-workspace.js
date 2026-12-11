const STAGES = [
  ["new", "Новое"],
  ["contacted", "Связались"],
  ["trial_booked", "Пробное назначено"],
  ["consultation_booked", "Консультация назначена"],
  ["offer_sent", "Предложение отправлено"],
  ["paid", "Оплачено"],
  ["lost", "Закрыто"]
];

const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[char]));

function createApi(apiBaseUrl) {
  const base = String(apiBaseUrl || "").trim().replace(/\/+$/, "");
  return async (path, options = {}) => {
    const headers = new Headers(options.headers || {});
    if (options.body !== undefined) headers.set("Content-Type", "application/json");
    let response;
    try {
      response = await fetch(base + path, {
        method: options.method || "GET",
        credentials: "include",
        cache: "no-store",
        headers,
        ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {})
      });
    } catch {
      throw new Error("Сервер недоступен. Проверьте соединение и повторите попытку.");
    }
    let body = {};
    try { body = await response.json(); } catch { /* Keep an empty response object. */ }
    if (!response.ok) {
      const error = new Error(response.status === 401
        ? "Требуется повторный вход."
        : response.status === 403
          ? "У этой учётной записи нет доступа к операции."
          : "Не удалось выполнить операцию. Повторите попытку.");
      error.status = response.status;
      error.code = body.error?.code || "REQUEST_FAILED";
      throw error;
    }
    return body;
  };
}

function renderLogin(root, api, notice = "") {
  root.innerHTML = `
    <main class="server-login-page">
      <section class="server-login-card">
        <div class="site-seal">武</div>
        <p class="server-eyebrow">ВОИН СВЕТА · ЗАЩИЩЁННЫЙ ДОСТУП</p>
        <h1>Вход в рабочее пространство</h1>
        <p class="server-muted">Используйте учётную запись, созданную администратором школы.</p>
        <form id="server-login-form">
          <label for="server-login-email">E-mail</label>
          <input id="server-login-email" name="email" type="email" autocomplete="username" required maxlength="254">
          <label for="server-login-password">Пароль</label>
          <input id="server-login-password" name="password" type="password" autocomplete="current-password" required minlength="12" maxlength="128">
          <button class="site-btn site-btn-primary" type="submit">Войти</button>
          <p class="server-form-message" id="server-login-message" role="status" aria-live="polite">${escapeHtml(notice)}</p>
        </form>
        <a class="server-back-link" href="#/home">← Вернуться на публичный сайт</a>
      </section>
    </main>`;

  const form = root.querySelector("#server-login-form");
  const message = root.querySelector("#server-login-message");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    const data = new FormData(form);
    const email = String(data.get("email") || "").trim();
    const password = String(data.get("password") || "");
    button.disabled = true;
    button.textContent = "Проверяем…";
    message.textContent = "";
    try {
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email, password, rememberMe: false }
      });
      await loadWorkspace(root, api);
    } catch (error) {
      message.textContent = error.status === 401
        ? "Не удалось войти. Проверьте e-mail и пароль."
        : error.message || "Ошибка входа. Повторите попытку.";
      button.disabled = false;
      button.textContent = "Войти";
      form.elements.password.value = "";
      form.elements.password.focus();
    }
  });
}

function renderWorkspaceShell(root, user) {
  root.innerHTML = `
    <div class="server-workspace">
      <header class="server-workspace-header">
        <a class="server-workspace-brand" href="#/home"><span class="site-seal">武</span><span><b>ВОИН СВЕТА</b><small>ЗАЩИЩЁННОЕ ПРОСТРАНСТВО</small></span></a>
        <div class="server-workspace-user">
          <span>${escapeHtml(user.name || user.email)}</span>
          <button class="site-btn site-btn-light site-btn-compact" id="server-logout">Выйти</button>
        </div>
      </header>
      <main class="server-workspace-main">
        <div class="workspace-page-heading">
          <div><p class="server-eyebrow">СЕРВЕРНАЯ CRM</p><h1>Обращения</h1><p>Данные загружаются из защищённого API.</p></div>
        </div>
        <p id="server-workspace-message" class="server-form-message" role="status" aria-live="polite"></p>
        <section id="server-workspace-content" class="server-workspace-content">
          <div class="workspace-empty">Загружаем данные…</div>
        </section>
      </main>
    </div>`;
}

function renderNoPermission(root, user, roles) {
  const content = root.querySelector("#server-workspace-content");
  content.innerHTML = `
    <div class="workspace-notice">
      <h2>Кабинет этой роли ещё не подключён</h2>
      <p>Вход выполнен для ${escapeHtml(user.name || user.email)}. Сервер подтвердил роли: ${escapeHtml(roles.join(", ") || "нет назначенных ролей")}.</p>
      <p>Доступ к данным не предоставлен. Родительские, ученические и тренерские кабинеты будут подключаться отдельными модулями с проверкой семейных и групповых связей.</p>
    </div>`;
}

function renderLeads(content, items) {
  const rows = items.map((lead) => {
    const stageOptions = STAGES.map(([value, label]) =>
      `<option value="${value}" ${lead.stage === value ? "selected" : ""}>${label}</option>`
    ).join("");
    const contact = [lead.phone, lead.email].filter(Boolean).join(" · ");
    const date = lead.created_at ? new Intl.DateTimeFormat("ru-RU", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Europe/Moscow"
    }).format(new Date(lead.created_at)) : "—";
    return `
      <tr>
        <td><b>${escapeHtml(lead.contact_name)}</b><small class="server-lead-contact">${escapeHtml(contact || "Контакт не указан")}</small></td>
        <td>${escapeHtml(lead.product_id)}</td>
        <td><select class="server-stage-select" data-lead-id="${escapeHtml(lead.lead_id)}" aria-label="Статус обращения">${stageOptions}</select></td>
        <td>${escapeHtml(date)}</td>
      </tr>`;
  }).join("");

  content.innerHTML = `
    <div class="server-table-summary"><b>${items.length}</b> последних обращений <span>· ограничение API: 100 записей</span></div>
    <div class="workspace-table-wrap">
      <table class="workspace-table server-leads-table">
        <thead><tr><th>Контакт</th><th>Продукт</th><th>Статус</th><th>Поступило (МСК)</th></tr></thead>
        <tbody>${rows || '<tr><td colspan="4" class="empty-cell">Обращений пока нет.</td></tr>'}</tbody>
      </table>
    </div>`;
}

async function loadWorkspace(root, api) {
  let response;
  try {
    response = await api("/api/v1/me");
  } catch (error) {
    if (error.status === 401) {
      renderLogin(root, api, "Сессия не найдена. Войдите в систему.");
      return;
    }
    root.innerHTML = `<main class="server-login-page"><section class="server-login-card"><h1>Не удалось подключиться</h1><p>${escapeHtml(error.message)}</p><a class="site-btn site-btn-primary" href="#/home">Вернуться на сайт</a></section></main>`;
    return;
  }

  renderWorkspaceShell(root, response.user || {});
  root.querySelector("#server-logout").addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    try { await api("/api/auth/sign-out", { method: "POST", body: {} }); } catch { /* Clear local UI even if the session has expired. */ }
    renderLogin(root, api, "Вы вышли из системы.");
  });

  if (!response.capabilities?.can_manage_leads) {
    renderNoPermission(root, response.user || {}, response.roles || []);
    return;
  }

  const content = root.querySelector("#server-workspace-content");
  const message = root.querySelector("#server-workspace-message");
  try {
    const result = await api("/api/v1/admin/leads");
    renderLeads(content, result.items || []);
  } catch (error) {
    if (error.status === 401) {
      renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      return;
    }
    message.textContent = error.message;
    content.innerHTML = "";
  }

  content.addEventListener("change", async (event) => {
    const select = event.target.closest("[data-lead-id]");
    if (!select) return;
    select.disabled = true;
    message.textContent = "Сохраняем статус…";
    try {
      await api("/api/v1/admin/leads/" + encodeURIComponent(select.dataset.leadId), {
        method: "PATCH",
        body: { stage: select.value }
      });
      message.textContent = "Статус обращения обновлён.";
    } catch (error) {
      message.textContent = error.message;
      try {
        const fresh = await api("/api/v1/admin/leads");
        renderLeads(content, fresh.items || []);
      } catch { /* Keep the error visible; do not fabricate local state. */ }
    } finally {
      select.disabled = false;
    }
  });
}

export function mountServerWorkspace(root, runtimeConfig = {}) {
  const api = createApi(runtimeConfig.apiBaseUrl || "");
  loadWorkspace(root, api).catch(() => renderLogin(root, api, "Ошибка загрузки защищённого пространства."));
}
