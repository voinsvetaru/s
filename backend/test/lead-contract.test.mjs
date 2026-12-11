import test from "node:test";
import assert from "node:assert/strict";
import { normalizePublicLead } from "../src/lead-contract.mjs";

const valid = {
  contact_name: "Тестовый пользователь",
  phone: "+7 900 000-00-00",
  product_id: "P1",
  audience: "Для себя",
  booking_date: "2026-12-20",
  booking_time: "18:30",
  message: "Синтетическая заявка для теста"
};

test("normalizes a valid public lead without trusting client-managed fields", () => {
  assert.deepEqual(normalizePublicLead(valid), {
    contactName: "Тестовый пользователь",
    phone: "+7 900 000-00-00",
    email: null,
    productId: "P1",
    audience: "Для себя",
    message: "Синтетическая заявка для теста",
    bookingDate: "2026-12-20",
    bookingTime: "18:30"
  });
});

test("accepts email-only contact and rejects malformed email", () => {
  const result = normalizePublicLead({
    contact_name: "Synthetic",
    email: "test@example.invalid",
    product_id: "GENERAL"
  });
  assert.equal(result.phone, null);
  assert.equal(result.email, "test@example.invalid");
  assert.throws(() => normalizePublicLead({ contact_name: "Synthetic", email: "not an email", product_id: "P1" }));
});

test("rejects invalid product and malformed phone", () => {
  assert.throws(() => normalizePublicLead({ ...valid, product_id: "ADMIN" }));
  assert.throws(() => normalizePublicLead({ ...valid, phone: "not-a-phone" }));
});

test("requires booking date and time together", () => {
  assert.throws(() => normalizePublicLead({ ...valid, booking_time: "" }));
  assert.throws(() => normalizePublicLead({ ...valid, booking_date: "2026-02-30" }));
});

test("honeypot is accepted without producing a lead", () => {
  assert.deepEqual(normalizePublicLead({ ...valid, website: "spam.example" }), { spam: true });
});
