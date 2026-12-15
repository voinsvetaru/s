import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";

let passwordResetHandoff = null;

export function consumePasswordResetHandoff() {
  const value = passwordResetHandoff;
  passwordResetHandoff = null;
  return value;
}
import pg from "pg";
import { config } from "./config.mjs";

// Imported only by the local operator CLI. The public Auth runtime does not mount
// the Admin plugin endpoints. This connection must never be used by the HTTP API.
if (!config.migrationDatabaseUrl) {
  throw new Error("MIGRATION_DATABASE_URL is required for operator provisioning.");
}
if (config.betterAuthSecret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
}

const { Pool } = pg;
export const operatorPool = new Pool({
  connectionString: config.migrationDatabaseUrl,
  max: 2,
  idleTimeoutMillis: 10_000,
  connectionTimeoutMillis: 5_000,
  options: "-c search_path=auth,school,public",
  application_name: "voinsvetaru-school-operator"
});

export const auth = betterAuth({
  appName: "Школа ушу «Воин Света» — operator",
  database: operatorPool,
  baseURL: config.betterAuthUrl,
  secret: config.betterAuthSecret,
  trustedOrigins: config.trustedOrigins,
  emailAndPassword: {
    enabled: true,
    disableSignUp: true,
    minPasswordLength: 12,
    maxPasswordLength: 128,
    resetPasswordTokenExpiresIn: 15 * 60,
    revokeSessionsOnPasswordReset: true,
    // Operator CLI captures the URL for a one-time, manually verified handoff.
    // No email is sent and the URL is never written to logs or the audit table.
    sendResetPassword: async ({ url, token }) => { passwordResetHandoff = { url: String(url), token: String(token) }; }
  },
  session: {
    expiresIn: 60 * 60 * 8,
    updateAge: 60 * 60,
    cookieCache: {
      enabled: false
    }
  },
  advanced: {
    useSecureCookies: config.nodeEnv === "production",
    defaultCookieAttributes: {
      httpOnly: true,
      secure: config.nodeEnv === "production",
      sameSite: "lax"
    }
  },
  plugins: [
    admin({ defaultRole: "user" })
  ]
});
