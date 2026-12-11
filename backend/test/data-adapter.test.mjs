import test from "node:test";
import assert from "node:assert/strict";
import { createDataAdapter } from "../../assets/js/data-adapter.js";

function memoryStorage() {
  const values = new Map();
  return {
    getItem(key) { return values.has(key) ? values.get(key) : null; },
    setItem(key, value) { values.set(key, value); },
    removeItem(key) { values.delete(key); }
  };
}

test("demo adapter reads and writes browser-local state", () => {
  const storage = memoryStorage();
  const adapter = createDataAdapter({ mode: "demo" }, { storage });
  assert.equal(adapter.mode, "demo");
  assert.equal(adapter.saveLocalState("demo", { count: 1 }), true);
  assert.deepEqual(adapter.loadLocalState("demo"), { count: 1 });
  assert.equal(adapter.clearLocalState("demo"), true);
  assert.deepEqual(adapter.loadLocalState("demo"), {});
});

test("server adapter never reads or writes local storage", () => {
  let touched = false;
  const storage = {
    getItem() { touched = true; throw new Error("must not read"); },
    setItem() { touched = true; throw new Error("must not write"); },
    removeItem() { touched = true; throw new Error("must not delete"); }
  };
  const adapter = createDataAdapter({ mode: "server" }, { storage });
  assert.deepEqual(adapter.loadLocalState("private"), {});
  assert.equal(adapter.saveLocalState("private", { pii: "synthetic" }), false);
  assert.equal(adapter.clearLocalState("private"), false);
  assert.equal(touched, false);
});

test("server adapter posts only to the versioned public API with an idempotency key", async () => {
  let request;
  const adapter = createDataAdapter(
    { mode: "server", apiBaseUrl: "https://api.example.invalid/" },
    {
      uuid: () => "d2720938-9d9e-4e74-b83a-f5658255fe7f",
      fetchImpl: async (url, options) => {
        request = { url, options };
        return { ok: true, status: 201, async json() { return { accepted: true, booking_created: false }; } };
      }
    }
  );
  const payload = { contact_name: "Synthetic", phone: "+7 900 000-00-00", product_id: "P1" };
  const result = await adapter.submitPublicLead(payload, "b6e8e6bb-98cc-47ca-bd9e-7b8e5e035e2f");
  assert.equal(request.url, "https://api.example.invalid/api/v1/public/leads");
  assert.equal(request.options.headers["Idempotency-Key"], "b6e8e6bb-98cc-47ca-bd9e-7b8e5e035e2f");
  assert.equal(request.options.credentials, "omit");
  assert.deepEqual(JSON.parse(request.options.body), payload);
  assert.equal(result.accepted, true);
});

test("server adapter throws on API failure and never silently falls back", async () => {
  const adapter = createDataAdapter(
    { mode: "server" },
    { fetchImpl: async () => ({ ok: false, status: 503, async json() { return { error: { code: "SERVICE_UNAVAILABLE" } }; } }) }
  );
  await assert.rejects(
    adapter.submitPublicLead({ contact_name: "Synthetic", phone: "+7 900 000-00-00", product_id: "P1" }),
    /SERVICE_UNAVAILABLE/
  );
});

test("demo adapter cannot send requests to backend", async () => {
  let called = false;
  const adapter = createDataAdapter({ mode: "demo" }, { fetchImpl: async () => { called = true; } });
  await assert.rejects(
    adapter.submitPublicLead({ contact_name: "Synthetic" }),
    /only in server mode/
  );
  assert.equal(called, false);
});
