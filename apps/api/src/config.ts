// Centralised env loading with safe fallbacks when external services are unconfigured.
import "dotenv/config";
import crypto from "node:crypto";

function optional(name: string, fallback = ""): string {
  return process.env[name] ?? fallback;
}

export function isPlaceholderSupabaseUrl(rawUrl: string): boolean {
  if (!rawUrl) return true;
  try {
    const parsed = new URL(rawUrl);
    if (!/^https?:$/i.test(parsed.protocol)) return true;
    const host = parsed.hostname.toLowerCase();
    return (
      host === "placeholder.supabase.co" ||
      host === "your-project.supabase.co" ||
      host === "your-project-ref.supabase.co" ||
      host === "example.supabase.co" ||
      host.includes("<project")
    );
  } catch {
    return true;
  }
}

export function detectServiceRoleKeyIssue(key: string): string | null {
  if (!key) return "SUPABASE_SERVICE_ROLE_KEY is missing";
  if (/^sb_publishable_/i.test(key)) {
    return "SUPABASE_SERVICE_ROLE_KEY is set to a publishable (anon) key; use the secret/service_role key instead";
  }
  if (/your-service-role|placeholder/i.test(key)) {
    return "SUPABASE_SERVICE_ROLE_KEY is still a placeholder value";
  }
  const parts = key.split(".");
  if (parts.length === 3) {
    try {
      const payloadJson = Buffer.from(parts[1], "base64url").toString("utf8");
      const payload = JSON.parse(payloadJson) as { role?: string };
      if (payload.role && payload.role !== "service_role") {
        return `SUPABASE_SERVICE_ROLE_KEY has JWT role "${payload.role}" instead of "service_role"`;
      }
    } catch {
      // Non-JSON middle segment — let Supabase gateway validate
    }
  }
  return null;
}

const isProd = process.env.NODE_ENV === "production";
const botToken = optional("BOT_TOKEN").trim();
const supabaseUrl = optional("SUPABASE_URL").trim();
const supabaseServiceRoleKey = optional("SUPABASE_SERVICE_ROLE_KEY").trim();
const rawJwtSecret = optional("SUPABASE_JWT_SECRET").trim();
const rawAdminJwtSecret = optional("ADMIN_JWT_SECRET").trim();

const supabaseUrlInvalid = isPlaceholderSupabaseUrl(supabaseUrl);
const serviceRoleIssue = supabaseServiceRoleKey ? detectServiceRoleKeyIssue(supabaseServiceRoleKey) : null;

if (isProd && process.env.ALLOW_MEMORY_DB_IN_PROD !== "true") {
  const prodErrors: string[] = [];
  if (!supabaseUrl || supabaseUrlInvalid) {
    prodErrors.push("SUPABASE_URL must be set to a valid Supabase project URL in production.");
  }
  if (!supabaseServiceRoleKey) {
    prodErrors.push("SUPABASE_SERVICE_ROLE_KEY must be set in production (never use an in-memory stub).");
  } else if (serviceRoleIssue) {
    prodErrors.push(serviceRoleIssue);
  }
  if (!rawJwtSecret) {
    prodErrors.push("SUPABASE_JWT_SECRET must be set in production.");
  }
  if (prodErrors.length > 0) {
    console.error("[config] FATAL production configuration error:\n - " + prodErrors.join("\n - "));
    process.exit(1);
  }
}

if (!botToken) {
  console.warn("[config] BOT_TOKEN not set — Telegram bot disabled; browser mock auth active outside Telegram");
}
if (!isProd && (!supabaseUrl || !supabaseServiceRoleKey || supabaseUrlInvalid)) {
  console.warn("[config] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY not configured — using in-memory database stub");
} else if (!isProd && serviceRoleIssue) {
  console.warn(`[config] ${serviceRoleIssue}`);
}
if (!isProd && !rawJwtSecret) {
  console.warn("[config] SUPABASE_JWT_SECRET not set — using ephemeral runtime JWT secret");
}

const jwtSecret = rawJwtSecret || crypto.randomBytes(32).toString("hex");
const adminJwtSecret =
  rawAdminJwtSecret || crypto.createHmac("sha256", jwtSecret).update("nexmine-admin").digest("hex");

export const config = {
  port: Number(process.env.PORT ?? 3000),
  nodeEnv: process.env.NODE_ENV ?? "development",
  isProd,
  commit: optional("RENDER_GIT_COMMIT") || optional("GITHUB_SHA") || "local",
  allowDevAuth:
    process.env.ALLOW_DEV_AUTH === "true" ||
    (!isProd && !botToken && process.env.ALLOW_DEV_AUTH !== "false"),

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
    envSecret: optional("ADMIN_SECRET").trim(),
    bootstrapSecret: optional("ADMIN_BOOTSTRAP_SECRET").trim(),
  },

  ads: {
    postbackSecret: optional("AD_POSTBACK_SECRET").trim(),
  },

  ton: {
    walletAddress: optional("TON_WALLET_ADDRESS").trim(),
    toncenterApiUrl: optional("TONCENTER_API_URL", "https://toncenter.com/api/v2").trim(),
    toncenterApiKey: optional("TONCENTER_API_KEY").trim(),
  },

  jwtExpiresInSec: Number(process.env.JWT_EXPIRES_IN ?? 60 * 60 * 24 * 7),
  adminJwtExpiresInSec: Number(process.env.ADMIN_JWT_EXPIRES_IN ?? 60 * 60 * 12),
};
