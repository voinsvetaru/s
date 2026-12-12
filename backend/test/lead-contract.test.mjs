import test from "node:test";
import assert from "node:assert/strict";
import { normalizePublicLead } from "../src/lead-contract.mjs";

const valid = {
  contact_name: "Тестовый пользователь",
  phone: "+7 900 000-00-00",
  product_id: "P1",
  consent_accepted: true,
  consent_version: "consent-test-v1",
  utm_source: "vk",
  utm_campaign: "winter",
  landing_path: "#/contacts",
  audience: "Для себя",
  booking_date: "2026-12-20",
  booking_time: "18:30",
  message: "Синтетическая заявка для теста"
};

test("normalizes a valid public lead without trusting client-managed fields", () => {
  assert.deepEqual(normalizePublicLead(valid, "consent-test-v1"), {
    contactName: "Тестовый пользователь",
    phone: "+7 900 000-00-00",
    email: null,
    productId: "P1",
    audience: "Для себя",
    message: "Синтетическая заявка для теста",
    bookingDate: "2026-12-20",
    bookingTime: "18:30",
    consentVersion: "consent-test-v1",
    utm_source: "vk",
    utm_medium: null,
    utm_campaign: "winter",
    utm_content: null,
    utm_term: null,
    landingPath: "#/contacts"
  });
});

test("accepts email-only contact and rejects malformed email", () => {
  const result = normalizePublicLead({
    contact_name: "Synthetic", email: "test@example.invalid", product_id: "GENERAL",
    consent_accepted: true, consent_version: "consent-test-v1"
  }, "consent-test-v1");
  assert.equal(result.phone, null);
  assert.equal(result.email, "test@example.invalid");
  assert.throws(() => normalizePublicLead({ contact_name: "Synthetic", email: "not an email", product_id: "P1", consent_accepted: true, consent_version: "consent-test-v1" }, "consent-test-v1"));
});

test("rejects invalid product and malformed phone", () => {
  assert.throws(() => normalizePublicLead({ ...valid, product_id: "ADMIN" }, "consent-test-v1"));
  assert.throws(() => normalizePublicLead({ ...valid, phone: "not-a-phone" }, "consent-test-v1"));
});

test("requires booking date and time together", () => {
  assert.throws(() => normalizePublicLead({ ...valid, booking_time: "" }, "consent-test-v1"));
  assert.throws(() => normalizePublicLead({ ...valid, booking_date: "2026-02-30" }, "consent-test-v1"));
});

test("requires separate affirmative consent and the currently approved text version", () => {
  assert.throws(() => normalizePublicLead({ ...valid, consent_accepted: false }, "consent-test-v1"), /согласие/i);
  assert.throws(() => normalizePublicLead({ ...valid, consent_version: "old-version" }, "consent-test-v1"), /версия согласия/i);
  assert.throws(() => normalizePublicLead(valid, ""), /версия согласия/i);
});

test("rejects malformed UTM and landing path values", () => {
  assert.throws(() => normalizePublicLead({ ...valid, utm_source: "x".repeat(121) }, "consent-test-v1"));
  assert.throws(() => normalizePublicLead({ ...valid, landing_path: "https://external.example" }, "consent-test-v1"));
});

test("honeypot is accepted without producing a lead", () => {
  assert.deepEqual(normalizePublicLead({ ...valid, website: "spam.example" }), { spam: true });
});
