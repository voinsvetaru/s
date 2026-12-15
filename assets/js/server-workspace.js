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
          : response.status >= 400 && response.status < 500 && typeof body.error?.message === "string"
            ? body.error.message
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
        <p class="server-muted">Используйте учётную запись, созданную администратором школы. Если вы забыли пароль, обратитесь к администратору для получения одноразовой ссылки восстановления.</p>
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

function renderWorkspaceShell(root, user, roles = []) {
  const canManageLeads = roles.includes("owner") || roles.includes("admin");
  const title = canManageLeads ? "Обращения" : roles.includes("trainer") ? "Кабинет тренера" : roles.includes("parent") ? "Кабинет родителя" : roles.includes("student") ? "Кабинет ученика" : "Рабочее пространство";
  const eyebrow = canManageLeads ? "СЕРВЕРНАЯ CRM" : "ЗАЩИЩЁННЫЙ КАБИНЕТ";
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
          <div><p class="server-eyebrow">${eyebrow}</p><h1>${title}</h1><p>Данные загружаются из защищённого API.</p></div>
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


function createNode(tag, className = "", value = null) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (value !== null && value !== undefined) node.textContent = String(value);
  return node;
}

function appendInfoCards(content, heading, records, titleKey, statusKey, emptyText) {
  const section = createNode("section", "server-role-section");
  section.append(createNode("h2", "", heading));
  const grid = createNode("div", "server-role-grid");
  if (!records.length) {
    grid.append(createNode("p", "server-empty-state", emptyText));
  } else {
    for (const record of records) {
      const card = createNode("article", "server-role-card");
      card.append(createNode("h3", "", record[titleKey] || "—"));
      if (statusKey) card.append(createNode("span", "server-state-chip", record[statusKey] || "—"));
      grid.append(card);
    }
  }
  section.append(grid);
  content.append(section);
}

function appendDataTable(content, heading, headers, rows, emptyText) {
  const section = createNode("section", "server-role-section");
  section.append(createNode("h2", "", heading));
  if (!rows.length) {
    section.append(createNode("p", "server-empty-state", emptyText));
    content.append(section);
    return;
  }
  const wrap = createNode("div", "workspace-table-wrap");
  const table = createNode("table", "workspace-table server-role-table");
  const thead = createNode("thead");
  const headerRow = createNode("tr");
  for (const header of headers) headerRow.append(createNode("th", "", header));
  thead.append(headerRow);
  table.append(thead);
  const tbody = createNode("tbody");
  for (const values of rows) {
    const tr = createNode("tr");
    for (const value of values) {
      const td = createNode("td");
      if (value instanceof Node) td.append(value);
      else td.textContent = value === null || value === undefined || value === "" ? "—" : String(value);
      tr.append(td);
    }
    tbody.append(tr);
  }
  table.append(tbody);
  wrap.append(table);
  section.append(wrap);
  content.append(section);
}

function formatPortalDate(value, withTime = true) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("ru-RU", {
    dateStyle: "medium",
    ...(withTime ? { timeStyle: "short" } : {}),
    timeZone: "Europe/Moscow"
  }).format(date);
}

const ATTENDANCE_LABELS = {
  not_marked: "Не отмечено",
  present: "Присутствовал",
  absent: "Отсутствовал",
  late: "Опоздал",
  excused: "Уважительная причина"
};

function renderFamilyPortal(content, data, roles) {
  content.replaceChildren();
  const title = roles.includes("parent") && roles.includes("student")
    ? "Кабинет семьи и ученика"
    : roles.includes("parent") ? "Кабинет родителя" : "Кабинет ученика";
  const intro = createNode("section", "server-role-intro");
  intro.append(createNode("p", "server-eyebrow", title.toUpperCase()));
  intro.append(createNode("h2", "", "Мои занятия"));
  intro.append(createNode("p", "", "Отображаются только участники, группы и занятия, связанные с вашей учётной записью."));
  content.append(intro);

  appendInfoCards(content, "Ученики", data.pupils, "display_name", "status", "Привязанных учеников пока нет.");
  appendInfoCards(content, "Семьи", data.families, "family_label", "status", "Семейные связи не назначены.");
  appendInfoCards(content, "Группы", data.groups, "group_name", "status", "Активных групп пока нет.");

  const groupNames = new Map((data.groups || []).map((group) => [group.group_id, group.group_name]));
  const sessionRows = (data.sessions || [])
    .slice()
    .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at))
    .map((session) => [
      groupNames.get(session.group_id) || "Группа",
      formatPortalDate(session.starts_at),
      session.location_label || "—",
      session.status || "—"
    ]);
  appendDataTable(content, "Расписание", ["Группа", "Дата и время (МСК)", "Место", "Статус"], sessionRows, "Занятия пока не назначены.");

  const pupilNames = new Map((data.pupils || []).map((pupil) => [pupil.pupil_id, pupil.display_name]));
  const sessions = new Map((data.sessions || []).map((session) => [session.session_id, session]));
  const attendanceRows = (data.attendance || []).map((record) => {
    const session = sessions.get(record.session_id);
    return [
      pupilNames.get(record.pupil_id) || "Участник",
      session ? formatPortalDate(session.starts_at) : "Занятие",
      ATTENDANCE_LABELS[record.status] || record.status
    ];
  });
  appendDataTable(content, "Посещаемость", ["Ученик", "Занятие", "Отметка"], attendanceRows, "Записей посещаемости пока нет.");

  const membershipRows = (data.memberships || []).map((membership) => [
    pupilNames.get(membership.pupil_id) || "Ученик",
    groupNames.get(membership.group_id) || "Группа",
    membership.effective_status || membership.status,
    [membership.starts_on || "без даты", membership.ends_on || "без даты"].join(" — ")
  ]);
  appendDataTable(content, "История абонементов", ["Ученик", "Группа", "Статус", "Период"], membershipRows, "Истории абонементов пока нет.");

  const eventRows = (data.membershipEvents || []).flatMap((entry) => (entry.events || []).map((event) => [
    pupilNames.get(entry.membership.pupil_id) || "Ученик",
    groupNames.get(entry.membership.group_id) || "Группа",
    ({ created: "Создан", paused: "Приостановлен", resumed: "Возобновлён", completed: "Завершён", cancelled: "Отменён", date_adjusted: "Изменены даты", expired: "Истёк", renewed: "Продлён" })[event.event_type] || event.event_type,
    formatPortalDate(event.created_at)
  ]));
  appendDataTable(content, "История изменений абонементов", ["Ученик", "Группа", "Событие", "Дата"], eventRows, "Событий пока нет.");

  const bookingRows = (data.bookings || []).map((booking) => {
    const session = sessions.get(booking.session_id);
    const cancel = createNode("button", "site-btn site-btn-light site-btn-compact", "Отменить");
    cancel.type = "button";
    cancel.dataset.bookingCancel = booking.session_booking_id;
    cancel.disabled = !booking.can_cancel || !["requested", "confirmed"].includes(booking.status);
    return [pupilNames.get(booking.pupil_id) || "Ученик", session ? formatPortalDate(session.starts_at) : "Занятие", booking.status, cancel];
  });
  appendDataTable(content, "Мои записи на занятия", ["Ученик", "Занятие", "Статус", "Действие"], bookingRows, "Записей на занятия пока нет.");

  const form = createNode("form", "server-role-section server-booking-request");
  form.dataset.sessionBookingForm = "true";
  form.append(createNode("h2", "", "Запросить место на занятии"));
  const pupilSelect = createNode("select", "server-admin-text-control");
  pupilSelect.name = "pupil_id";
  pupilSelect.required = true;
  for (const pupil of data.pupils || []) {
    const option = createNode("option", "", pupil.display_name);
    option.value = pupil.pupil_id;
    pupilSelect.append(option);
  }
  const sessionSelect = createNode("select", "server-admin-text-control");
  sessionSelect.name = "session_id";
  sessionSelect.required = true;
  for (const session of (data.sessions || []).filter((item) => item.status === "scheduled")) {
    const option = createNode("option", "", (groupNames.get(session.group_id) || "Группа") + " · " + formatPortalDate(session.starts_at));
    option.value = session.session_id;
    sessionSelect.append(option);
  }
  const submit = createNode("button", "site-btn site-btn-primary", "Отправить запрос");
  submit.type = "submit";
  submit.disabled = !pupilSelect.options.length || !sessionSelect.options.length;
  form.append(createNode("label", "", "Ученик"), pupilSelect, createNode("label", "", "Занятие"), sessionSelect, submit);
  content.append(form);
}

async function loadFamilyPortal(content, api, roles) {
  const results = await Promise.all([
    api("/api/v1/me/pupils"),
    api("/api/v1/me/families"),
    api("/api/v1/me/groups"),
    api("/api/v1/me/sessions"),
    api("/api/v1/me/attendance"),
    api("/api/v1/me/session-bookings"),
    api("/api/v1/me/group-memberships")
  ]);
  const memberships = results[6].items || [];
  const membershipEvents = await Promise.all(memberships.map(async (membership) => ({
    membership,
    events: (await api("/api/v1/me/group-memberships/" + encodeURIComponent(membership.group_membership_id) + "/events")).items || []
  })));
  renderFamilyPortal(content, {
    pupils: results[0].items || [],
    families: results[1].items || [],
    groups: results[2].items || [],
    sessions: results[3].items || [],
    attendance: results[4].items || [],
    bookings: results[5].items || [],
    memberships,
    membershipEvents
  }, roles);
  content.addEventListener("submit", async (event) => {
    const form = event.target.closest("[data-session-booking-form]");
    if (!form) return;
    event.preventDefault();
    const button = form.querySelector("button[type=submit]");
    const message = content.closest(".server-workspace")?.querySelector("#server-workspace-message");
    button.disabled = true;
    try {
      await api("/api/v1/me/session-bookings", {
        method: "POST",
        body: { session_id: form.elements.session_id.value, pupil_id: form.elements.pupil_id.value, idempotency_key: crypto.randomUUID() }
      });
      if (message) message.textContent = "Запрос записи отправлен администратору. Статус обновится после следующей загрузки кабинета.";
      form.reset();
    } catch (error) {
      if (message) message.textContent = error.message;
      button.disabled = false;
    }
  });
  content.addEventListener("click", async (event) => {
    const button = event.target.closest("[data-booking-cancel]");
    if (!button) return;
    button.disabled = true;
    try {
      await api("/api/v1/me/session-bookings/" + encodeURIComponent(button.dataset.bookingCancel) + "/cancel", { method: "POST", body: {} });
      button.textContent = "Отменено";
      button.disabled = true;
    } catch (error) {
      const message = content.closest(".server-workspace")?.querySelector("#server-workspace-message");
      if (message) message.textContent = error.message;
      button.disabled = false;
    }
  });
}

function renderTrainerPortal(content, groups, sessions, attendance, api, message) {
  content.replaceChildren();
  const intro = createNode("section", "server-role-intro");
  intro.append(createNode("p", "server-eyebrow", "ТРЕНЕР"));
  intro.append(createNode("h2", "", "Мои группы и посещаемость"));
  intro.append(createNode("p", "", "Список ограничен активными назначениями. Отметки сохраняются на сервере и записываются в журнал действий."));
  content.append(intro);

  for (const group of groups) {
    const groupSection = createNode("section", "server-role-section server-trainer-group");
    const groupHeading = createNode("div", "server-trainer-group-heading");
    groupHeading.append(createNode("h2", "", group.group_name || "Группа"));
    groupHeading.append(createNode("span", "server-state-chip", group.status || "—"));
    groupSection.append(groupHeading);
    const groupSessions = sessions.filter((session) => session.group_id === group.group_id)
      .sort((a, b) => new Date(a.starts_at) - new Date(b.starts_at));

    if (!groupSessions.length) {
      groupSection.append(createNode("p", "server-empty-state", "Для этой группы пока нет занятий."));
    }

    for (const session of groupSessions) {
      const sessionCard = createNode("article", "server-session-card");
      const sessionHeading = createNode("div", "server-session-heading");
      const sessionDetails = createNode("div");
      sessionDetails.append(createNode("b", "", formatPortalDate(session.starts_at)));
      sessionDetails.append(createNode("small", "", session.location_label || "Место не указано"));
      sessionHeading.append(sessionDetails);
      sessionHeading.append(createNode("span", "server-state-chip", session.status || "—"));
      sessionCard.append(sessionHeading);

      const rows = [];
      for (const member of group.members || []) {
        const attendanceRecord = attendance.find((record) =>
          record.session_id === session.session_id && record.pupil_id === member.pupil_id
        );
        const currentStatus = attendanceRecord?.status || "not_marked";
        const control = createNode("select", "server-attendance-select");
          control.setAttribute("aria-label", "Посещаемость: " + (member.display_name || "ученик"));
          const attendanceLocked = member.membership_status !== "active" || session.status === "cancelled";
          control.disabled = attendanceLocked;
          if (session.status === "cancelled") {
            control.title = "Занятие отменено. Тренер не может изменять посещаемость.";
          } else if (member.membership_status !== "active") {
            control.title = "Отметка доступна только для активных участников группы.";
          }
          for (const [value, label] of Object.entries(ATTENDANCE_LABELS)) {
            const option = createNode("option", "", label);
            option.value = value;
            option.selected = currentStatus === value;
            control.append(option);
          }
          let previous = currentStatus;
          control.addEventListener("change", async () => {
            control.disabled = true;
            message.textContent = "Сохраняем посещаемость…";
            try {
              await api("/api/v1/trainer/attendance", {
                method: "PATCH",
                body: {
                  session_id: session.session_id,
                  pupil_id: member.pupil_id,
                  status: control.value
                }
              });
              previous = control.value;
              message.textContent = "Отметка посещаемости сохранена.";
            } catch (error) {
              control.value = previous;
              message.textContent = error.message;
            } finally {
              control.disabled = attendanceLocked;
            }
          });
        rows.push([member.display_name || "Ученик", member.membership_status || member.pupil_status || "—", control]);
      }
      appendDataTable(sessionCard, "Состав группы", ["Ученик", "Статус участия", "Посещаемость"], rows, "В группе пока нет участников.");
      groupSection.append(sessionCard);
    }
    content.append(groupSection);
  }

  if (!groups.length) content.append(createNode("p", "server-empty-state", "За вашей учётной записью пока не закреплены группы."));
}

async function loadTrainerPortal(content, api) {
  const groupResult = await api("/api/v1/me/groups");
  const results = await Promise.all([
    api("/api/v1/me/sessions"),
    api("/api/v1/me/attendance")
  ]);
  const groups = await Promise.all((groupResult.items || []).map(async (group) => {
    const members = await api("/api/v1/me/groups/" + encodeURIComponent(group.group_id) + "/members");
    return { ...group, members: members.items || [] };
  }));
  renderTrainerPortal(
    content,
    groups,
    results[0].items || [],
    results[1].items || [],
    api,
    document.querySelector("#server-workspace-message")
  );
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


function makeAdminField(labelText, name, type = "text", options = {}) {
  const wrapper = createNode("label", "server-admin-field");
  wrapper.append(createNode("span", "", labelText));
  let input;
  if (type === "select") {
    input = createNode("select", "server-admin-control");
    input.name = name;
    for (const optionData of options.options || []) {
      const option = createNode("option", "", optionData.label);
      option.value = optionData.value;
      input.append(option);
    }
  } else {
    input = createNode("input", "server-admin-control");
    input.type = type;
    input.name = name;
    if (options.required) input.required = true;
    if (options.maxLength) input.maxLength = options.maxLength;
    if (options.minLength) input.minLength = options.minLength;
    if (options.step) input.step = options.step;
  }
  if (type === "select" && options.required) input.required = true;
  wrapper.append(input);
  return wrapper;
}

function appendAdminForm(panel, title, action, fields, submitLabel = "Создать") {
  const form = createNode("form", "server-admin-form");
  form.dataset.adminSchoolAction = action;
  form.append(createNode("h3", "", title));
  const grid = createNode("div", "server-admin-form-grid");
  for (const field of fields) grid.append(field);
  form.append(grid);
  const footer = createNode("div", "server-admin-form-footer");
  const button = createNode("button", "site-btn site-btn-primary", submitLabel);
  button.type = "submit";
  footer.append(button);
  form.append(footer);
  panel.append(form);
}

export function dateTimeMoscow(value) {
  if (!value) return "";
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}$/.test(value)) return value + ":00+03:00";
  if (/^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}$/.test(value)) return value + "+03:00";
  return value;
}

export function dateTimeLocalMoscow(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Moscow",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23"
  }).formatToParts(date);
  const values = Object.fromEntries(
    parts.filter((item) => item.type !== "literal").map((item) => [item.type, item.value])
  );
  return values.year + "-" + values.month + "-" + values.day + "T" + values.hour + ":" + values.minute;
}

function adminFieldValue(record, field) {
  const value = record[field.name];
  if (value === null || value === undefined) return "";
  if (field.type === "date") return String(value).slice(0, 10);
  if (field.type === "datetime-local") return dateTimeLocalMoscow(value);
  return String(value);
}

function appendAdminStatusList(panel, heading, records, resource, idKey, labelKey, statuses, editableField = null, extraFields = []) {
  const section = createNode("section", "server-admin-records-section");
  section.append(createNode("h3", "", heading));
  if (!records.length) {
    section.append(createNode("p", "server-empty-state", "Записей пока нет."));
    panel.append(section);
    return;
  }
  const list = createNode("div", "server-admin-record-list");
  for (const record of records) {
    const row = createNode("div", "server-admin-record-row server-admin-editable-record");
    if (editableField) {
      const input = createNode("input", "server-admin-control server-admin-text-control");
      input.type = "text";
      input.name = editableField;
      input.value = record[labelKey] || "";
      input.maxLength = editableField === "family_label" ? 80 : editableField === "display_name" ? 120 : 100;
      input.minLength = 2;
      input.dataset.minLength = "2";
      input.dataset.adminUpdateResource = resource;
      input.dataset.adminUpdateId = record[idKey];
      input.dataset.adminUpdateField = editableField;
      input.dataset.currentValue = record[labelKey] || "";
      input.setAttribute("aria-label", "Изменить: " + heading + " — " + (record[labelKey] || "запись"));
      row.append(input);
    } else {
      row.append(createNode("b", "server-admin-record-name", record[labelKey] || "—"));
    }
    const select = createNode("select", "server-admin-control server-admin-status-control");
    select.dataset.adminUpdateResource = resource;
    select.dataset.adminUpdateId = record[idKey];
    select.dataset.currentStatus = record.status || "";
    select.setAttribute("aria-label", heading + ": статус — " + (record[labelKey] || "запись"));
    for (const status of statuses) {
      const option = createNode("option", "", status.label);
      option.value = status.value;
      option.selected = status.value === record.status;
      select.append(option);
    }
    row.append(select);

    if (extraFields.length) {
      const extras = createNode("div", "server-admin-inline-fields");
      for (const field of extraFields) {
        const wrapper = createNode("label", "server-admin-inline-field");
        wrapper.append(createNode("span", "", field.label));
        const input = createNode("input", "server-admin-control server-admin-extra-control");
        input.type = field.type;
        input.name = field.name;
        input.value = adminFieldValue(record, field);
        if (field.maxLength) input.maxLength = field.maxLength;
        if (field.required) input.required = true;
        if (field.step) input.step = field.step;
        input.dataset.adminUpdateResource = resource;
        input.dataset.adminUpdateId = record[idKey];
        input.dataset.adminUpdateField = field.name;
        input.dataset.currentValue = input.value;
        input.setAttribute("aria-label", field.label);
        extras.append(wrapper);
        wrapper.append(input);
      }
      row.append(extras);
    }
    list.append(row);
  }
  section.append(list);
  panel.append(section);
}

function appendAdminRevocableList(panel, heading, records, idKey, labelBuilder, pathBuilder) {
  const section = createNode("section", "server-admin-records-section");
  section.append(createNode("h3", "", heading));
  if (!records.length) {
    section.append(createNode("p", "server-empty-state", "Активных связей пока нет."));
    panel.append(section);
    return;
  }
  const list = createNode("div", "server-admin-record-list");
  for (const record of records) {
    const row = createNode("div", "server-admin-record-row server-admin-relation-row");
    const label = createNode("div", "server-admin-relation-label");
    label.append(createNode("b", "", labelBuilder(record)));
    const button = createNode("button", "site-btn site-btn-light site-btn-compact", "Отозвать связь");
    button.type = "button";
    button.dataset.adminRevokePath = pathBuilder(record[idKey]);
    button.setAttribute("aria-label", "Отозвать связь: " + labelBuilder(record));
    row.append(label, button);
    list.append(row);
  }
  section.append(list);
  panel.append(section);
}

function renderMembershipLifecyclePanel(content, memberships) {
  const section = createNode("section", "server-role-section server-membership-lifecycle");
  section.append(createNode("h2", "", "Жизненный цикл абонементов"));
  section.append(createNode("p", "server-admin-description",
    "Управление статусом, датами и продлением. Каждое действие фиксируется в неизменяемой истории."));
  if (!memberships.length) {
    section.append(createNode("p", "server-empty-state", "Абонементов пока нет."));
    content.append(section);
    return;
  }
  const list = createNode("div", "server-membership-lifecycle-list");
  for (const membership of memberships) {
    const card = createNode("article", "server-membership-lifecycle-card");
    const heading = createNode("div", "server-membership-lifecycle-heading");
    heading.append(createNode("b", "", (membership.display_name || "Ученик") + " · " + (membership.group_name || "Группа")));
    heading.append(createNode("span", "server-state-chip", membership.effective_status || membership.status));
    card.append(heading);
    card.append(createNode("p", "server-membership-period",
      (membership.starts_on || "Без даты начала") + " — " + (membership.ends_on || "Без даты окончания")));
    const actions = createNode("div", "server-membership-actions");
    const addAction = (action, label) => {
      const button = createNode("button", "site-btn site-btn-light site-btn-compact", label);
      button.type = "button";
      button.dataset.membershipAction = action;
      button.dataset.membershipId = membership.group_membership_id;
      button.dataset.membershipStatus = membership.status;
      actions.append(button);
    };
    const status = membership.status;
    const expired = membership.effective_status === "expired";
    if (!expired && status === "active") addAction("pause", "Приостановить");
    if (!expired && status === "paused") addAction("resume", "Возобновить");
    if (!expired && ["active", "paused"].includes(status)) {
      addAction("complete", "Завершить");
      addAction("cancel", "Отменить");
    }
    if (["completed", "cancelled"].includes(status) || expired) addAction("renew", "Оформить продление");
    card.append(actions);
    list.append(card);
  }
  section.append(list);
  content.append(section);
}

function renderAdminSchoolPanel(content, data) {
  content.querySelector("[data-admin-school-panel]")?.remove();
  const panel = createNode("section", "server-admin-school-panel");
  panel.dataset.adminSchoolPanel = "true";
  panel.append(createNode("p", "server-eyebrow", "СПРАВОЧНИКИ ШКОЛЫ"));
  panel.append(createNode("h2", "", "Управление школой"));
  panel.append(createNode("p", "server-admin-description",
    "Создавайте основные записи и связывайте учеников с семьями и группами. Все изменения проходят через серверную проверку прав и журнал действий."));

  const familyOptions = (data.families || []).map((row) => ({ value: row.family_id, label: row.family_label }));
  const pupilOptions = (data.pupils || []).map((row) => ({ value: row.pupil_id, label: row.display_name }));
  const groupOptions = (data.groups || []).map((row) => ({ value: row.group_id, label: row.group_name }));
  const membershipRows = (data.memberships || []).map((row) => ({
    ...row,
    admin_label: (row.group_name || "Группа") + " · " + (row.display_name || "Ученик")
  }));
  const grid = createNode("div", "server-admin-forms-grid");

  const familyForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(familyForm, "Новая семья", "family", [
    makeAdminField("Название / метка семьи", "family_label", "text", { required: true, minLength: 2, maxLength: 80 })
  ]);
  grid.append(familyForm);

  const pupilForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(pupilForm, "Новый ученик", "pupil", [
    makeAdminField("Имя для отображения", "display_name", "text", { required: true, minLength: 2, maxLength: 120 })
  ]);
  grid.append(pupilForm);

  const linkForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(linkForm, "Связать семью и ученика", "family-pupil", [
    makeAdminField("Семья", "family_id", "select", { required: true, options: familyOptions }),
    makeAdminField("Ученик", "pupil_id", "select", { required: true, options: pupilOptions }),
    makeAdminField("Тип связи", "relationship_label", "select", {
      options: [{ value: "child", label: "Ребёнок" }, { value: "ward", label: "Подопечный" }, { value: "other", label: "Другое" }]
    })
  ]);
  grid.append(linkForm);

  const guardianForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(guardianForm, "Назначить родителя семье", "family-guardian", [
    makeAdminField("Семья", "family_id", "select", { required: true, options: familyOptions }),
    makeAdminField("ID учётной записи родителя", "guardian_user_id", "text", { required: true, minLength: 8, maxLength: 128 }),
    makeAdminField("Тип связи", "relationship_label", "select", {
      options: [{ value: "parent", label: "Родитель" }, { value: "guardian", label: "Опекун" }, { value: "other", label: "Другое" }]
    })
  ]);
  guardianForm.append(createNode("p", "server-admin-form-note", "Укажите ID заранее созданной учётной записи с ролью parent. Пароль или email здесь не запрашиваются."));
  grid.append(guardianForm);

  const trainerForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(trainerForm, "Назначить тренера группе", "trainer-assignment", [
    makeAdminField("Группа", "group_id", "select", { required: true, options: groupOptions }),
    makeAdminField("ID учётной записи тренера", "trainer_user_id", "text", { required: true, minLength: 8, maxLength: 128 })
  ]);
  trainerForm.append(createNode("p", "server-admin-form-note", "Укажите ID заранее созданной учётной записи с ролью trainer."));
  grid.append(trainerForm);

  const studentForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(studentForm, "Связать ученика с учётной записью", "student-identity", [
    makeAdminField("Ученик", "pupil_id", "select", { required: true, options: pupilOptions }),
    makeAdminField("ID учётной записи ученика", "user_id", "text", { required: true, minLength: 8, maxLength: 128 })
  ]);
  studentForm.append(createNode("p", "server-admin-form-note", "Укажите ID заранее созданной учётной записи с ролью student."));
  grid.append(studentForm);

  const groupForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(groupForm, "Новая группа", "group", [
    makeAdminField("Название группы", "group_name", "text", { required: true, minLength: 2, maxLength: 100 })
  ]);
  grid.append(groupForm);

  const membershipForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(membershipForm, "Добавить ученика в группу", "membership", [
    makeAdminField("Группа", "group_id", "select", { required: true, options: groupOptions }),
    makeAdminField("Ученик", "pupil_id", "select", { required: true, options: pupilOptions }),
    makeAdminField("Начало участия", "starts_on", "date"),
    makeAdminField("Окончание участия", "ends_on", "date")
  ]);
  grid.append(membershipForm);

  const sessionForm = createNode("div", "server-admin-form-slot");
  appendAdminForm(sessionForm, "Новое занятие", "session", [
    makeAdminField("Группа", "group_id", "select", { required: true, options: groupOptions }),
    makeAdminField("Начало (МСК)", "starts_at", "datetime-local", { required: true, step: 900 }),
    makeAdminField("Окончание (МСК)", "ends_at", "datetime-local", { required: true, step: 900 }),
    makeAdminField("Зал / место", "location_label", "text", { maxLength: 120 }),
    makeAdminField("Вместимость (необязательно)", "capacity", "number", { min: 1, step: 1 })
  ]);
  grid.append(sessionForm);

  panel.append(grid);
  appendAdminStatusList(panel, "Семьи", data.families, "families", "family_id", "family_label", [
    { value: "active", label: "Активна" }, { value: "archived", label: "В архиве" }
  ], "family_label");
  appendAdminStatusList(panel, "Ученики", data.pupils, "pupils", "pupil_id", "display_name", [
    { value: "active", label: "Активен" }, { value: "paused", label: "Приостановлен" }, { value: "archived", label: "В архиве" }
  ], "display_name");
  appendAdminStatusList(panel, "Группы", data.groups, "groups", "group_id", "group_name", [
    { value: "active", label: "Активна" }, { value: "paused", label: "Приостановлена" }, { value: "archived", label: "В архиве" }
  ], "group_name");
  appendAdminStatusList(panel, "Членство в группах", membershipRows, "group-memberships", "group_membership_id", "admin_label", [
    { value: "active", label: "Активно" }, { value: "paused", label: "Приостановлено" }, { value: "completed", label: "Завершено" }
  ], null, [
    { name: "starts_on", label: "Начало", type: "date" },
    { name: "ends_on", label: "Окончание", type: "date" }
  ]);
  renderMembershipLifecyclePanel(panel, data.memberships || []);
  appendAdminStatusList(panel, "Занятия", data.sessions, "sessions", "session_id", "starts_at", [
    { value: "scheduled", label: "Запланировано" }, { value: "cancelled", label: "Отменено" }, { value: "completed", label: "Завершено" }
  ], null, [
    { name: "starts_at", label: "Начало (МСК)", type: "datetime-local", required: true, step: 900 },
    { name: "ends_at", label: "Окончание (МСК)", type: "datetime-local", required: true, step: 900 },
    { name: "location_label", label: "Место", type: "text", maxLength: 120 }
  ]);

  panel.append(createNode("p", "server-admin-description",
    "Учётные записи родителей, учеников и тренеров создаются через защищённую операторскую процедуру. Здесь можно просматривать и отзывать уже существующие связи."));

  appendAdminRevocableList(panel, "Связи семьи и ученика", data.familyPupils, "family_pupil_link_id",
    (row) => (row.family_label || "Семья") + " · " + (row.display_name || "Ученик") + " (" + (row.relationship_label || "связь") + ")",
    (id) => "/api/v1/admin/family-pupils/" + encodeURIComponent(id) + "/revoke");
  appendAdminRevocableList(panel, "Родители и опекуны", data.guardians, "guardian_link_id",
    (row) => (row.family_label || "Семья") + " · учётная запись " + row.guardian_user_id,
    (id) => "/api/v1/admin/family-guardians/" + encodeURIComponent(id) + "/revoke");
  appendAdminRevocableList(panel, "Назначения тренеров", data.trainerAssignments, "trainer_assignment_id",
    (row) => (row.group_name || "Группа") + " · учётная запись " + row.trainer_user_id,
    (id) => "/api/v1/admin/group-trainer-assignments/" + encodeURIComponent(id) + "/revoke");
  appendAdminRevocableList(panel, "Ученические учётные записи", data.studentIdentities, "student_link_id",
    (row) => (row.display_name || "Ученик") + " · учётная запись " + row.user_id,
    (id) => "/api/v1/admin/student-identities/" + encodeURIComponent(id) + "/revoke");
  content.append(panel);
}

async function loadAdminSchoolPanel(content, api) {
  const [families, pupils, groups, sessions, memberships, familyPupils, guardians, trainerAssignments, studentIdentities] = await Promise.all([
    api("/api/v1/me/families"),
    api("/api/v1/me/pupils"),
    api("/api/v1/me/groups"),
    api("/api/v1/me/sessions"),
    api("/api/v1/me/group-memberships"),
    api("/api/v1/me/family-pupils"),
    api("/api/v1/me/family-guardians"),
    api("/api/v1/me/group-trainer-assignments"),
    api("/api/v1/me/student-identities")
  ]);
  renderAdminSchoolPanel(content, {
    families: families.items || [],
    pupils: pupils.items || [],
    groups: groups.items || [],
    sessions: sessions.items || [],
    memberships: memberships.items || [],
    familyPupils: familyPupils.items || [],
    guardians: guardians.items || [],
    trainerAssignments: trainerAssignments.items || [],
    studentIdentities: studentIdentities.items || []
  });
}

async function submitAdminSchoolForm(form, api, message, content) {
  const action = form.dataset.adminSchoolAction;
  const data = new FormData(form);
  const value = (name) => String(data.get(name) || "").trim();
  let path = "";
  let body = {};

  if (action === "family") {
    path = "/api/v1/admin/families";
    body = { family_label: value("family_label") };
  } else if (action === "pupil") {
    path = "/api/v1/admin/pupils";
    body = { display_name: value("display_name") };
  } else if (action === "family-pupil") {
    path = "/api/v1/admin/family-pupils";
    body = { family_id: value("family_id"), pupil_id: value("pupil_id"), relationship_label: value("relationship_label") || "child" };
  } else if (action === "family-guardian") {
    path = "/api/v1/admin/family-guardians";
    body = {
      family_id: value("family_id"),
      guardian_user_id: value("guardian_user_id"),
      relationship_label: value("relationship_label") || "parent"
    };
  } else if (action === "trainer-assignment") {
    path = "/api/v1/admin/group-trainer-assignments";
    body = { group_id: value("group_id"), trainer_user_id: value("trainer_user_id") };
  } else if (action === "student-identity") {
    path = "/api/v1/admin/student-identities";
    body = { user_id: value("user_id"), pupil_id: value("pupil_id") };
  } else if (action === "group") {
    path = "/api/v1/admin/groups";
    body = { group_name: value("group_name") };
  } else if (action === "membership") {
    path = "/api/v1/admin/group-memberships";
    body = { group_id: value("group_id"), pupil_id: value("pupil_id") };
    if (value("starts_on")) body.starts_on = value("starts_on");
    if (value("ends_on")) body.ends_on = value("ends_on");
  } else if (action === "session") {
    path = "/api/v1/admin/group-sessions";
    body = {
      group_id: value("group_id"),
      starts_at: dateTimeMoscow(value("starts_at")),
      ends_at: dateTimeMoscow(value("ends_at"))
    };
    if (value("location_label")) body.location_label = value("location_label");
    if (value("capacity")) body.capacity = Number(value("capacity"));
  } else {
    throw new Error("Неизвестная операция справочника.");
  }

  const button = form.querySelector("button[type=submit]");
  button.disabled = true;
  message.textContent = "Сохраняем запись…";
  try {
    await api(path, { method: "POST", body });
    form.reset();
    message.textContent = "Запись создана и записана в журнал действий.";
    await loadAdminSchoolPanel(content, api);
  } catch (error) {
    if (error.status === 401) throw error;
    message.textContent = error.message;
  } finally {
    if (button.isConnected) button.disabled = false;
  }
}

async function loadBookingLedgerPanel(content, api) {
  const [bookings, ledger, sessions, memberships, reconciliation] = await Promise.all([
    api("/api/v1/me/session-bookings"), api("/api/v1/me/membership-ledger"),
    api("/api/v1/me/sessions"), api("/api/v1/me/group-memberships"),
    api("/api/v1/admin/membership-ledger/reconciliation")
  ]);
  const section = createNode("section", "server-role-section server-booking-admin");
  section.append(createNode("h2", "", "Записи на занятия и вместимость"));
  const sessionById = new Map((sessions.items || []).map((item) => [item.session_id, item]));
  const bookingRows = (bookings.items || []).map((item) => {
    const session = sessionById.get(item.session_id);
    const confirm = createNode("button", "site-btn site-btn-light site-btn-compact", "Подтвердить");
    confirm.type = "button";
    confirm.dataset.bookingConfirm = item.session_booking_id;
    confirm.disabled = item.status !== "requested";
    const cancel = createNode("button", "site-btn site-btn-light site-btn-compact", "Отменить");
    cancel.type = "button";
    cancel.dataset.bookingAdminCancel = item.session_booking_id;
    cancel.disabled = !["requested", "confirmed", "waitlisted"].includes(item.status);
    return [item.display_name || "Ученик", item.group_name || "Группа", session ? formatPortalDate(session.starts_at) : formatPortalDate(item.starts_at), item.status, confirm, cancel];
  });
  appendDataTable(section, "Заявки", ["Ученик", "Группа", "Занятие", "Статус", "Подтверждение", "Отмена"], bookingRows, "Заявок на занятия пока нет.");
  const capacityList = createNode("div", "server-admin-record-list");
  for (const session of sessions.items || []) {
    const row = createNode("form", "server-admin-record-row");
    row.dataset.sessionCapacityForm = session.session_id;
    const label = createNode("b", "", formatPortalDate(session.starts_at) + " · " + (session.location_label || "Занятие"));
    const input = createNode("input", "server-admin-text-control");
    input.type = "number"; input.min = "1"; input.step = "1"; input.name = "capacity";
    input.placeholder = "Без лимита"; input.value = session.capacity ?? "";
    input.setAttribute("aria-label", "Вместимость занятия");
    const save = createNode("button", "site-btn site-btn-light site-btn-compact", "Сохранить места");
    save.type = "submit";
    row.append(label, input, save); capacityList.append(row);
  }
  section.append(createNode("h3", "", "Лимиты мест"), capacityList);
  content.append(section);

  const finance = createNode("section", "server-role-section server-ledger-admin");
  finance.append(createNode("h2", "", "Журнал абонементов"));
  const membershipSelect = createNode("select", "server-admin-text-control");
  membershipSelect.name = "membership_id"; membershipSelect.required = true;
  for (const item of memberships.items || []) {
    const option = createNode("option", "", (item.display_name || "Ученик") + " · " + (item.group_name || "Группа") + " · " + item.status);
    option.value = item.group_membership_id; membershipSelect.append(option);
  }
  const typeSelect = createNode("select", "server-admin-text-control");
  typeSelect.name = "entry_type";
  for (const [value, label] of [["charge","Начисление"],["payment","Платёж (учётная запись)"],["credit","Кредит"],["refund","Возврат"],["adjustment","Корректировка"]]) {
    const option = createNode("option", "", label); option.value = value; typeSelect.append(option);
  }
  const amount = createNode("input", "server-admin-text-control");
  amount.name = "amount_minor"; amount.type = "number"; amount.min = "1"; amount.step = "1"; amount.required = true; amount.placeholder = "Сумма в минимальных единицах";
  const currency = createNode("input", "server-admin-text-control");
  currency.name = "currency"; currency.required = true; currency.maxLength = 3; currency.pattern = "[A-Z]{3}"; currency.placeholder = "Код валюты ISO 4217";
  const effective = createNode("input", "server-admin-text-control");
  effective.name = "effective_at"; effective.type = "datetime-local"; effective.required = true;
  const description = createNode("input", "server-admin-text-control");
  description.name = "description"; description.maxLength = 240; description.placeholder = "Комментарий без персональных данных";
  const form = createNode("form", "server-ledger-entry-form");
  form.dataset.ledgerEntryForm = "true";
  form.append(createNode("h3", "", "Добавить учётную запись"), membershipSelect, typeSelect, amount, currency, effective, description);
  const submit = createNode("button", "site-btn site-btn-primary", "Добавить запись");
  submit.type = "submit"; submit.disabled = !membershipSelect.options.length; form.append(submit);
  finance.append(form);
  const reversedEntryIds = new Set((ledger.items || []).map((item) => item.reverses_entry_id).filter(Boolean));
  const ledgerRows = (ledger.items || []).map((item) => {
    const reverse = createNode("button", "site-btn site-btn-light site-btn-compact", "Сторнировать");
    reverse.type = "button";
    reverse.dataset.ledgerReverse = item.ledger_entry_id;
    reverse.disabled = item.entry_type === "reversal" || reversedEntryIds.has(item.ledger_entry_id);
    if (reversedEntryIds.has(item.ledger_entry_id)) reverse.textContent = "Уже сторнировано";
    return [item.entry_type, item.amount_minor + " " + String(item.currency || "").trim(), formatPortalDate(item.effective_at), item.description || "—", reverse];
  });
  appendDataTable(finance, "Операции (только добавление)", ["Тип", "Сумма", "Дата", "Описание", "Действие"], ledgerRows, "Финансовых записей пока нет.");
  content.append(finance);

  const reconciliationSection = createNode("section", "server-role-section server-ledger-reconciliation");
  reconciliationSection.append(createNode("h2", "", "Сверка по абонементам"));
  reconciliationSection.append(createNode("p", "server-admin-description",
    reconciliation.balance_note || "Кандидатный баланс предварительный; валюты не объединяются."));
  const reconciliationRows = (reconciliation.items || []).map((item) => [
    item.display_name || "Ученик",
    item.group_name || "Группа",
    item.effective_status || item.status,
    item.currency || "Нет операций",
    item.entry_count ?? 0,
    item.charges_minor ?? 0,
    item.payments_minor ?? 0,
    item.credits_minor ?? 0,
    item.refunds_minor ?? 0,
    item.adjustments_minor ?? 0,
    item.unclassified_adjustments_minor ?? 0,
    item.unclassified_adjustment_count ?? 0,
    item.reversal_effect_minor ?? 0,
    item.candidate_balance_minor ?? "—",
    item.needs_review ? "Проверить корректировки" : "—"
  ]);
  appendDataTable(
    reconciliationSection,
    "Предварительные суммы в минимальных единицах валюты (без конвертации)",
    ["Ученик", "Группа", "Статус", "Валюта", "Операций", "Начисления", "Платежи", "Кредиты", "Возвраты", "Корректировки", "Корректировки без классификации", "Их записей", "Сторно", "Кандидатный остаток", "Контроль"],
    reconciliationRows,
    "Нет записей для сверки."
  );
  content.append(reconciliationSection);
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

  renderWorkspaceShell(root, response.user || {}, response.roles || []);
  root.querySelector("#server-logout").addEventListener("click", async (event) => {
    event.currentTarget.disabled = true;
    try { await api("/api/auth/sign-out", { method: "POST", body: {} }); } catch { /* Clear local UI even if the session has expired. */ }
    renderLogin(root, api, "Вы вышли из системы.");
  });

  const content = root.querySelector("#server-workspace-content");
  const roles = response.roles || [];
  if (!response.capabilities?.can_manage_leads && roles.includes("trainer")) {
    try {
      await loadTrainerPortal(content, api);
    } catch (error) {
      if (error.status === 401) renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      else root.querySelector("#server-workspace-message").textContent = error.message;
    }
    return;
  }
  if (!response.capabilities?.can_manage_leads && (roles.includes("parent") || roles.includes("student"))) {
    try {
      await loadFamilyPortal(content, api, roles);
    } catch (error) {
      if (error.status === 401) renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      else root.querySelector("#server-workspace-message").textContent = error.message;
    }
    return;
  }
  if (!response.capabilities?.can_manage_leads) {
    renderNoPermission(root, response.user || {}, roles);
    return;
  }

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

  try {
    await loadAdminSchoolPanel(content, api);
    await loadBookingLedgerPanel(content, api);
  } catch (error) {
    if (error.status === 401) {
      renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      return;
    }
    message.textContent = error.message;
  }

  content.addEventListener("click", async (event) => {
    const lifecycleButton = event.target.closest("[data-membership-action]");
    if (lifecycleButton) {
      const action = lifecycleButton.dataset.membershipAction;
      const membershipId = lifecycleButton.dataset.membershipId;
      let reason = window.prompt("Причина действия (необязательно):", "");
      if (reason === null) return;
      reason = reason.trim();
      lifecycleButton.disabled = true;
      try {
        if (action === "renew") {
          const starts_on = window.prompt("Дата начала нового периода (ГГГГ-ММ-ДД):", new Date().toISOString().slice(0, 10));
          if (!starts_on) { lifecycleButton.disabled = false; return; }
          const defaultEnd = starts_on.slice(0, 4) + "-12-31";
          const ends_on = window.prompt("Дата окончания нового периода (ГГГГ-ММ-ДД):", defaultEnd);
          if (!ends_on) { lifecycleButton.disabled = false; return; }
          await api("/api/v1/admin/group-memberships/" + encodeURIComponent(membershipId) + "/renew", {
            method: "POST", body: { starts_on, ends_on, reason }
          });
          message.textContent = "Новый период оформлен. История сохранена.";
        } else {
          const statusByAction = { pause: "paused", resume: "active", complete: "completed", cancel: "cancelled" };
          const nextStatus = statusByAction[action];
          if (!nextStatus) throw new Error("Неизвестное действие с абонементом.");
          if (["complete", "cancel"].includes(action) && !window.confirm(action === "cancel" ? "Отменить абонемент без возможности возобновления?" : "Завершить абонемент?")) {
            lifecycleButton.disabled = false; return;
          }
          await api("/api/v1/admin/group-memberships/" + encodeURIComponent(membershipId), {
            method: "PATCH", body: { status: nextStatus, ...(reason ? { reason } : {}) }
          });
          message.textContent = "Статус абонемента обновлён. История сохранена.";
        }
        const refreshedLeads = await api("/api/v1/admin/leads");
        content.innerHTML = "";
        renderLeads(content, refreshedLeads.items || []);
        await loadAdminSchoolPanel(content, api);
        await loadBookingLedgerPanel(content, api);
      } catch (error) {
        message.textContent = error.message;
        lifecycleButton.disabled = false;
      }
      return;
    }
    const adminCancelButton = event.target.closest("[data-booking-admin-cancel]");
    if (adminCancelButton) {
      if (!window.confirm("Отменить эту запись на занятие?")) return;
      adminCancelButton.disabled = true;
      try {
        await api("/api/v1/admin/session-bookings/" + encodeURIComponent(adminCancelButton.dataset.bookingAdminCancel) + "/cancel", { method: "POST", body: {} });
        message.textContent = "Запись отменена.";
        await loadBookingLedgerPanel(content, api);
      } catch (error) {
        message.textContent = error.message;
        adminCancelButton.disabled = false;
      }
      return;
    }
    const confirmButton = event.target.closest("[data-booking-confirm]");
    if (confirmButton) {
      confirmButton.disabled = true;
      try {
        await api("/api/v1/admin/session-bookings/" + encodeURIComponent(confirmButton.dataset.bookingConfirm) + "/confirm", { method: "POST", body: {} });
        message.textContent = "Запись подтверждена.";
        await loadBookingLedgerPanel(content, api);
      } catch (error) {
        message.textContent = error.code === "SESSION_FULL" ? "Свободных мест больше нет." : error.message;
        confirmButton.disabled = false;
      }
      return;
    }
    const reverseButton = event.target.closest("[data-ledger-reverse]");
    if (reverseButton) {
      if (!window.confirm("Добавить компенсирующую запись? Исходная операция останется неизменной.")) return;
      reverseButton.disabled = true;
      try {
        const reversalPayload = {
          idempotency_key: reverseButton.dataset.ledgerReverseKey || (reverseButton.dataset.ledgerReverseKey = crypto.randomUUID()),
          effective_at: reverseButton.dataset.ledgerReverseEffectiveAt || (reverseButton.dataset.ledgerReverseEffectiveAt = new Date().toISOString())
        };
        await api("/api/v1/admin/membership-ledger-entries/" + encodeURIComponent(reverseButton.dataset.ledgerReverse) + "/reverse", { method: "POST", body: reversalPayload });
        message.textContent = "Компенсирующая запись добавлена.";
        const refreshedLeads = await api("/api/v1/admin/leads");
        content.innerHTML = "";
        renderLeads(content, refreshedLeads.items || []);
        await loadAdminSchoolPanel(content, api);
        await loadBookingLedgerPanel(content, api);
      } catch (error) {
        message.textContent = error.message;
        if (error.code === "LEDGER_ALREADY_REVERSED") {
          const refreshedLeads = await api("/api/v1/admin/leads");
          content.innerHTML = "";
          renderLeads(content, refreshedLeads.items || []);
          await loadAdminSchoolPanel(content, api);
          await loadBookingLedgerPanel(content, api);
        } else reverseButton.disabled = false;
      }
      return;
    }
    const button = event.target.closest("[data-admin-revoke-path]");
    if (!button) return;
    const path = button.dataset.adminRevokePath;
    if (!path) return;
    if (!window.confirm("Отозвать эту связь? Доступ, основанный на ней, будет прекращён.")) return;
    button.disabled = true;
    message.textContent = "Отзываем связь…";
    try {
      await api(path, { method: "PATCH", body: {} });
      message.textContent = "Связь отозвана. Действие записано в журнал.";
      await loadAdminSchoolPanel(content, api);
    } catch (error) {
      message.textContent = error.message;
      if (error.status === 401) renderLogin(root, api, "Сессия завершилась. Войдите снова.");
    } finally {
      if (button.isConnected) button.disabled = false;
    }
  });

  content.addEventListener("submit", async (event) => {
    const capacityForm = event.target.closest("[data-session-capacity-form]");
    if (capacityForm) {
      event.preventDefault();
      const raw = capacityForm.elements.capacity.value.trim();
      const button = capacityForm.querySelector("button"); button.disabled = true;
      try {
        await api("/api/v1/admin/group-sessions/" + encodeURIComponent(capacityForm.dataset.sessionCapacityForm) + "/capacity", { method: "PATCH", body: { capacity: raw ? Number(raw) : null } });
        message.textContent = "Вместимость обновлена.";
      } catch (error) { message.textContent = error.message; }
      finally { button.disabled = false; }
      return;
    }
    const ledgerForm = event.target.closest("[data-ledger-entry-form]");
    if (ledgerForm) {
      event.preventDefault();
      const button = ledgerForm.querySelector("button[type=submit]"); button.disabled = true;
      const data = new FormData(ledgerForm);
      try {
        await api("/api/v1/admin/membership-ledger-entries", { method: "POST", body: {
          membership_id: data.get("membership_id"), entry_type: data.get("entry_type"),
          amount_minor: Number(data.get("amount_minor")), currency: String(data.get("currency") || "").trim().toUpperCase(),
          effective_at: dateTimeMoscow(data.get("effective_at")), description: String(data.get("description") || "").trim(),
          idempotency_key: crypto.randomUUID()
        }});
        ledgerForm.reset(); message.textContent = "Запись добавлена в неизменяемый журнал.";
        await loadBookingLedgerPanel(content, api);
      } catch (error) { message.textContent = error.message; }
      finally { button.disabled = false; }
      return;
    }
    const form = event.target.closest("[data-admin-school-action]");
    if (!form) return;
    event.preventDefault();
    try {
      await submitAdminSchoolForm(form, api, message, content);
    } catch (error) {
      if (error.status === 401) renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      else message.textContent = error.message;
    }
  });

  content.addEventListener("change", async (event) => {
    const adminSelect = event.target.closest("[data-admin-update-resource]");
    if (adminSelect) {
      const endpoints = {
        families: "/api/v1/admin/families/",
        pupils: "/api/v1/admin/pupils/",
        groups: "/api/v1/admin/groups/",
        "group-memberships": "/api/v1/admin/group-memberships/",
        sessions: "/api/v1/admin/group-sessions/"
      };
      const path = endpoints[adminSelect.dataset.adminUpdateResource];
      if (!path) return;
      const field = adminSelect.dataset.adminUpdateField || null;
      const rawValue = field ? adminSelect.value.trim() : adminSelect.value;
      const previous = field ? adminSelect.dataset.currentValue : adminSelect.dataset.currentStatus;
      const minLength = Number(adminSelect.dataset.minLength || 0);
      if (field && minLength > 0 && rawValue.length < minLength) {
        adminSelect.value = previous;
        message.textContent = "Значение должно содержать минимум " + minLength + " символа.";
        return;
      }
      if ((field === "starts_at" || field === "ends_at") && !rawValue) {
        adminSelect.value = previous;
        message.textContent = "Дата и время занятия обязательны.";
        return;
      }
      let requestValue = rawValue;
      if (field === "starts_at" || field === "ends_at") requestValue = dateTimeMoscow(rawValue);
      if (field === "starts_on" || field === "ends_on" || field === "location_label") requestValue = rawValue || null;
      adminSelect.disabled = true;
      message.textContent = "Сохраняем изменение…";
      try {
        await api(path + encodeURIComponent(adminSelect.dataset.adminUpdateId), {
          method: "PATCH",
          body: field ? { [field]: requestValue } : { status: rawValue }
        });
        if (field) adminSelect.dataset.currentValue = rawValue;
        else adminSelect.dataset.currentStatus = rawValue;
        message.textContent = "Изменение сохранено и записано в журнал действий.";
      } catch (error) {
        adminSelect.value = previous;
        message.textContent = error.message;
        if (error.status === 401) renderLogin(root, api, "Сессия завершилась. Войдите снова.");
      } finally {
        adminSelect.disabled = false;
      }
      return;
    }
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
