import { supabaseAdmin } from "../lib/supabase.js";
import { config } from "../config.js";

export type NotificationCategory =
  | "mining"
  | "referral"
  | "task"
  | "rank"
  | "payment"
  | "announcement"
  | "warning"
  | "system";

export interface NotificationPrefs {
  notifications_muted?: boolean;
  notify_mining_ready?: boolean;
  notify_referrals?: boolean;
  notify_tasks?: boolean;
  notify_payments?: boolean;
  notify_announcements?: boolean;
  bot_blocked?: boolean;
  bot_deactivated?: boolean;
  status?: string;
}

export function escapeTgHtml(text: unknown): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Standardized NEXMINE message templates used across bot & in-app notifications. */
export const MESSAGE_TEMPLATES = {
  welcome: (brand: string, _tagline: string, startParam?: string | null) => ({
    title: `Welcome to ${brand}`,
    body: [
      `⚡ <b>WELCOME TO ${escapeTgHtml(brand)}</b>`,
      "",
      "Your mining journey starts here.",
      "",
      "⛏ Mine NXP.",
      "⚡ Grow your mining power.",
      "💎 Earn rewards.",
      "",
      "<b>MINE. EARN. GROW.</b>",
      startParam ? `\nReferral linked: <code>${escapeTgHtml(startParam)}</code>` : "",
    ]
      .filter((line, idx, arr) => line !== "" || arr[idx - 1] !== "")
      .join("\n"),
  }),
  miningReady: (firstName?: string | null) => ({
    title: "Mining Session Ready",
    body: `Your NEXMINE session is complete, ${firstName || "Miner"}. Open the app to claim your hashes and NXP points and start the next cycle.`,
  }),
  miningClaimed: (hashesEarned: number, novaEarned: number) => ({
    title: "Mining Rewards Claimed",
    body: `Claimed +${hashesEarned.toFixed(6)} H and +${novaEarned.toLocaleString()} NXP to your wallet balance.`,
  }),
  taskReward: (label: string, reward: number) => ({
    title: "Task Reward Credited",
    body: `Verified "${label}". +${reward.toLocaleString()} NXP added to your balance.`,
  }),
  referralBonus: (friendLabel: string, tonBonus: number, novaBonus = 0) => {
    const parts: string[] = [];
    if (tonBonus > 0) parts.push(`+${tonBonus} TON`);
    if (novaBonus > 0) parts.push(`+${novaBonus.toLocaleString()} NXP`);
    return {
      title: "New Referral Joined",
      body: `${friendLabel} joined NEXMINE via your invite link.${parts.length ? ` Bonus credited: ${parts.join(" & ")}.` : ""}`,
    };
  },
  referralMilestone: (count: number, reward: number) => ({
    title: "Referral Milestone Unlocked",
    body: `You claimed the ${count} active friends milestone and received +${reward.toLocaleString()} NXP.`,
  }),
  rankAchieved: (label: string, power: number) => ({
    title: `Rank Reached: ${label}`,
    body: `Congratulations! Your base mining tier upgraded to ${label} (${power.toLocaleString()} base power).`,
  }),
  shopPurchaseSubmitted: (tierLabel: string, tonPaid: number) => ({
    title: "Upgrade Order Created",
    body: `Your ${tierLabel} order (${tonPaid} TON) is awaiting automatic TON network confirmation.`,
  }),
  shopPurchaseConfirmed: (tierLabel: string, powerAdded: number) => ({
    title: "⚡ Upgrade Activated!",
    body: [
      `Your ${tierLabel} mining upgrade has been successfully confirmed on TON.`,
      "",
      `+${powerAdded.toLocaleString()} NXP`,
      "Your mining power has been updated.",
      "",
      "Mine. Earn. Grow.",
    ].join("\n"),
  }),
  upgradeActivated: (tierLabel: string, nxpAdded: number) => ({
    title: "⚡ Upgrade Activated!",
    body: [
      `Your ${tierLabel} mining upgrade has been successfully confirmed on TON.`,
      "",
      `+${nxpAdded.toLocaleString()} NXP`,
      "Your mining power has been updated.",
      "",
      "Mine. Earn. Grow.",
    ].join("\n"),
  }),
  shopPurchaseRejected: (tierLabel: string, note?: string | null) => ({
    title: "Upgrade Order Closed",
    body: `Your ${tierLabel} order could not be fulfilled.${note ? ` Reason: ${note}` : " Please contact support with your order reference."}`,
  }),
  withdrawalPending: (amountTon: number, walletAddress: string) => ({
    title: "Withdrawal Pending Review",
    body: `Requested ${amountTon.toFixed(4)} TON to ${walletAddress.slice(0, 10)}…. Pending manual administrator review.`,
  }),
  withdrawalConfirmed: (amountTon: number, txHash?: string | null) => ({
    title: "Withdrawal Sent",
    body: `Your withdrawal of ${amountTon.toFixed(4)} TON has been marked sent.${txHash ? ` Ref: ${txHash.slice(0, 16)}…` : ""}`,
  }),
  withdrawalRejected: (amountTon: number, note?: string | null) => ({
    title: "Withdrawal Rejected & Refunded",
    body: `Your withdrawal request of ${amountTon.toFixed(4)} TON was rejected and refunded to your TON balance.${note ? ` Reason: ${note}` : ""}`,
  }),
  accountWarning: (status: string, reason?: string | null) => ({
    title: `Account Status: ${status.toUpperCase()}`,
    body: `Your account status changed to ${status}.${reason ? ` Reason: ${reason}` : ""}`,
  }),
};

export function isCategoryAllowed(prefs: NotificationPrefs | null | undefined, category: NotificationCategory): boolean {
  if (!prefs) return true;
  if (prefs.status && prefs.status !== "active" && category !== "warning") return false;
  if (prefs.notifications_muted && category !== "warning") return false;
  switch (category) {
    case "mining":
      return prefs.notify_mining_ready !== false;
    case "referral":
      return prefs.notify_referrals !== false;
    case "task":
      return prefs.notify_tasks !== false;
    case "payment":
      return prefs.notify_payments !== false;
    case "announcement":
      return prefs.notify_announcements !== false;
    default:
      return true;
  }
}

export function isTelegramPermanentError(err: any): { permanent: boolean; blocked: boolean; deactivated: boolean; retryAfterSec?: number } {
  const code = Number(err?.error_code ?? err?.status ?? 0);
  const msg = String(err?.description ?? err?.message ?? "").toLowerCase();
  if (code === 429) {
    const retryAfterSec = Math.min(60, Math.max(1, Number(err?.parameters?.retry_after ?? 2)));
    return { permanent: false, blocked: false, deactivated: false, retryAfterSec };
  }
  const deactivated = msg.includes("deactivated") || msg.includes("user is deactivated");
  const blocked =
    code === 403 ||
    msg.includes("bot was blocked") ||
    msg.includes("forbidden") ||
    msg.includes("chat not found") && deactivated;
  if (deactivated) return { permanent: true, blocked: true, deactivated: true };
  if (blocked) return { permanent: true, blocked: true, deactivated: false };
  if (code === 400 && (msg.includes("chat not found") || msg.includes("peer_id_invalid"))) {
    return { permanent: true, blocked: false, deactivated: true };
  }
  return { permanent: false, blocked: false, deactivated: false };
}

/** Records an in-app notification safely (no-op if dedupe_key already exists). */
export async function createInAppNotification(params: {
  userId: string;
  category: NotificationCategory;
  title: string;
  body: string;
  metadata?: Record<string, any>;
  dedupeKey?: string;
}): Promise<boolean> {
  try {
    const { error } = await supabaseAdmin.from("notifications").insert({
      user_id: params.userId,
      category: params.category,
      title: String(params.title).slice(0, 140),
      body: String(params.body).slice(0, 1200),
      metadata: params.metadata ?? {},
      dedupe_key: params.dedupeKey ?? null,
    });
    if (error && error.code !== "23505") {
      // Safe fallback when migration 0007 has not been applied on remote DB yet
      return false;
    }
    return !error;
  } catch {
    return false;
  }
}

/** Queues a durable Telegram notification job (enforces preferences and dedupe_key). */
export async function queueTelegramNotificationJob(params: {
  userId: string;
  telegramId?: number | null;
  category: NotificationCategory;
  title: string;
  body: string;
  metadata?: Record<string, any>;
  dedupeKey?: string;
  maxAttempts?: number;
}): Promise<{ queued: boolean; reason?: string }> {
  try {
    const { data: user } = await supabaseAdmin
      .from("users")
      .select(
        "telegram_id, status, notifications_muted, notify_mining_ready, notify_referrals, notify_tasks, notify_payments, notify_announcements, bot_blocked, bot_deactivated"
      )
      .eq("id", params.userId)
      .maybeSingle();

    const tgId = Number(params.telegramId ?? user?.telegram_id ?? 0);
    if (!tgId) return { queued: false, reason: "no_telegram_id" };
    if (user?.bot_blocked) return { queued: false, reason: "bot_blocked" };
    if (user?.bot_deactivated) return { queued: false, reason: "bot_deactivated" };
    if (!isCategoryAllowed(user, params.category)) return { queued: false, reason: "muted_by_preference" };

    const { error } = await supabaseAdmin.from("notification_jobs").insert({
      user_id: params.userId,
      telegram_id: tgId,
      channel: "telegram",
      category: params.category,
      title: String(params.title).slice(0, 140),
      body: String(params.body).slice(0, 2000),
      metadata: params.metadata ?? {},
      dedupe_key: params.dedupeKey ?? null,
      status: "pending",
      attempts: 0,
      max_attempts: Math.max(1, Math.min(8, Number(params.maxAttempts ?? 4))),
      next_run_at: new Date().toISOString(),
    });
    if (error) {
      if (error.code === "23505") return { queued: false, reason: "duplicate" };
      return { queued: false, reason: error.message };
    }
    return { queued: true };
  } catch (err: any) {
    return { queued: false, reason: err?.message ?? "queue_error" };
  }
}

/** Convenience helper: creates an in-app notification AND optionally queues a durable Telegram job. */
export async function notifyUser(params: {
  userId: string;
  telegramId?: number | null;
  category: NotificationCategory;
  title: string;
  body: string;
  metadata?: Record<string, any>;
  dedupeKey?: string;
  sendTelegram?: boolean;
}) {
  const inAppCreated = await createInAppNotification({
    userId: params.userId,
    category: params.category,
    title: params.title,
    body: params.body,
    metadata: params.metadata,
    dedupeKey: params.dedupeKey,
  });
  let telegramResult: { queued: boolean; reason?: string } = { queued: false, reason: "not_requested" };
  if (params.sendTelegram !== false) {
    telegramResult = await queueTelegramNotificationJob({
      userId: params.userId,
      telegramId: params.telegramId,
      category: params.category,
      title: params.title,
      body: params.body,
      metadata: params.metadata,
      dedupeKey: params.dedupeKey ? `tg:${params.dedupeKey}` : undefined,
    });
  }
  return { inAppCreated, telegram: telegramResult };
}

/**
 * Processes due notification_jobs in safe bounded batches.
 * - Recovers stale "processing" locks (> 5 min) so jobs resume cleanly after API restart.
 * - Re-checks user mute/block/deactivated preferences right before sending.
 * - Respects Telegram retry_after (429) and applies exponential backoff up to max_attempts.
 */
export async function processPendingNotificationJobs(options: {
  sendFn: (telegramId: number, text: string, job: any) => Promise<void>;
  batchSize?: number;
  nowMs?: number;
  paceMs?: number;
}): Promise<{ processed: number; sent: number; retried: number; failed: number; blocked: number; skipped: number }> {
  const stats = { processed: 0, sent: 0, retried: 0, failed: 0, blocked: 0, skipped: 0 };
  const batchSize = Math.max(1, Math.min(100, options.batchSize ?? 25));
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const staleCutoffIso = new Date(nowMs - 5 * 60 * 1000).toISOString();

  // Recover orphaned processing jobs after restart
  try {
    await supabaseAdmin
      .from("notification_jobs")
      .update({ status: "pending", locked_at: null, updated_at: nowIso })
      .eq("status", "processing")
      .lt("locked_at", staleCutoffIso);
  } catch {
    return stats;
  }

  const { data: dueJobs, error } = await supabaseAdmin
    .from("notification_jobs")
    .select("*")
    .eq("status", "pending")
    .lte("next_run_at", nowIso)
    .order("next_run_at", { ascending: true })
    .limit(batchSize);

  if (error || !Array.isArray(dueJobs) || dueJobs.length === 0) return stats;

  for (const job of dueJobs) {
    // Optimistically claim job
    const { data: claimed } = await supabaseAdmin
      .from("notification_jobs")
      .update({ status: "processing", locked_at: nowIso, updated_at: nowIso })
      .eq("id", job.id)
      .eq("status", "pending")
      .select("id")
      .maybeSingle();
    if (!claimed) continue;

    stats.processed++;

    if (job.user_id) {
      const { data: u } = await supabaseAdmin
        .from("users")
        .select(
          "telegram_id, status, notifications_muted, notify_mining_ready, notify_referrals, notify_tasks, notify_payments, notify_announcements, bot_blocked, bot_deactivated"
        )
        .eq("id", job.user_id)
        .maybeSingle();
      if (!u || u.bot_blocked || u.bot_deactivated || !isCategoryAllowed(u, job.category)) {
        const reason = !u ? "user_missing" : u.bot_blocked ? "bot_blocked" : u.bot_deactivated ? "bot_deactivated" : "muted";
        await supabaseAdmin
          .from("notification_jobs")
          .update({ status: u?.bot_blocked || u?.bot_deactivated ? "blocked" : "skipped", last_error: reason, locked_at: null, updated_at: nowIso })
          .eq("id", job.id);
        if (u?.bot_blocked || u?.bot_deactivated) stats.blocked++;
        else stats.skipped++;
        continue;
      }
    }

    const attempts = Number(job.attempts ?? 0) + 1;
    const maxAttempts = Math.max(1, Number(job.max_attempts ?? 4));
    const text = `${job.title}\n\n${job.body}`;

    try {
      await options.sendFn(Number(job.telegram_id), text, job);
      await supabaseAdmin
        .from("notification_jobs")
        .update({
          status: "sent",
          attempts,
          sent_at: new Date().toISOString(),
          locked_at: null,
          last_error: null,
          updated_at: new Date().toISOString(),
        })
        .eq("id", job.id);
      stats.sent++;
    } catch (err: any) {
      const info = isTelegramPermanentError(err);
      const errMsg = String(err?.description ?? err?.message ?? "Send failed").slice(0, 240);

      if (info.permanent) {
        await supabaseAdmin
          .from("notification_jobs")
          .update({ status: "blocked", attempts, locked_at: null, last_error: errMsg, updated_at: new Date().toISOString() })
          .eq("id", job.id);
        if (job.user_id) {
          const patch: Record<string, any> = {};
          if (info.blocked) patch.bot_blocked = true;
          if (info.deactivated) patch.bot_deactivated = true;
          if (Object.keys(patch).length > 0) {
            await supabaseAdmin.from("users").update(patch).eq("id", job.user_id);
          }
        }
        stats.blocked++;
      } else if (attempts >= maxAttempts) {
        await supabaseAdmin
          .from("notification_jobs")
          .update({ status: "failed", attempts, locked_at: null, last_error: errMsg, updated_at: new Date().toISOString() })
          .eq("id", job.id);
        stats.failed++;
      } else {
        const backoffSec = info.retryAfterSec ?? Math.min(3600, 15 * 2 ** (attempts - 1));
        const nextRunAt = new Date(nowMs + backoffSec * 1000).toISOString();
        await supabaseAdmin
          .from("notification_jobs")
          .update({
            status: "pending",
            attempts,
            next_run_at: nextRunAt,
            locked_at: null,
            last_error: errMsg,
            updated_at: new Date().toISOString(),
          })
          .eq("id", job.id);
        stats.retried++;
      }
    }

    const paceMs = options.paceMs ?? (config.isProd ? 40 : 0);
    if (paceMs > 0) await new Promise((r) => setTimeout(r, paceMs));
  }

  return stats;
}

/** Optional direct helper to check whether bot is active before building direct CTA buttons. */
export function buildNotificationCtaUrl(botUsername: string, startParam?: string | null): string {
  const cleanDirect = (config.publicAppUrl || "").trim().replace(/\/$/, "");
  if (/^https:\/\//i.test(cleanDirect)) {
    return `${cleanDirect}${startParam ? `?startapp=${encodeURIComponent(startParam)}` : ""}`;
  }
  return `https://t.me/${botUsername}/app${startParam ? `?startapp=${encodeURIComponent(startParam)}` : ""}`;
}
