export class NotificationDeliveryUnavailableError extends Error {
  constructor() {
    super("NOTIFICATION_DELIVERY_NOT_CONFIGURED");
    this.name = "NotificationDeliveryUnavailableError";
    this.code = "NOTIFICATION_DELIVERY_NOT_CONFIGURED";
  }
}

const EVENT_KEYS = new Set([
  "session_booking.requested",
  "session_booking.confirmed",
  "session_booking.cancelled"
]);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function createNotificationDeliveryAdapter({ providerName = "", deliver = null } = {}) {
  const configured = Boolean(String(providerName).trim()) && typeof deliver === "function";
  return Object.freeze({
    configured,
    providerName: configured ? String(providerName).trim() : null,
    async send(event) {
      if (!configured) throw new NotificationDeliveryUnavailableError();
      const recipientUserId = String(event?.recipientUserId || "");
      const eventKey = String(event?.eventKey || "");
      const aggregateType = String(event?.aggregateType || "");
      const aggregateId = String(event?.aggregateId || "");
      const idempotencyKey = String(event?.idempotencyKey || "");
      if (!/^[A-Za-z0-9_-]{8,128}$/.test(recipientUserId)) throw new TypeError("A valid recipient user ID is required.");
      if (!EVENT_KEYS.has(eventKey) || aggregateType !== "session_booking" || !UUID_RE.test(aggregateId)) {
        throw new TypeError("Unsupported notification event reference.");
      }
      if (!idempotencyKey || idempotencyKey.length > 512) throw new TypeError("A valid idempotency key is required.");
      // No recipient email, message body, token or personal data crosses this boundary.
      const result = await deliver({ recipientUserId, eventKey, aggregateType, aggregateId, idempotencyKey });
      return { providerMessageId: String(result?.providerMessageId || "") || null };
    }
  });
}

// Delivery is disabled until the owner approves a provider, contract and operating region.
export const notificationDelivery = createNotificationDeliveryAdapter();
