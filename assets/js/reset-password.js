(() => {
  "use strict";
  const form = document.getElementById("password-reset-form");
  const message = document.getElementById("password-reset-message");
  const password = document.getElementById("new-password");
  const repeat = document.getElementById("repeat-password");
  const url = new URL(window.location.href);
  const token = url.searchParams.get("token") || "";
  // Remove the one-time token from browser history/address bar immediately.
  window.history.replaceState(null, "", url.pathname);
  let submitting = false;

  const show = (text) => { message.textContent = text; };
  const runtime = window.SCHOOL_RUNTIME_CONFIG || {};
  const apiBase = String(runtime.apiBaseUrl || "").trim().replace(/\/+$/, "");

  if (!token || token.length > 512 || !apiBase) {
    show(!token
      ? "Ссылка отсутствует или недействительна. Запросите новую у администратора школы."
      : "Сервис восстановления пока не подключён. Обратитесь к администратору школы.");
    return;
  }

  form.hidden = false;
  show("Введите новый пароль не короче 12 символов.");
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    if (submitting) return;
    if (password.value.length < 12 || password.value.length > 128) {
      show("Пароль должен содержать от 12 до 128 символов.");
      password.focus();
      return;
    }
    if (password.value !== repeat.value) {
      show("Пароли не совпадают.");
      repeat.focus();
      return;
    }
    submitting = true;
    const button = form.querySelector("button[type=submit]");
    button.disabled = true;
    show("Сохраняем новый пароль…");
    try {
      const response = await fetch(apiBase + "/api/auth/reset-password", {
        method: "POST",
        credentials: "omit",
        cache: "no-store",
        referrerPolicy: "no-referrer",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, newPassword: password.value })
      });
      let result = {};
      try { result = await response.json(); } catch { /* Use generic failure below. */ }
      if (!response.ok) {
        const code = result.code || result.error?.code || "";
        throw new Error(code === "INVALID_TOKEN" || response.status === 400
          ? "Ссылка недействительна, истекла или уже использована. Запросите новую у администратора."
          : "Не удалось обновить пароль. Повторите попытку или обратитесь к администратору.");
      }
      form.reset();
      form.hidden = true;
      show("Пароль изменён. Все прежние сессии завершены. Теперь войдите с новым паролем.");
    } catch (error) {
      show(error.message || "Не удалось обновить пароль.");
      submitting = false;
      button.disabled = false;
    }
  });
})();
