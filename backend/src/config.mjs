import "dotenv/config";

const port = Number(process.env.PORT || 4010);
const list = (value) => String(value || "").split(",").map((item) => item.trim()).filter(Boolean);

export const config = Object.freeze({
  nodeEnv: process.env.NODE_ENV || "development",
  host: process.env.HOST || "127.0.0.1",
  port: Number.isInteger(port) && port > 0 && port < 65536 ? port : 4010,
  databaseUrl: process.env.DATABASE_URL || "",
  authDatabaseUrl: process.env.AUTH_DATABASE_URL || "",
  migrationDatabaseUrl: process.env.MIGRATION_DATABASE_URL || "",
  betterAuthUrl: process.env.BETTER_AUTH_URL || `http://127.0.0.1:${port}`,
  betterAuthSecret: process.env.BETTER_AUTH_SECRET || "",
  trustedOrigins: list(process.env.TRUSTED_ORIGINS),
  publicLeadIntakeEnabled: process.env.PUBLIC_LEAD_INTAKE_ENABLED === "true",
  publicLeadConsentVersion: String(process.env.PUBLIC_LEAD_CONSENT_VERSION || "").trim(),
  publicLeadIntakeApprovalRef: String(process.env.PUBLIC_LEAD_INTAKE_APPROVAL_REF || "").trim(),
  dataResidencyRegion: String(process.env.DATA_RESIDENCY_REGION || "").trim().toLowerCase()
});

function isExactProductionOrigin(value) {
  try {
    const parsed = new URL(value);
    const hostname = parsed.hostname.toLowerCase();
    const isLoopback = hostname === "localhost" ||
      hostname.endsWith(".localhost") ||
      /^127(?:\.\d{1,3}){3}$/.test(hostname) ||
      hostname === "[::1]";
    return parsed.protocol === "https:" &&
      parsed.origin === value &&
      !isLoopback &&
      !value.includes("*");
  } catch {
    return false;
  }
}

export function assertProductionConfig() {
  if (config.nodeEnv !== "production") return;
  if (!config.databaseUrl || !config.authDatabaseUrl) throw new Error("DATABASE_URL and AUTH_DATABASE_URL are required.");
  const identityKey = process.env.IDENTITY_CONTEXT_HMAC_KEY || "";
  const decodedIdentityKey = Buffer.from(identityKey, "base64");
  if (!/^[A-Za-z0-9+/]{43}=$/.test(identityKey) || decodedIdentityKey.length !== 32 || decodedIdentityKey.toString("base64") !== identityKey) {
    throw new Error("IDENTITY_CONTEXT_HMAC_KEY must be base64 for exactly 32 random bytes.");
  }
  if (config.betterAuthSecret.length < 32 || config.betterAuthSecret.startsWith("LOCAL-ONLY-")) {
    throw new Error("BETTER_AUTH_SECRET must be a unique production secret of at least 32 characters.");
  }
  if (!config.betterAuthUrl.startsWith("https://")) throw new Error("BETTER_AUTH_URL must use HTTPS in production.");
  if (config.dataResidencyRegion !== "ru") {
    throw new Error("DATA_RESIDENCY_REGION must be verified as ru before production startup.");
  }
  if (config.publicLeadIntakeEnabled &&
      (!config.publicLeadConsentVersion || !config.publicLeadIntakeApprovalRef)) {
    throw new Error("Public lead intake requires an approved consent version and PUBLIC_LEAD_INTAKE_APPROVAL_REF.");
  }
  if (config.trustedOrigins.length === 0 || config.trustedOrigins.some((origin) =>
    !isExactProductionOrigin(origin)
  )) {
    throw new Error("Production TRUSTED_ORIGINS must contain exact non-local HTTPS origins.");
  }
  const authUrl = new URL(config.betterAuthUrl);
  if (authUrl.origin !== config.betterAuthUrl) {
    throw new Error("BETTER_AUTH_URL must be an exact origin without a path.");
  }
  const authOrigin = authUrl.origin;
  if (!config.trustedOrigins.includes(authOrigin)) {
    throw new Error("BETTER_AUTH_URL origin must be listed in TRUSTED_ORIGINS.");
  }
}
