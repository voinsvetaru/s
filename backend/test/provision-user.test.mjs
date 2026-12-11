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
  assert.equal(validateProvisionInput({ ...valid, actorUserId: "better-auth-user_123456" }).actorUserId, "better-auth-user_123456");
  assert.throws(() => validateProvisionInput({ ...valid, relationshipId: "" }), /UUID существующей семьи/);
  assert.throws(() => validateProvisionInput({ ...valid, confirmation: "yes" }), /Подтверждение не совпало/);
  assert.throws(() => validateProvisionInput({ ...valid, role: "superadmin" }), /Неизвестная школьная роль/);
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
    /от 16 до 128/
  );
  assert.equal(called, false);
});

test("first school owner bootstrap creates Auth user, school role and audit in a transaction", async () => {
  const userId = "b4c9c463-139c-4b88-b31e-9e1c8d0d6f94";
  const assignmentId = "c5f96d33-310c-4a80-86d8-c3e0e62e5e09";
  const seen = [];
  let createInput;
  const client = {
    async query(sql, params = []) {
      const text = String(sql);
      seen.push({ text, params });
      if (text.includes("count(*)::int")) return { rowCount: 1, rows: [{ count: 0 }] };
      if (text.includes("INSERT INTO school.user_role_assignments")) {
        return { rowCount: 1, rows: [{ assignment_id: assignmentId }] };
      }
      return { rowCount: 1, rows: [] };
    },
    release() {}
  };
  const pool = {
    async query(sql) {
      const text = String(sql);
      if (text.includes("FROM pg_roles")) {
        return { rowCount: 1, rows: [{ current_user: "school_owner", rolsuper: false, rolbypassrls: false }] };
      }
      if (text.includes("count(*)::int")) return { rowCount: 1, rows: [{ count: 0 }] };
      if (text.includes('FROM auth."user"')) return { rowCount: 0, rows: [] };
      throw new Error("Unexpected preflight SQL: " + text);
    },
    async connect() { return client; }
  };
  const authApi = {
    async createUser({ body }) {
      createInput = body;
      return { id: userId, name: body.name, email: body.email };
    }
  };
  const result = await provisionSchoolUser({
    authApi,
    pool,
    input: {
      name: "Synthetic first owner",
      email: "owner@example.invalid",
      role: "owner",
      actorUserId: "",
      relationshipId: "",
      confirmation: "GRANT SCHOOL OWNER"
    },
    password: "Synthetic-Password-Long-2026!"
  });
  assert.deepEqual(result, { userId, role: "owner" });
  assert.equal(createInput.role, "user", "Better Auth platform role is not the school owner role");
  assert.equal(createInput.emailVerified, undefined, "CLI must not falsely mark the address verified");
  assert.ok(seen.some((entry) => entry.text === "BEGIN"));
  assert.ok(seen.some((entry) => entry.params.includes("school.role.granted.owner")));
  assert.ok(seen.some((entry) => entry.text === "COMMIT"));
  assert.ok(!seen.some((entry) => JSON.stringify(entry.params).includes("Synthetic-Password-Long-2026!")));
});

test("parent provisioning requires a current owner/admin actor before Auth account creation", async () => {
  let created = false;
  const pool = {
    async query(sql) {
      if (String(sql).includes("FROM pg_roles")) {
        return { rowCount: 1, rows: [{ current_user: "school_owner", rolsuper: false, rolbypassrls: false }] };
      }
      if (String(sql).includes("FROM school.user_role_assignments")) return { rowCount: 0, rows: [] };
      if (String(sql).includes('FROM auth."user"')) return { rowCount: 0, rows: [] };
      throw new Error("Unexpected SQL");
    }
  };
  await assert.rejects(provisionSchoolUser({
    authApi: { async createUser() { created = true; return { id: "synthetic" }; } },
    pool,
    input: valid,
    password: "Synthetic-Password-Long-2026!"
  }), /действующий школьный owner\/admin/);
  assert.equal(created, false);
});
