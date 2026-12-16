export class EmailDeliveryUnavailableError extends Error {
  constructor() {
    super("EMAIL_DELIVERY_NOT_CONFIGURED");
    this.name = "EmailDeliveryUnavailableError";
    this.code = "EMAIL_DELIVERY_NOT_CONFIGURED";
  }
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function createEmailDeliveryAdapter({ providerName = "", sendMessage = null } = {}) {
  const configured = Boolean(String(providerName).trim()) && typeof sendMessage === "function";
  return Object.freeze({
    configured,
    providerName: configured ? String(providerName).trim() : null,
    async send({ to, subject, text, template }) {
      if (!configured) throw new EmailDeliveryUnavailableError();
      if (!EMAIL_PATTERN.test(String(to || ""))) throw new TypeError("A valid recipient address is required.");
      if (!String(subject || "").trim() || !String(text || "").trim()) {
        throw new TypeError("Email subject and text are required.");
      }
      // The adapter never logs message bodies, reset URLs, tokens or recipient addresses.
      return sendMessage({
        to: String(to),
        subject: String(subject),
        text: String(text),
        template: String(template || "transactional")
      });
    }
  });
}

// No provider or sender is configured in this repository. Password recovery
// therefore fails closed until an owner-approved transport is implemented.
export const emailDelivery = createEmailDeliveryAdapter();
