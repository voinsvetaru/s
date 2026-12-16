import { betterAuth } from "better-auth";
import pg from "pg";
import { config } from "./config.mjs";
import { emailDelivery } from "./email-delivery.mjs";

const { Pool } = pg;
if (config.betterAuthSecret.length < 32) {
  throw new Error("BETTER_AUTH_SECRET must contain at least 32 characters.");
}

export const authPool = new Pool({
  connectionString: config.authDatabaseUrl,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
  options: "-c search_path=auth",
  application_name: "voinsvetaru-better-auth"
});

export const auth = betterAuth({
  appName: "Школа ушу «Воин Света»",
  database: authPool,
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
    sendResetPassword: async ({ user, url }) => {
      await emailDelivery.send({
        to: user.email,
        subject: "Восстановление доступа — Воин Света",
        text: "Для восстановления доступа откройте безопасную ссылку: " + url,
        template: "password-reset"
      });
    }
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
  }
});
