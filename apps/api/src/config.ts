// Centralised env loading with safe fallbacks when external services are unconfigured.
import "dotenv/config";
import crypto from "node:crypto";

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

const botToken = optional("BOT_TOKEN");
const supabaseUrl = optional("SUPABASE_URL");
const supabaseServiceRoleKey = optional("SUPABASE_SERVICE_ROLE_KEY");
const rawJwtSecret = optional("SUPABASE_JWT_SECRET");
const rawAdminJwtSecret = optional("ADMIN_JWT_SECRET");

if (!botToken) {
  console.warn("[config] BOT_TOKEN not set — Telegram bot disabled; browser mock auth active outside Telegram");
}
if (!supabaseUrl || !supabaseServiceRoleKey) {
  console.warn("[config] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not set — using in-memory database stub");
}
if (!rawJwtSecret) {
  console.warn("[config] SUPABASE_JWT_SECRET not set — using ephemeral runtime JWT secret");
}

const jwtSecret = rawJwtSecret || crypto.randomBytes(32).toString("hex");
const adminJwtSecret = rawAdminJwtSecret || crypto.createHmac("sha256", jwtSecret).update("nexmine-admin").digest("hex");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProd: process.env.NODE_ENV === "production",
  commit: optional("RENDER_GIT_COMMIT") || optional("GITHUB_SHA") || "local",
  allowDevAuth:
    process.env.ALLOW_DEV_AUTH === "true" ||
    (!botToken && process.env.ALLOW_DEV_AUTH !== "false"),

  corsOrigins: (process.env.CORS_ORIGINS ?? "http://localhost:3000,http://localhost:5173,http://localhost:5174")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),

  publicAppUrl: optional("PUBLIC_APP_URL", "http://localhost:3000"),
  adminAppUrl: optional("ADMIN_APP_URL", "http://localhost:5174"),

  bot: {
    token: botToken,
    username: optional("BOT_USERNAME", "GetNexMineBot"),
    publicUrl: optional("PUBLIC_API_URL", "http://localhost:3000"),
    webhookSecret: optional("TELEGRAM_WEBHOOK_SECRET"),
    welcomeImageUrl: optional("BOT_WELCOME_IMAGE_URL"),
  },

  supabase: {
    url: supabaseUrl,
    serviceRoleKey: supabaseServiceRoleKey,
    jwtSecret,
    adminJwtSecret,
  },

  admin: {
    envSecret: optional("ADMIN_SECRET"),
  },

  ton: {
    walletAddress: optional("TON_WALLET_ADDRESS"),
    toncenterApiUrl: optional("TONCENTER_API_URL", "https://toncenter.com/api/v2"),
    toncenterApiKey: optional("TONCENTER_API_KEY"),
  },

  jwtExpiresInSec: Number(process.env.JWT_EXPIRES_IN ?? 60 * 60 * 24 * 7),
  adminJwtExpiresInSec: Number(process.env.ADMIN_JWT_EXPIRES_IN ?? 60 * 60 * 12),
};
