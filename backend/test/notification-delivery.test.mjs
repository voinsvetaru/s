import test from "node:test";
import assert from "node:assert/strict";
import {
  createNotificationDeliveryAdapter,
  NotificationDeliveryUnavailableError
} from "../src/notification-delivery.mjs";

const event = {
  recipientUserId: "synthetic-user-123456",
  eventKey: "session_booking.confirmed",
  aggregateType: "session_booking",
  aggregateId: "a6c99578-249c-4d77-9eab-996f1d9b18a5",
  idempotencyKey: "synthetic-request:session_booking.confirmed:a6c99578"
};

test("notification delivery fails closed when no provider is configured", async () => {
  const adapter = createNotificationDeliveryAdapter();
  assert.equal(adapter.configured, false);
  await assert.rejects(adapter.send(event), NotificationDeliveryUnavailableError);
});

test("configured notification adapter receives only safe event references", async () => {
  let delivered;
  const adapter = createNotificationDeliveryAdapter({
    providerName: "synthetic-test-provider",
    async deliver(value) {
      delivered = value;
      return { providerMessageId: "synthetic-message-123" };
    }
  });
  assert.equal(adapter.configured, true);
  const result = await adapter.send(event);
  assert.deepEqual(delivered, event);
  assert.deepEqual(result, { providerMessageId: "synthetic-message-123" });
  assert.equal("email" in delivered, false);
  assert.equal("messageBody" in delivered, false);
});

test("notification adapter rejects unknown event types and malformed references", async () => {
  const adapter = createNotificationDeliveryAdapter({
    providerName: "synthetic-test-provider",
    async deliver() { return {}; }
  });
  await assert.rejects(adapter.send({ ...event, eventKey: "password.reset" }), /Unsupported notification event/);
  await assert.rejects(adapter.send({ ...event, aggregateId: "not-a-uuid" }), /Unsupported notification event/);
  await assert.rejects(adapter.send({ ...event, idempotencyKey: "" }), /idempotency key/);
});
