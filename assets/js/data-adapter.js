const makeUuid = () => {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (char) => {
    const value = Math.random() * 16 | 0;
    return (char === "x" ? value : (value & 3 | 8)).toString(16);
  });
};

export function createDataAdapter(runtimeConfig = {}, dependencies = {}) {
  const mode = runtimeConfig.mode === "server" ? "server" : "demo";
  const apiBaseUrl = String(runtimeConfig.apiBaseUrl || "").trim().replace(/\/+$/, "");
  const fetchImpl = dependencies.fetchImpl || globalThis.fetch;
  const uuid = dependencies.uuid || makeUuid;
  const getStorage = () => {
    if (Object.prototype.hasOwnProperty.call(dependencies, "storage")) return dependencies.storage;
    try { return globalThis.localStorage; } catch { return null; }
  };

  return Object.freeze({
    mode,
    isServerMode: mode === "server",

    loadLocalState(key) {
      if (mode === "server") return {};
      const storage = getStorage();
      if (!storage) return {};
      try {
        const parsed = JSON.parse(storage.getItem(key) || "{}");
        return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
      } catch {
        return {};
      }
    },

    saveLocalState(key, value) {
      if (mode === "server") return false;
      const storage = getStorage();
      if (!storage) return false;
      try {
        storage.setItem(key, JSON.stringify(value));
        return true;
      } catch {
        return false;
      }
    },

    clearLocalState(key) {
      if (mode === "server") return false;
      const storage = getStorage();
      if (!storage) return false;
      try {
        storage.removeItem(key);
        return true;
      } catch {
        return false;
      }
    },

    async submitPublicLead(payload, idempotencyKey = uuid()) {
      if (mode !== "server") throw new Error("Public API adapter is available only in server mode.");
      if (typeof fetchImpl !== "function") throw new Error("Fetch API is unavailable.");
      const response = await fetchImpl(apiBaseUrl + "/api/v1/public/leads", {
        method: "POST",
        mode: "cors",
        credentials: "omit",
        cache: "no-store",
        headers: {
          "Content-Type": "application/json",
          "Idempotency-Key": idempotencyKey
        },
        body: JSON.stringify(payload)
      });
      let result = {};
      try { result = await response.json(); } catch { /* Handle non-JSON responses below. */ }
      if (!response.ok || result.accepted !== true) {
        const code = result.error?.code || "API_UNAVAILABLE";
        throw new Error(code);
      }
      return result;
    }
  });
}
