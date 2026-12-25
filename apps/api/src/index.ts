// NEXMINE API — Unified Entry Point
// Hosts:
//   1. Express HTTP API (customer Mini App + Owner Admin Dashboard API at /api/admin)
//   2. Grammy Telegram bot (@GetNexMineBot) — webhook in prod, long-poll in dev
//   3. Built frontend serving in unified preview mode (/ -> apps/web/dist, /admin -> apps/admin/dist)
import express from "express";
import cors from "cors";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { authRouter } from "./routes/auth.js";
import { meRouter } from "./routes/me.js";
import { miningRouter } from "./routes/mining.js";
import { gamesRouter } from "./routes/games.js";
import { swapRouter } from "./routes/swap.js";
import { withdrawRouter } from "./routes/withdraw.js";
import { shopRouter } from "./routes/shop.js";
import { referralsRouter } from "./routes/referrals.js";
import { leaderboardRouter } from "./routes/leaderboard.js";
import { adminRouter } from "./routes/admin.js";
import { tasksRouter } from "./routes/tasks.js";
import { adsRouter } from "./routes/ads.js";
import { notificationsRouter } from "./routes/notifications.js";
import { errorHandler } from "./middleware/error.js";
import { rateLimit } from "./middleware/rateLimit.js";
import { attachTelegramWebhook, startBot, getBot, getBotDiagnostics } from "./bot/index.js";
import { isUsingMockDb, verifyDatabaseAccess, type DbAccessCheck } from "./lib/supabase.js";
import { getPlatformConfig } from "./services/configService.js";
import { updateReferralStatus } from "./cron/updateReferralStatus.js";
import { startTonPaymentMonitor } from "./services/tonMonitor.js";

let lastDbAccessCheck: DbAccessCheck = {
  ok: isUsingMockDb,
  status: isUsingMockDb ? "memory" : "initializing",
  checkedTables: [],
};

const app = express();
app.set("trust proxy", 1);

app.use(express.json({ limit: "256kb" }));
app.use(
  cors({
    origin: (origin, cb) => {
      if (!origin) return cb(null, true);
      if (config.corsOrigins.includes(origin)) return cb(null, true);
      try {
        const hostname = new URL(origin).hostname;
        const isNexminePages =
          hostname === "nexmine.pages.dev" ||
          hostname === "nexmine-admin.pages.dev" ||
          /^[a-z0-9-]+\.nexmine\.pages\.dev$/.test(hostname) ||
          /^[a-z0-9-]+\.nexmine-admin\.pages\.dev$/.test(hostname);
        const isLocalDev = !config.isProd && (hostname === "localhost" || hostname === "127.0.0.1");
        const isPreviewRun = /\.run\.app$/.test(hostname);
        if (isNexminePages || isLocalDev || isPreviewRun) {
          return cb(null, true);
        }
      } catch {
        // invalid origin URL
      }
      return cb(new Error(`CORS blocked: ${origin}`));
    },
    credentials: true,
  })
);

// General API rate limit
const generalLimit = rateLimit({ name: "api-general", windowMs: 60_000, max: 180 });
const authLimit = rateLimit({ name: "api-auth", windowMs: 60_000, max: 40 });
const economyLimit = rateLimit({ name: "api-economy", windowMs: 60_000, max: 60 });

// Locate built frontend bundles (works from repo root or apps/api cwd)
const webDistDir = [
  path.resolve(process.cwd(), "apps/web/dist"),
  path.resolve(process.cwd(), "../web/dist"),
].find((p) => fs.existsSync(path.join(p, "index.html")));

const adminDistDir = [
  path.resolve(process.cwd(), "apps/admin/dist"),
  path.resolve(process.cwd(), "../admin/dist"),
].find((p) => fs.existsSync(path.join(p, "index.html")));

// Healthcheck
app.get("/health", (_req, res) =>
  res.json({
    ok: true,
    service: "nexmine-api",
    commit: config.commit,
    db: isUsingMockDb ? "memory" : "supabase",
    dbPermissions: lastDbAccessCheck.status,
    ...(lastDbAccessCheck.failedTable ? { dbFailedTable: lastDbAccessCheck.failedTable } : {}),
    bot: getBot() ? "active" : "unconfigured",
    webhookConfigured: Boolean(config.isProd && config.bot.token && /^https:\/\//i.test(config.bot.publicUrl)),
    webhook: getBotDiagnostics(),
    tonVerify: config.ton.walletAddress ? "configured" : "unconfigured",
    tonMonitor: !config.ton.walletAddress
      ? "unconfigured"
      : config.ton.monitorEnabled
        ? "enabled"
        : "disabled",
    ts: Date.now(),
  })
);

// Public config for ads & branding
app.get("/ad-config-public", async (_req, res) => {
  try {
    const cfg = await getPlatformConfig();
    res.json({
      adsEnabled: Boolean(cfg.ads_enabled),
      adProvider: String(cfg.ad_provider ?? "unconfigured"),
      adTriggers: cfg.ad_triggers ?? {
        start_mining: false,
        collect_mining: false,
        spin_slot: false,
        dice_roll: false,
      },
    });
  } catch {
    res.json({ adsEnabled: false, adProvider: "unconfigured", adTriggers: {} });
  }
});

// Public & Customer API routes
app.use("/auth", authLimit, authRouter);
app.use("/leaderboard", generalLimit, leaderboardRouter);
app.use("/me", generalLimit, meRouter);
app.use("/mining", economyLimit, miningRouter);
app.use("/games", economyLimit, gamesRouter);
app.use("/swap", economyLimit, swapRouter);
app.use("/withdraw", economyLimit, withdrawRouter);
app.use("/shop", generalLimit, shopRouter);
app.use("/referrals", generalLimit, referralsRouter);
app.use("/tasks", economyLimit, tasksRouter);
app.use("/ads", generalLimit, adsRouter);
app.use("/notifications", generalLimit, notificationsRouter);

// Separate Owner Admin Dashboard API
app.use("/api/admin", generalLimit, adminRouter);

// Mount Telegram webhook synchronously before catch-all static routes & error handler
attachTelegramWebhook(app);

// Serve standalone Owner Admin Dashboard bundle at /admin (for unified preview)
if (adminDistDir) {
  app.use("/admin", express.static(adminDistDir));
  app.get(["/admin", "/admin/*"], (_req, res) => {
    res.sendFile(path.join(adminDistDir, "index.html"));
  });
}

// Serve Customer Mini App bundle at /
if (webDistDir) {
  app.use(express.static(webDistDir));
  app.get("*", (_req, res) => {
    res.sendFile(path.join(webDistDir, "index.html"));
  });
} else {
  app.get("/", (_req, res) => res.json({ ok: true, service: "nexmine-api" }));
}

app.use(errorHandler);

startBot(app).catch((err) => {
  console.error("[bot] failed to start:", err);
});

app.listen(config.port, "0.0.0.0", () => {
  console.log(
    `[api] NEXMINE listening on http://0.0.0.0:${config.port} (env=${config.nodeEnv}, web=${webDistDir ? "ready" : "none"}, admin=${adminDistDir ? "ready" : "none"})`
  );
});

// ── Daily background job: recalculate referral active_days & status ──────────
function scheduleDailyCron() {
  function msUntilMidnightUTC() {
    const now = new Date();
    const midnight = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
    );
    return midnight.getTime() - now.getTime();
  }

  updateReferralStatus();
  const scheduleNext = () => {
    const t = setTimeout(() => {
      updateReferralStatus();
      scheduleNext();
    }, 24 * 60 * 60 * 1000);
    if (typeof t.unref === "function") t.unref();
  };
  const initial = setTimeout(() => {
    updateReferralStatus();
    scheduleNext();
  }, msUntilMidnightUTC());
  if (typeof initial.unref === "function") initial.unref();
}

async function initStartupDiagnostics() {
  lastDbAccessCheck = await verifyDatabaseAccess();
  if (lastDbAccessCheck.ok) {
    console.log(`[db] access verified (mode=${lastDbAccessCheck.status}, tables=${lastDbAccessCheck.checkedTables.length})`);
  } else {
    console.error(
      `[db] FATAL access check failed on table "${lastDbAccessCheck.failedTable}" (status=${lastDbAccessCheck.status}, code=${lastDbAccessCheck.code ?? "n/a"}): ${lastDbAccessCheck.message}`
    );
  }
  scheduleDailyCron();
  if (config.nodeEnv !== "test") {
    startTonPaymentMonitor();
  }
}

initStartupDiagnostics().catch((err) => {
  console.error("[db] startup check error:", err?.message ?? err);
  scheduleDailyCron();
});
