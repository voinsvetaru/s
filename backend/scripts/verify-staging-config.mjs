import { Buffer } from "node:buffer";

const required = (name) => String(process.env[name] || "").trim();
const fail = (message) => { process.stderr.write(`STAGING_PREFLIGHT_FAILED: ${message}\n`); process.exitCode = 1; };

if (required("STAGING_MODE") !== "true") fail("STAGING_MODE must be true.");
if (!["development", "test"].includes(required("NODE_ENV"))) fail("NODE_ENV must be development or test; production is forbidden.");
if (required("PUBLIC_LEAD_INTAKE_ENABLED") !== "false") fail("Public lead intake must remain disabled in staging.");
if (required("STAGING_DATA_CLASS") !== "synthetic-only") fail("STAGING_DATA_CLASS must be synthetic-only.");

const dbVars = ["DATABASE_URL", "AUTH_DATABASE_URL", "MIGRATION_DATABASE_URL"];
for (const name of dbVars) {
  const raw = required(name);
  if (!raw) { fail(`${name} is required.`); continue; }
  try {
    const url = new URL(raw);
    const host = url.hostname.toLowerCase();
    const loopback = host === "localhost" || host === "127.0.0.1" || host === "::1" || host === "[::1]";
    if (!["postgres:", "postgresql:"].includes(url.protocol) || !loopback) {
      fail(`${name} must target a loopback PostgreSQL endpoint for this local staging profile.`);
    }
    if (!url.username || !url.password) fail(`${name} must use a dedicated non-empty database credential.`);
  } catch {
    fail(`${name} must be a valid PostgreSQL URL.`);
  }
}

const encoded = required("IDENTITY_CONTEXT_HMAC_KEY");
const key = Buffer.from(encoded, "base64");
if (!/^[A-Za-z0-9+/]{43}=$/.test(encoded) || key.length !== 32 || key.toString("base64") !== encoded) {
  fail("IDENTITY_CONTEXT_HMAC_KEY must decode to exactly 32 bytes; generate a disposable local key.");
}
const authSecret = required("BETTER_AUTH_SECRET");
if (authSecret.length < 32 || authSecret.startsWith("LOCAL-ONLY-REPLACE")) {
  fail("BETTER_AUTH_SECRET must be a unique disposable value of at least 32 characters.");
}
const authUrl = required("BETTER_AUTH_URL");
try {
  const parsed = new URL(authUrl);
  if (parsed.protocol !== "http:" || !["127.0.0.1", "localhost"].includes(parsed.hostname)) {
    fail("BETTER_AUTH_URL must be local HTTP for this isolated staging profile.");
  }
} catch {
  fail("BETTER_AUTH_URL must be a valid URL.");
}

if (!process.exitCode) process.stdout.write("STAGING_PREFLIGHT_OK: local-only, synthetic-only, public intake disabled.\n");
