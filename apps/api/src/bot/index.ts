// NEXMINE Grammy Telegram bot (@GetNexMineBot).
// Production: webhook mounted on Express (/telegram/webhook).
// Development: long polling when BOT_TOKEN is set.
import { Bot, webhookCallback } from "grammy";
import type { Express } from "express";
import { config } from "../config.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";

let botInstance: Bot | null = null;
let webhookMounted = false;

export function getBot(): Bot | null {
  return botInstance;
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

export function attachTelegramWebhook(app: Express): void {
  if (!config.isProd || !config.bot.token || webhookMounted) return;
  const bot = createBotIfNeeded();
  if (!bot) return;
  const path = "/telegram/webhook";
  const webhookSecret = getNormalizedWebhookSecret();
  app.use(path, webhookCallback(bot, "express", { secretToken: webhookSecret }));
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

async function ensureTelegramUserRegistered(from: any, startParam: string | null) {
  if (!from?.id) return;
  try {
    const { data: existing } = await supabaseAdmin
      .from("users")
      .select("id")
      .eq("telegram_id", from.id)
      .maybeSingle();

    if (existing) {
      await supabaseAdmin
        .from("users")
        .update({
          username: from.username ?? null,
          first_name: from.first_name ?? null,
          last_name: from.last_name ?? null,
          last_seen_at: new Date().toISOString(),
        })
        .eq("id", existing.id);
      return;
    }

    const cfg = await getPlatformConfig();
    const welcomeTon = Number(cfg.welcome_ton ?? 1.5);
    const referralTon = Number(cfg.referral_ton ?? 0.005);

    let referrerId: string | null = null;
    const match = startParam ? /^ref_(\d{1,15})$/.exec(startParam) : null;
    const refTgId = match ? Number(match[1]) : null;
    if (refTgId && refTgId !== from.id) {
      const { data: refUser } = await supabaseAdmin
        .from("users")
        .select("id")
        .eq("telegram_id", refTgId)
        .maybeSingle();
      referrerId = refUser?.id ?? null;
    }

    const { data: inserted } = await supabaseAdmin
      .from("users")
      .insert({
        telegram_id: from.id,
        username: from.username ?? null,
        first_name: from.first_name ?? null,
        last_name: from.last_name ?? null,
        language_code: from.language_code ?? null,
        is_premium: !!from.is_premium,
        referrer_id: referrerId,
        ton_balance: welcomeTon,
        gift_claimed: false,
        status: "active",
      })
      .select("id")
      .maybeSingle();

    if (inserted?.id) {
      await recordLedger({
        userId: inserted.id,
        asset: "TON",
        amount: welcomeTon,
        balanceAfter: welcomeTon,
        txType: "welcome_bonus",
        description: "Welcome bonus on Telegram bot signup",
        idempotencyKey: `welcome:${inserted.id}`,
      });

      if (referrerId) {
        const now = new Date();
        const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
        const { error: refInsErr } = await supabaseAdmin
          .from("referrals")
          .insert({
            referrer_id: referrerId,
            referred_id: inserted.id,
            status: "pending",
            month_key: monthKey,
            ton_earned: referralTon,
          });
        if (!refInsErr && referralTon > 0) {
          const { data: nextTonData, error: tonRpcErr } = await supabaseAdmin.rpc("atomic_credit_user_ton", {
            p_user_id: referrerId,
            p_amount: referralTon,
          });
          if (!tonRpcErr) {
            await recordLedger({
              userId: referrerId,
              asset: "TON",
              amount: referralTon,
              balanceAfter: nextTonData != null ? Number(nextTonData) : null,
              txType: "referral_bonus",
              referenceType: "user",
              referenceId: inserted.id,
              description: "Referral signup bonus",
              idempotencyKey: `ref_signup_ton:${referrerId}:${inserted.id}`,
            });
          } else {
            console.error("[bot] atomic_credit_user_ton failed:", tonRpcErr.message);
          }
        }
      }
    }
  } catch (err: any) {
    console.error("[bot] user init error:", err?.message ?? err);
  }
}

async function sendWelcome(ctx: any, startParam: string | null) {
  const cfg = await getPlatformConfig();
  const brand = String(cfg.platform_name ?? "NEXMINE");
  const tagline = String(cfg.tagline ?? "Mine. Earn. Grow.");
  const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
  const miniAppUrl = getMiniAppUrl(botUsername, startParam);
  const webAppDirectUrl = config.publicAppUrl.replace(/\/$/, "");
  const isHttps = /^https:\/\//i.test(webAppDirectUrl);

  await ensureTelegramUserRegistered(ctx.from, startParam);

  const caption = [
    `*${brand}* — ${tagline}`,
    "",
    "Start a daily mining session, invite friends, collect streak rewards, and manage your TON withdrawals inside the Mini App.",
    startParam ? `\nReferral linked: \`${startParam}\`` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const replyMarkup = {
    inline_keyboard: [
      [
        isHttps
          ? { text: `Open ${brand}`, web_app: { url: webAppDirectUrl + (startParam ? `?startapp=${encodeURIComponent(startParam)}` : "") } }
          : { text: `Open ${brand}`, url: miniAppUrl },
      ],
      [{ text: "Get Invite Link", callback_data: "nexmine_invite" }],
    ],
  };

  if (config.bot.welcomeImageUrl && /^https:\/\//i.test(config.bot.welcomeImageUrl)) {
    try {
      await ctx.replyWithPhoto(config.bot.welcomeImageUrl, {
        caption,
        parse_mode: "Markdown",
        reply_markup: replyMarkup,
      });
      return;
    } catch {
      // Fallback to text if photo URL fails
    }
  }

  await ctx.reply(caption, { parse_mode: "Markdown", reply_markup: replyMarkup });
}

export async function startBot(app: Express) {
  if (!config.bot.token) {
    console.warn("[bot] BOT_TOKEN not set — bot disabled");
    return;
  }

  const bot = createBotIfNeeded();
  if (!bot) return;

  bot.catch((err) => {
    console.error("[bot] handler error:", err.message);
  });

  bot.command("start", async (ctx) => {
    const startParam = ctx.match?.toString().trim() || null;
    await sendWelcome(ctx, startParam);
  });

  bot.command("restart", async (ctx) => {
    await sendWelcome(ctx, null);
  });

  bot.command("help", (ctx) =>
    ctx.reply(
      "NEXMINE Commands\n\n/start — Launch the Mini App\n/restart — Refresh your welcome menu\n/invite — Get your referral link\n/balance — View your current balance"
    )
  );

  bot.command("invite", async (ctx) => {
    const userId = ctx.from?.id;
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    if (!userId) return;
    const link = `https://t.me/${botUsername}/app?startapp=ref_${userId}`;
    await ctx.reply(`Your NEXMINE referral link:\n\n${link}\n\nShare it with friends to grow your mining network.`);
  });

  bot.command("balance", async (ctx) => {
    const tgId = ctx.from?.id;
    if (!tgId) return;
    const { data: user } = await supabaseAdmin
      .from("users")
      .select("nova, hashes, ton_balance, mining_power")
      .eq("telegram_id", tgId)
      .maybeSingle();
    if (!user) {
      return ctx.reply("Account not found yet. Tap /start to initialize your NEXMINE account.");
    }
    await ctx.reply(
      [
        "Your NEXMINE Balance",
        `NXP Points: ${Number(user.nova ?? 0).toLocaleString()}`,
        `Mined Hashes: ${Number(user.hashes ?? 0).toFixed(8)}`,
        `TON Balance: ${Number(user.ton_balance ?? 0).toFixed(5)} TON`,
        `Mining Power: ${Number(user.mining_power ?? 1000).toLocaleString()}`,
      ].join("\n")
    );
  });

  bot.callbackQuery("nexmine_invite", async (ctx) => {
    const userId = ctx.from?.id;
    const cfg = await getPlatformConfig();
    const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
    await ctx.answerCallbackQuery();
    if (userId) {
      await ctx.reply(`Your referral link:\nhttps://t.me/${botUsername}/app?startapp=ref_${userId}`);
    }
  });

  bot.on("message", async (ctx) => {
    await ctx.reply("Tap /start to open NEXMINE.");
  });

  async function runNotifications() {
    if (!config.isProd) return;
    try {
      const now = new Date();
      const cfg = await getPlatformConfig();
      const botUsername = String(cfg.bot_username ?? config.bot.username ?? "GetNexMineBot");
      const openUrl = getMiniAppUrl(botUsername);

      const eightHoursAgo = new Date(now.getTime() - 8 * 60 * 60 * 1000).toISOString();
      const { data: miningSessions } = await supabaseAdmin
        .from("mining_sessions")
        .select("user_id, claim_ready_at, users!inner(telegram_id, first_name, notified_mining_at)")
        .lt("claim_ready_at", eightHoursAgo)
        .is("claimed_at", null);

      for (const session of miningSessions ?? []) {
        const u = (session as any).users;
        if (!u?.telegram_id) continue;
        const lastNotified = u.notified_mining_at ? new Date(u.notified_mining_at) : null;
        if (lastNotified && now.getTime() - lastNotified.getTime() < 8 * 60 * 60 * 1000) continue;

        try {
          await bot.api.sendMessage(
            u.telegram_id,
            `Your NEXMINE session is ready to claim, ${u.first_name ?? "Miner"}. Open the app to collect your rewards.`,
            { reply_markup: { inline_keyboard: [[{ text: "Open NEXMINE", url: openUrl }]] } }
          );
          await supabaseAdmin.from("users").update({ notified_mining_at: now.toISOString() }).eq("id", session.user_id);
        } catch (err: any) {
          if (err?.error_code === 403) {
            await supabaseAdmin.from("users").update({ bot_blocked: true }).eq("id", session.user_id);
          }
        }
      }
    } catch (err) {
      console.error("[bot] notification error:", err);
    }
  }

  const notifTimer = setInterval(runNotifications, 5 * 60 * 1000);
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
    } catch (err: any) {
      const code = err?.error_code ?? err?.status ?? "unknown";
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
  users: Array<{ id: string; telegram_id: number; bot_blocked?: boolean }>;
}) {
  let sentCount = 0;
  let failedCount = 0;
  let blockedCount = 0;

  if (!botInstance) {
    return { sentCount: 0, failedCount: 0, blockedCount: 0, botActive: false };
  }

  const text = `${params.title}\n\n${params.body}`;
  for (const u of params.users) {
    if (!u.telegram_id) continue;
    if (u.bot_blocked) {
      blockedCount++;
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: "blocked",
        error_message: "User previously blocked bot",
      });
      continue;
    }
    try {
      await botInstance.api.sendMessage(u.telegram_id, text);
      sentCount++;
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: "sent",
      });
    } catch (err: any) {
      const blocked = err?.error_code === 403;
      if (blocked) {
        blockedCount++;
        await supabaseAdmin.from("users").update({ bot_blocked: true }).eq("id", u.id);
      } else {
        failedCount++;
      }
      await supabaseAdmin.from("announcement_deliveries").insert({
        announcement_id: params.announcementId,
        user_id: u.id,
        status: blocked ? "blocked" : "failed",
        error_message: String(err?.message ?? "Delivery failed").slice(0, 200),
      });
    }
  }

  return { sentCount, failedCount, blockedCount, botActive: true };
}
