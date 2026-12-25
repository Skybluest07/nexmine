import { MINING } from "@novamine/shared";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "./configService.js";
import { recordActivity, recordLedger } from "./ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "./notifications.js";

export interface TelegramProfile {
  id: number;
  username?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  language_code?: string | null;
  photo_url?: string | null;
  is_premium?: boolean;
}

export function parseReferralParam(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /^ref_(\d{1,15})$/.exec(String(raw).trim());
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) ? id : null;
}

/**
 * Shared atomic-safe Telegram user registration & profile sync helper.
 * Used identically by POST /auth/telegram and the Grammy bot /start handler.
 * Handles concurrent signup races (23505) without double-crediting welcome or referral bonuses.
 */
export async function registerOrSyncTelegramUser(
  tg: TelegramProfile,
  startParam: string | null | undefined,
  source: "miniapp" | "bot"
): Promise<{
  userId: string;
  isNewUser: boolean;
  welcomeTon: number;
  status: string;
  restrictionReason: string | null;
  giftClaimed: boolean;
}> {
  const cfg = await getPlatformConfig();
  const welcomeTon = Number(cfg.welcome_ton ?? 1.5);
  const referralTon = Number(cfg.referral_ton ?? 0.005);
  const referralNova = Number(cfg.referral_nova ?? 0);
  const referrerTelegramId = parseReferralParam(startParam);

  const { data: existing, error: selErr } = await supabaseAdmin
    .from("users")
    .select("id, telegram_id, username, referrer_id, status, restriction_reason, gift_claimed")
    .eq("telegram_id", tg.id)
    .maybeSingle();
  if (selErr) throw selErr;

  if (existing) {
    const patch: Record<string, any> = {
      username: tg.username ?? null,
      first_name: tg.first_name ?? null,
      last_name: tg.last_name ?? null,
      last_seen_at: new Date().toISOString(),
    };
    if (tg.photo_url !== undefined && tg.photo_url !== null) patch.photo_url = tg.photo_url;
    if (tg.language_code) patch.language_code = tg.language_code;
    if (tg.is_premium !== undefined) patch.is_premium = Boolean(tg.is_premium);

    const { error: updErr } = await supabaseAdmin.from("users").update(patch).eq("id", existing.id);
    if (updErr) throw updErr;

    return {
      userId: existing.id,
      isNewUser: false,
      welcomeTon,
      status: existing.status ?? "active",
      restrictionReason: existing.restriction_reason ?? null,
      giftClaimed: Boolean(existing.gift_claimed ?? true),
    };
  }

  let referrerId: string | null = null;
  if (referrerTelegramId && referrerTelegramId !== tg.id) {
    const { data: refUser } = await supabaseAdmin
      .from("users")
      .select("id, status")
      .eq("telegram_id", referrerTelegramId)
      .maybeSingle();
    if (refUser && (!refUser.status || refUser.status === "active")) {
      referrerId = refUser.id;
    }
  }

  const { data: inserted, error: insErr } = await supabaseAdmin
    .from("users")
    .insert({
      telegram_id: tg.id,
      username: tg.username ?? null,
      first_name: tg.first_name ?? null,
      last_name: tg.last_name ?? null,
      language_code: tg.language_code ?? null,
      photo_url: tg.photo_url ?? null,
      is_premium: Boolean(tg.is_premium),
      referrer_id: referrerId,
      ton_balance: welcomeTon,
      base_mining_power: 1000,
      purchased_mining_power: 0,
      bonus_mining_power: 0,
      mining_power: 1000,
      daily_rate: MINING.hashesPerDay(1000, Number(cfg.mining_base_rate_multiplier ?? 1), Number(cfg.swap_hash_to_ton_rate ?? 11.5054)),
      gift_claimed: false,
      status: "active",
    })
    .select("id")
    .single();

  if (insErr) {
    // Concurrent signup race (bot /start + Mini App opened at exact same instant)
    if (insErr.code === "23505") {
      const { data: racer, error: raceErr } = await supabaseAdmin
        .from("users")
        .select("id, status, restriction_reason, gift_claimed")
        .eq("telegram_id", tg.id)
        .single();
      if (raceErr) throw raceErr;
      return {
        userId: racer.id,
        isNewUser: false,
        welcomeTon,
        status: racer.status ?? "active",
        restrictionReason: racer.restriction_reason ?? null,
        giftClaimed: Boolean(racer.gift_claimed ?? false),
      };
    }
    throw insErr;
  }

  const userId = inserted.id;

  if (welcomeTon > 0) {
    await recordLedger({
      userId,
      asset: "TON",
      amount: welcomeTon,
      balanceAfter: welcomeTon,
      txType: "welcome_bonus",
      description: source === "bot" ? "Welcome bonus on Telegram bot signup" : "Welcome bonus on signup",
      idempotencyKey: `welcome:${userId}`,
    });
  }

  if (referrerId && referrerId !== userId) {
    const now = new Date();
    const monthKey = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const { error: refInsErr } = await supabaseAdmin.from("referrals").insert({
      referrer_id: referrerId,
      referred_id: userId,
      status: "pending",
      month_key: monthKey,
      ton_earned: referralTon,
      nova_earned: referralNova,
    });
    if (refInsErr && refInsErr.code !== "23505") {
      throw refInsErr;
    }
    if (!refInsErr) {
      if (referralTon > 0) {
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
            referenceId: userId,
            description: "Referral signup bonus",
            idempotencyKey: `ref_signup_ton:${referrerId}:${userId}`,
          });
        }
      }
      if (referralNova > 0) {
        const { data: novaAfter, error: novaRpcErr } = await supabaseAdmin.rpc("increment_user_nova", {
          p_user_id: referrerId,
          p_amount: referralNova,
        });
        if (!novaRpcErr) {
          await recordLedger({
            userId: referrerId,
            asset: "NOVA",
            amount: referralNova,
            balanceAfter: novaAfter != null ? Number(novaAfter) : null,
            txType: "referral_bonus",
            referenceType: "user",
            referenceId: userId,
            description: "Referral signup NXP bonus",
            idempotencyKey: `ref_signup_nova:${referrerId}:${userId}`,
          });
        }
      }
      await recordActivity(referrerId, "invite", { label: tg.username ?? tg.first_name ?? "New miner" });
      const friendLabel = tg.username ? `@${tg.username}` : tg.first_name || "A new miner";
      const tmpl = MESSAGE_TEMPLATES.referralBonus(friendLabel, referralTon, referralNova);
      notifyUser({
        userId: referrerId,
        category: "referral",
        title: tmpl.title,
        body: tmpl.body,
        metadata: { referredUserId: userId, tonBonus: referralTon, novaBonus: referralNova },
        dedupeKey: `ref_bonus:${referrerId}:${userId}`,
      }).catch(() => {});
    }
  }

  return {
    userId,
    isNewUser: true,
    welcomeTon,
    status: "active",
    restrictionReason: null,
    giftClaimed: false,
  };
}
