import test from "node:test";
import assert from "node:assert/strict";
import { validateProvisionInput, provisionSchoolUser } from "../scripts/provision-school-user.mjs";

const valid = {
  name: "Synthetic Parent",
  email: "parent@example.invalid",
  role: "parent",
  relationshipId: "a6c99578-249c-4d77-9eab-996f1d9b18a5",
  actorUserId: "a2dfe7eb-30b2-4e8b-9c3e-88cce8607fbf",
  confirmation: "PROVISION PARENT"
};

test("validates role-specific relationship requirements and explicit confirmations", () => {
  assert.equal(validateProvisionInput(valid).role, "parent");
  assert.throws(() => validateProvisionInput({ ...valid, relationshipId: "" }), /UUID существующей семьи/);
  assert.throws(() => validateProvisionInput({ ...valid, confirmation: "yes" }), /Подтверждение не совпало/);
  assert.throws(() => validateProvisionInput({ ...valid, role: "superadmin" }), /неизвестная школьная роль/);
  assert.throws(() => validateProvisionInput({ ...valid, name: "x" }), /от 2 до 120/);
});

test("first owner requires an explicit confirmation phrase", () => {
  assert.equal(validateProvisionInput({
    ...valid,
    role: "owner",
    relationshipId: "",
    actorUserId: "",
    confirmation: "GRANT SCHOOL OWNER"
  }).role, "owner");
  assert.throws(() => validateProvisionInput({
    ...valid,
    role: "owner",
    relationshipId: "",
    actorUserId: "",
    confirmation: "yes"
  }), /GRANT SCHOOL OWNER/);
});

test("provisioning refuses weak password before touching Auth or database", async () => {
  let called = false;
  await assert.rejects(
    provisionSchoolUser({
      authApi: { async createUser() { called = true; } },
      pool: { async query() { called = true; } },
      input: valid,
      password: "weak"
    }),
    /не менее 16/
  );
  assert.equal(called, false);
});
