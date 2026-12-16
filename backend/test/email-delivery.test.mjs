import test from "node:test";
import assert from "node:assert/strict";
import { createEmailDeliveryAdapter, EmailDeliveryUnavailableError } from "../src/email-delivery.mjs";

test("email delivery remains disabled without an explicitly configured transport", async () => {
  const adapter = createEmailDeliveryAdapter();
  assert.equal(adapter.configured, false);
  await assert.rejects(
    adapter.send({ to: "user@example.invalid", subject: "Reset", text: "https://example.invalid/reset?token=synthetic" }),
    (error) => error instanceof EmailDeliveryUnavailableError && error.code === "EMAIL_DELIVERY_NOT_CONFIGURED"
  );
});

test("configured adapter validates envelope and forwards only the explicit payload", async () => {
  let sent = null;
  const adapter = createEmailDeliveryAdapter({
    providerName: "synthetic-test-transport",
    sendMessage: async (message) => { sent = message; return { accepted: true }; }
  });
  const result = await adapter.send({ to: "user@example.invalid", subject: "Reset", text: "Synthetic message", template: "password-reset" });
  assert.equal(result.accepted, true);
  assert.equal(sent.to, "user@example.invalid");
  assert.equal(sent.template, "password-reset");
  await assert.rejects(adapter.send({ to: "not-an-email", subject: "Reset", text: "Message" }), /valid recipient/);
});
