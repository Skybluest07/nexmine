// NEXMINE Grammy Telegram bot (@GetNexMineBot).
// Production: webhook mounted on Express (/telegram/webhook) with update_id deduplication.
// Development: long polling when BOT_TOKEN is set.
import { Bot, InputFile, webhookCallback } from "grammy";
import type { Express } from "express";
import fs from "node:fs";
import path from "node:path";
import { config } from "../config.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "../services/configService.js";
import { registerOrSyncTelegramUser } from "../services/userRegistration.js";
import {
  MESSAGE_TEMPLATES,
  isTelegramPermanentError,
  processPendingNotificationJobs,
  queueTelegramNotificationJob,
} from "../services/notifications.js";

let botInstance: Bot | null = null;
let webhookMounted = false;
let lastWebhookError: string | null = null;
let lastWebhookAt: number | null = null;

export function getBot(): Bot | null {
  return botInstance;
}

export function getBotDiagnostics() {
  return {
    active: Boolean(botInstance),
    webhookMounted,
    lastWebhookAt,
    lastWebhookError,
  };
}

function getNormalizedWebhookSecret(): string | undefined {
  const rawSecret = config.bot.webhookSecret || "";
  return rawSecret.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 256) || undefined;
}

function createBotIfNeeded(): Bot | null {
  if (!config.bot.token) return null;
  if (!botInstance) {
    botInstance = new Bot(config.bot.token);
  }
  return botInstance;
}

async function claimUpdateId(updateId: number): Promise<boolean> {
  if (!Number.isFinite(updateId) || updateId <= 0) return true;
  try {
    const { error } = await supabaseAdmin
      .from("telegram_processed_updates")
      .insert({ update_id: updateId, processed_at: new Date().toISOString() });
    if (error && error.code === "23505") return false;
    return true;
  } catch {
    return true;
  }
}

export function attachTelegramWebhook(app: Express): void {
  if (!config.isProd || !config.bot.token || webhookMounted) return;
  const bot = createBotIfNeeded();
  if (!bot) return;
  const path = "/telegram/webhook";
  const webhookSecret = getNormalizedWebhookSecret();

  // Deduplicate retried webhook deliveries before Grammy handles them
  app.use(path, async (req, res, next) => {
    lastWebhookAt = Date.now();
    const updateId = Number(req.body?.update_id);
    if (Number.isFinite(updateId) && updateId > 0) {
      const fresh = await claimUpdateId(updateId);
      if (!fresh) {
        return res.status(200).json({ ok: true, duplicate: true });
      }
    }
    next();
  });

  app.use(
    path,
    webhookCallback(bot, "express", {
      secretToken: webhookSecret,
      onTimeout: "return",
      timeoutMilliseconds: 10_000,
    })
  );
  webhookMounted = true;
}

export async function syncTelegramWebhook(): Promise<{
  ok: boolean;
  url: string | null;
  pendingUpdates: number;
  secretEnforced: boolean;
  lastError?: string | null;
  reason?: string;
}> {
  const bot = createBotIfNeeded();
  if (!bot) return { ok: false, url: null, pendingUpdates: 0, secretEnforced: false, reason: "BOT_TOKEN not configured" };
  const baseUrl = (config.bot.publicUrl || "").trim().replace(/\/$/, "");
  if (!/^https:\/\//i.test(baseUrl)) {
    return { ok: false, url: null, pendingUpdates: 0, secretEnforced: false, reason: "PUBLIC_API_URL must use https://" };
  }
  const webhookUrl = `${baseUrl}/telegram/webhook`;
  const webhookSecret = getNormalizedWebhookSecret();

  await bot.api.setWebhook(webhookUrl, {
    secret_token: webhookSecret,
    allowed_updates: ["message", "callback_query"],
    drop_pending_updates: false,
  });

  const info = await bot.api.getWebhookInfo();
  lastWebhookError = info.last_error_message ?? null;
  const ok = info.url === webhookUrl;
  return {
    ok,
    url: info.url ?? null,
    pendingUpdates: info.pending_update_count ?? 0,
    secretEnforced: Boolean(webhookSecret),
    lastError: info.last_error_message ?? null,
    reason: ok ? undefined : `Webhook verification mismatch (got ${info.url || "empty"})`,
  };
}

function getMiniAppUrl(botUsername: string, startParam?: string | null) {
  if (botUsername) {
    return `https://t.me/${botUsername}/app${startParam ? `?startapp=${encodeURIComponent(startParam)}` : ""}`;
  }
  return config.publicAppUrl.replace(/\/$/, "");
}

function buildOpenAppButton(label: string, botUsername: string, startParam?: string | null) {
  const webAppDirectUrl = config.publicAppUrl.replace(/\/$/, "");
  const isHttps = /^https:\/\//i.test(webAppDirectUrl);
  if (isHttps) {
    return {
      text: label,
      web_app: { url: webAppDirectUrl + (startParam ? `?startapp=${encodeURIComponent(startParam)}` : "") },
    };
  }
  return { text: label, url: getMiniAppUrl(botUsername, startParam) };
}

async function ensureTelegramUserRegistered(from: any, startParam: string | null) {
  if (!from?.id) return;
  try {
    await registerOrSyncTelegramUser(from, startParam, "bot");
  } catch (err: any) {
    console.error("[bot] user init error:", err?.message ?? err);
  }
}

function findLocalAsset(filename: string): string | null {
  const candidates = [
    path.resolve(process.cwd(), "apps/web/public/images", filename),
    path.resolve(process.cwd(), "apps/web/dist/images", filename),
    path.resolve(__dirname, "../../../web/public/images", filename),
    path.resolve(__dirname, "../../../web/dist/images", filename),
  ];
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate) && fs.statSync(candidate).size > 0) return candidate;
    } catch {
      // Ignore inaccessible candidate path
    }
  }
  return null;
}

export function resolveWelcomeAnimationSource(overrideUrl?: string, publicAppUrl?: string): string | InputFile | null {
  const gifUrl = (overrideUrl ?? config.bot.welcomeGifUrl ?? "").trim();
  if (/^https:\/\//i.test(gifUrl)) return gifUrl;

  const localGif = findLocalAsset("nexmine-welcome.gif");
  if (localGif) return new InputFile(localGif, "nexmine-welcome.gif");

  const appUrl = (publicAppUrl ?? config.publicAppUrl ?? "").trim().replace(/\/$/, "");
  if (/^https:\/\//i.test(appUrl)) return `${appUrl}/images/nexmine-welcome.gif`;

  return null;
}

export function resolveWelcomePhotoSource(overrideUrl?: string): string | InputFile | null {
  const imgUrl = (overrideUrl ?? config.bot.welcomeImageUrl ?? "").trim();
  if (/^https:\/\//i.test(imgUrl)) return imgUrl;

  const localHero = findLocalAsset("nexmine-hero.jpg");
  if (localHero) return new InputFile(localHero, "nexmine-hero.jpg");

  return null;
}

export async function deliverWelcomeMessage(
  ctx: {
    replyWithAnimation?: (media: any, extra: any) => Promise<any>;
    replyWithPhoto?: (media: any, extra: any) => Promise<any>;
    reply: (text: string, extra: any) => Promise<any>;
  },
  options: {
    brand: string;
    tagline: string;
    botUsername: string;
    startParam: string | null;
    animationSource?: string | InputFile | null;
    photoSource?: string | InputFile | null;
  }
): Promise<{ channel: "animation" | "photo" | "text" }> {
  const welcome = MESSAGE_TEMPLATES.welcome(options.brand, options.tagline, options.startParam);
  const replyMarkup = {
    inline_keyboard: [
      [buildOpenAppButton(`OPEN ${options.brand}`, options.botUsername, options.startParam)],
      [
        { text: "Balance", callback_data: "nexmine_balance" },
        { text: "Invite Link", callback_data: "nexmine_invite" },
      ],
      [{ text: "Help", callback_data: "nexmine_help" }],
    ],
  };

  const animation =
    options.animationSource !== undefined ? options.animationSource : resolveWelcomeAnimationSource();
  if (animation && typeof ctx.replyWithAnimation === "function") {
    try {
      await ctx.replyWithAnimation(animation, {
        caption: welcome.body,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      });
      return { channel: "animation" };
    } catch (err: any) {
      console.warn("[bot] welcome animation delivery failed, falling back:", err?.message ?? err);
    }
  }

  const photo = options.photoSource !== undefined ? options.photoSource : resolveWelcomePhotoSource();
  if (photo && typeof ctx.replyWithPhoto === "function") {
    try {
      await ctx.replyWithPhoto(photo, {
        caption: welcome.body,
        parse_mode: "HTML",
        reply_markup: replyMarkup,
      });
      return { channel: "photo" };
    } catch (err: any) {
      console.warn("[bot] welcome photo delivery failed, falling back to text:", err?.message ?? err);
    }
  }

  await ctx.reply(welcome.body, { parse_mode: "HTML", reply_markup: replyMarkup });
  return { channel: "text" };
}

async function sendWelcome(ctx: any, startParam: string | null) {
  const cfg = await getPlatformConfig();
  const brand = String(cfg.platform_name ?? "NEXMINE");
  const tagline = String(cfg.tagline ?? "Mine. Earn. Grow.");
  const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");

  await ensureTelegramUserRegistered(ctx.from, startParam);

  await deliverWelcomeMessage(ctx, {
    brand,
    tagline,
    botUsername,
    startParam,
  });
}

async function formatBalanceReply(tgId: number) {
  const { data: user } = await supabaseAdmin
    .from("users")
    .select("nova, hashes, ton_balance, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power")
    .eq("telegram_id", tgId)
    .maybeSingle();
  if (!user) {
    return "Account not found yet. Tap /start to initialize your NEXMINE account.";
  }
  const basePwr = Number(user.base_mining_power ?? 1000);
  const shopPwr = Number(user.purchased_mining_power ?? 0);
  const bonusPwr = Number(user.bonus_mining_power ?? 0);
  const totalPwr = Number(user.mining_power ?? basePwr + shopPwr + bonusPwr);
  return [
    "<b>Your NEXMINE Balance</b>",
    `NXP Points: ${Number(user.nova ?? 0).toLocaleString()}`,
    `Mined Hashes: ${Number(user.hashes ?? 0).toFixed(8)} H`,
    `TON Balance: ${Number(user.ton_balance ?? 0).toFixed(5)} TON`,
    `Mining Power: ${totalPwr.toLocaleString()} (Base ${basePwr.toLocaleString()}${shopPwr > 0 ? ` · Shop ${shopPwr.toLocaleString()}` : ""}${bonusPwr > 0 ? ` · Bonus ${bonusPwr.toLocaleString()}` : ""})`,
  ].join("\n");
}

function getHelpText() {
  return [
    "<b>NEXMINE Commands</b>",
    "",
    "/start — Launch the Mini App",
    "/restart — Refresh your welcome menu",
    "/balance — View your current balance & power",
    "/invite — Get your referral link",
    "/help — Show this command guide",
  ].join("\n");
}

export async function runMiningReadyNotifications() {
  try {
    const now = new Date();
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    const PAGE_SIZE = 200;

    // Queue durable mining-ready reminders as soon as sessions complete (not 8h late!)
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data: sessions, error } = await supabaseAdmin
        .from("mining_sessions")
        .select("id, user_id, claim_ready_at, users!inner(telegram_id, first_name, notified_mining_at, notifications_muted, notify_mining_ready, bot_blocked, bot_deactivated, status)")
        .lte("claim_ready_at", now.toISOString())
        .is("claimed_at", null)
        .range(offset, offset + PAGE_SIZE - 1);

      if (error || !sessions || sessions.length === 0) break;

      for (const session of sessions) {
        const u = (session as any).users;
        if (!u?.telegram_id) continue;
        if (u.bot_blocked || u.bot_deactivated || u.notifications_muted || u.notify_mining_ready === false) continue;
        if (u.status && u.status !== "active") continue;

        const tpl = MESSAGE_TEMPLATES.miningReady(u.first_name);
        await queueTelegramNotificationJob({
          userId: session.user_id,
          telegramId: u.telegram_id,
          category: "mining",
          title: tpl.title,
          body: tpl.body,
          dedupeKey: `mining_ready:${session.id}`,
          metadata: { sessionId: session.id, botUsername },
        });
      }

      if (sessions.length < PAGE_SIZE) break;
    }

    if (botInstance) {
      await processPendingNotificationJobs({
        batchSize: 30,
        sendFn: async (telegramId, text, job) => {
          const btn = buildOpenAppButton("Open NEXMINE", botUsername, job?.metadata?.startParam ?? null);
          await botInstance!.api.sendMessage(telegramId, text, {
            reply_markup: { inline_keyboard: [[btn]] },
          });
          if (job?.category === "mining" && job?.user_id) {
            await supabaseAdmin
              .from("users")
              .update({ notified_mining_at: new Date().toISOString() })
              .eq("id", job.user_id);
          }
        },
      });
    }
  } catch (err: any) {
    console.error("[bot] notification worker error:", err?.message ?? err);
  }
}

export async function startBot(app: Express) {
  if (!config.bot.token) {
    console.warn("[bot] BOT_TOKEN not set — bot disabled");
    return;
  }

  const bot = createBotIfNeeded();
  if (!bot) return;

  bot.catch((err) => {
    lastWebhookError = err.message;
    console.error("[bot] handler error:", err.message);
  });

  // Ensure polling mode also ignores duplicate update_ids
  bot.use(async (ctx, next) => {
    const updateId = Number(ctx.update?.update_id);
    if (!config.isProd && Number.isFinite(updateId) && updateId > 0) {
      const fresh = await claimUpdateId(updateId);
      if (!fresh) return;
    }
    await next();
  });

  bot.command("start", async (ctx) => {
    const startParam = ctx.match?.toString().trim() || null;
    await sendWelcome(ctx, startParam);
  });

  bot.command("restart", async (ctx) => {
    await sendWelcome(ctx, null);
  });

  bot.command("help", (ctx) => ctx.reply(getHelpText(), { parse_mode: "HTML" }));

  bot.command("invite", async (ctx) => {
    const userId = ctx.from?.id;
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    if (!userId) return;
    const link = getMiniAppUrl(botUsername, `ref_${userId}`);
    const shareText = encodeURIComponent("Join me on NEXMINE — Mine. Earn. Grow. Start your daily mining session!");
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${shareText}`;
    await ctx.reply(
      `Your NEXMINE referral link:\n\n${link}\n\nShare it with friends to grow your mining network and unlock withdrawals.`,
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: "Share Invite Link", url: shareUrl }],
            [buildOpenAppButton("Open NEXMINE", botUsername)],
          ],
        },
      }
    );
  });

  bot.command("balance", async (ctx) => {
    const tgId = ctx.from?.id;
    if (!tgId) return;
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    const msg = await formatBalanceReply(tgId);
    await ctx.reply(msg, {
      parse_mode: "HTML",
      reply_markup: {
        inline_keyboard: [[buildOpenAppButton("Open NEXMINE", botUsername)]],
      },
    });
  });

  bot.callbackQuery("nexmine_invite", async (ctx) => {
    const userId = ctx.from?.id;
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    await ctx.answerCallbackQuery();
    if (userId) {
      const link = getMiniAppUrl(botUsername, `ref_${userId}`);
      const shareText = encodeURIComponent("Join me on NEXMINE — Mine. Earn. Grow. Start your daily mining session!");
      const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(link)}&text=${shareText}`;
      await ctx.reply(`Your referral link:\n${link}`, {
        reply_markup: {
          inline_keyboard: [[{ text: "Share Invite Link", url: shareUrl }]],
        },
      });
    }
  });

  bot.callbackQuery("nexmine_balance", async (ctx) => {
    const tgId = ctx.from?.id;
    await ctx.answerCallbackQuery();
    if (tgId) {
      const msg = await formatBalanceReply(tgId);
      await ctx.reply(msg, { parse_mode: "HTML" });
    }
  });

  bot.callbackQuery("nexmine_help", async (ctx) => {
    await ctx.answerCallbackQuery();
    await ctx.reply(getHelpText(), { parse_mode: "HTML" });
  });

  bot.on("message", async (ctx) => {
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    await ctx.reply("Tap /start to launch NEXMINE, or /help to see all commands.", {
      reply_markup: {
        inline_keyboard: [[buildOpenAppButton("Open NEXMINE", botUsername)]],
      },
    });
  });

  const notifTimer = setInterval(runMiningReadyNotifications, 2 * 60 * 1000);
  if (typeof notifTimer.unref === "function") notifTimer.unref();

  if (config.isProd && /^https:\/\//i.test(config.bot.publicUrl)) {
    attachTelegramWebhook(app);
    try {
      const result = await syncTelegramWebhook();
      if (result.ok) {
        console.log(`[bot] webhook verified at ${result.url} (secret=${result.secretEnforced}, pending=${result.pendingUpdates})`);
      } else {
        console.error(`[bot] webhook verification issue: ${result.reason}`);
      }
      try {
        await bot.api.setMyCommands([
          { command: "start", description: "Launch the NEXMINE Mini App" },
          { command: "restart", description: "Refresh your welcome menu" },
          { command: "balance", description: "Check your NXP, hashes & TON balance" },
          { command: "invite", description: "Get your referral link" },
          { command: "help", description: "Show available commands" },
        ]);
      } catch (cmdErr: any) {
        console.warn("[bot] setMyCommands skipped:", cmdErr?.message ?? cmdErr);
      }
      const webAppDirectUrl = config.publicAppUrl.replace(/\/$/, "");
      if (/^https:\/\//i.test(webAppDirectUrl)) {
        try {
          await bot.api.setChatMenuButton({
            menu_button: {
              type: "web_app",
              text: "Open NEXMINE",
              web_app: { url: webAppDirectUrl },
            },
          });
        } catch (menuErr: any) {
          console.warn("[bot] setChatMenuButton skipped:", menuErr?.message ?? menuErr);
        }
      }
    } catch (err: any) {
      const code = err?.error_code ?? err?.status ?? "unknown";
      lastWebhookError = err?.message ?? String(code);
      if (code === 401 || code === 404) {
        botInstance = null;
      }
      console.error(`[bot] failed to register/verify webhook (status=${code}); API continues running.`);
    }
  } else if (config.isProd) {
    console.warn("[bot] PUBLIC_API_URL is not https:// — skipping webhook registration");
  } else {
    try {
      const info = await bot.api.getMe();
      console.log(`[bot] verified @${info.username}; starting long-polling`);
    } catch (err: any) {
      botInstance = null;
      const code = err?.error_code ?? err?.status ?? "unknown";
      console.warn(
        `[bot] Telegram getMe failed (status=${code}) — bot disabled; API and preview continue running. Check BOT_TOKEN in your environment settings.`
      );
      return;
    }

    bot
      .start({
        onStart: (info) => console.log(`[bot] long-polling as @${info.username}`),
      })
      .catch((err: any) => {
        botInstance = null;
        const code = err?.error_code ?? err?.status ?? "unknown";
        console.warn(`[bot] long-polling stopped (status=${code}) — API continues running.`);
      });
  }
}

export async function broadcastTelegramMessage(params: {
  announcementId: string;
  title: string;
  body: string;
  users: Array<{ id: string; telegram_id: number; bot_blocked?: boolean; bot_deactivated?: boolean }>;
}) {
  let sentCount = 0;
  let failedCount = 0;
  let blockedCount = 0;

  if (!botInstance) {
    return { sentCount: 0, failedCount: 0, blockedCount: 0, botActive: false };
  }

  // Skip users already delivered to prevent duplicate broadcasts on restart/retry
  const { data: existingDeliveries } = await supabaseAdmin
    .from("announcement_deliveries")
    .select("user_id")
    .eq("announcement_id", params.announcementId);
  const deliveredSet = new Set((existingDeliveries ?? []).map((d: any) => d.user_id));

  const text = `${params.title}\n\n${params.body}`;

  const sendWithBoundedRetry = async (telegramId: number, maxAttempts = 3) => {
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        await botInstance!.api.sendMessage(telegramId, text);
        return;
      } catch (err: any) {
        const info = isTelegramPermanentError(err);
        if (info.permanent || attempt === maxAttempts) throw err;
        const waitSec = info.retryAfterSec ?? Math.min(30, attempt * 2);
        await new Promise((r) => setTimeout(r, waitSec * 1000));
      }
    }
  };

  for (const u of params.users) {
    if (!u.telegram_id || deliveredSet.has(u.id)) continue;
    if (u.bot_blocked || u.bot_deactivated) {
      blockedCount++;
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: "blocked",
        error_message: u.bot_deactivated ? "User account deactivated" : "User previously blocked bot",
      });
      continue;
    }
    try {
      await sendWithBoundedRetry(u.telegram_id);
      sentCount++;
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: "sent",
      });
    } catch (err: any) {
      const info = isTelegramPermanentError(err);
      if (info.permanent) {
        blockedCount++;
        const patch: Record<string, any> = {};
        if (info.blocked) patch.bot_blocked = true;
        if (info.deactivated) patch.bot_deactivated = true;
        if (Object.keys(patch).length > 0) {
          await supabaseAdmin.from("users").update(patch).eq("id", u.id);
        }
      } else {
        failedCount++;
      }
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: info.permanent ? "blocked" : "failed",
        error_message: String(err?.description ?? err?.message ?? "Delivery failed").slice(0, 200),
      });
    }
    // Pace outbound Telegram sends to ~25 msg/sec (under Telegram's 30 msg/sec global limit)
    await new Promise((r) => setTimeout(r, 40));
  }

  return { sentCount, failedCount, blockedCount, botActive: true };
}
