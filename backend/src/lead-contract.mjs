const allowedProducts = new Set(["GENERAL", "P1", "P2", "P3", "P4", "P5"]);
const phonePattern = /^[+0-9(). -]{7,32}$/;
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const timePattern = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const utmFields = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];

export const publicLeadSchema = {
  type: "object",
  additionalProperties: false,
  required: ["contact_name", "product_id", "consent_accepted", "consent_version"],
  anyOf: [{ required: ["phone"] }, { required: ["email"] }],
  properties: {
    contact_name: { type: "string", minLength: 1, maxLength: 120 },
    phone: { type: "string", minLength: 7, maxLength: 32, pattern: "^[+0-9(). -]{7,32}$" },
    email: { type: "string", minLength: 3, maxLength: 254 },
    product_id: { type: "string", enum: ["GENERAL", "P1", "P2", "P3", "P4", "P5"] },
    audience: { type: "string", maxLength: 60 },
    message: { type: "string", maxLength: 2000 },
    booking_date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
    booking_time: { type: "string", pattern: "^(?:[01]\\d|2[0-3]):[0-5]\\d$" },
    website: { type: "string", maxLength: 200 },
    consent_accepted: { type: "boolean", const: true },
    consent_version: { type: "string", minLength: 1, maxLength: 80 },
    utm_source: { type: "string", maxLength: 120 },
    utm_medium: { type: "string", maxLength: 120 },
    utm_campaign: { type: "string", maxLength: 160 },
    utm_content: { type: "string", maxLength: 160 },
    utm_term: { type: "string", maxLength: 160 },
    landing_path: { type: "string", maxLength: 300 }
  }
};

export function normalizePublicLead(input, expectedConsentVersion = "") {
  if (!input || typeof input !== "object" || Array.isArray(input)) throw new TypeError("Некорректная заявка.");
  if (typeof input.website === "string" && input.website.trim()) return { spam: true };

  const contactName = String(input.contact_name || "").trim();
  const phone = String(input.phone || "").trim();
  const email = String(input.email || "").trim().toLowerCase();
  const productId = String(input.product_id || "");
  const bookingDate = String(input.booking_date || "").trim();
  const bookingTime = String(input.booking_time || "").trim();
  const audience = String(input.audience || "").trim();
  const message = String(input.message || "").trim();
  const consentVersion = String(input.consent_version || "").trim();

  if (!contactName || contactName.length > 120) throw new TypeError("Укажите имя.");
  if (!allowedProducts.has(productId)) throw new TypeError("Неизвестный продукт.");
  if (!phone && !email) throw new TypeError("Укажите телефон или e-mail.");
  if (phone && !phonePattern.test(phone)) throw new TypeError("Проверьте номер телефона.");
  if (email && (!emailPattern.test(email) || email.length > 254)) throw new TypeError("Проверьте e-mail.");
  if (audience.length > 60 || message.length > 2000) throw new TypeError("Слишком длинное поле.");
  if (input.consent_accepted !== true) throw new TypeError("Необходимо отдельное согласие на обработку персональных данных.");
  if (!expectedConsentVersion || consentVersion !== expectedConsentVersion) throw new TypeError("Версия согласия не утверждена или устарела.");
  if (Boolean(bookingDate) !== Boolean(bookingTime)) throw new TypeError("Дата и время записи должны быть указаны вместе.");
  if (bookingDate) {
    const parsed = new Date(bookingDate + "T00:00:00.000Z");
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== bookingDate) {
      throw new TypeError("Некорректная дата.");
    }
    if (!timePattern.test(bookingTime)) throw new TypeError("Некорректное время.");
  }

  const utm = Object.fromEntries(utmFields.map((field) => {
    const value = String(input[field] || "").trim();
    const limit = field === "utm_campaign" || field === "utm_content" || field === "utm_term" ? 160 : 120;
    if (value.length > limit) throw new TypeError("Слишком длинная UTM-метка.");
    return [field, value || null];
  }));
  const landingPath = String(input.landing_path || "").trim();
  if (landingPath.length > 300 || (landingPath && !landingPath.startsWith("#/"))) {
    throw new TypeError("Некорректный адрес страницы.");
  }

  return {
    contactName,
    phone: phone || null,
    email: email || null,
    productId,
    audience: audience || null,
    message: message || null,
    bookingDate: bookingDate || null,
    bookingTime: bookingTime || null,
    consentVersion,
    ...utm,
    landingPath: landingPath || null
  };
}
