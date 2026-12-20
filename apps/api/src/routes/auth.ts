import { Router } from "express";
import { z } from "zod";
import { validateInitData } from "../auth/telegram.js";
import { signUserJwt } from "../auth/jwt.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { requireAuth } from "../middleware/auth.js";
import { getPlatformConfig } from "../services/configService.js";
import { recordActivity, recordLedger } from "../services/ledger.js";

export const authRouter = Router();

const Body = z.object({
  initData: z.string().min(1),
  startParam: z.string().nullish(),
});

authRouter.post("/telegram", async (req, res, next) => {
  try {
    const { initData, startParam } = Body.parse(req.body);
    const validated = validateInitData(initData);
    const tg = validated.user;
    const ref = startParam ?? validated.startParam ?? null;
    const referrerTelegramId = parseReferral(ref);

    const cfg = await getPlatformConfig();
    const welcomeTon = Number(cfg.welcome_ton ?? 1.5);
    const referralTon = Number(cfg.referral_ton ?? 0.005);
    const referralNova = Number(cfg.referral_nova ?? 0);

    const { data: existing, error: selErr } = await supabaseAdmin
      .from("users")
      .select("id, telegram_id, username, referrer_id, status, restriction_reason, gift_claimed")
      .eq("telegram_id", tg.id)
      .maybeSingle();
    if (selErr) throw selErr;

    let userId: string;
    let isNewUser = false;

    if (!existing) {
      isNewUser = true;
      let referrerId: string | null = null;
      if (referrerTelegramId && referrerTelegramId !== tg.id) {
        const { data: refUser } = await supabaseAdmin
          .from("users")
          .select("id")
          .eq("telegram_id", referrerTelegramId)
          .maybeSingle();
        referrerId = refUser?.id ?? null;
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
          is_premium: !!tg.is_premium,
          referrer_id: referrerId,
          ton_balance: welcomeTon,
          gift_claimed: false,
          status: "active",
        })
        .select("id")
        .single();
      if (insErr) throw insErr;
      userId = inserted.id;

      if (welcomeTon > 0) {
        await recordLedger({
          userId,
          asset: "TON",
          amount: welcomeTon,
          balanceAfter: welcomeTon,
          txType: "welcome_bonus",
          description: "Welcome bonus on signup",
          idempotencyKey: `welcome:${userId}`,
        });
      }

      if (referrerId) {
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
            if (tonRpcErr) throw tonRpcErr;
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
          if (referralNova > 0) {
            const { data: novaAfter, error: novaRpcErr } = await supabaseAdmin.rpc("increment_user_nova", {
              p_user_id: referrerId,
              p_amount: referralNova,
            });
            if (novaRpcErr) throw novaRpcErr;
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
          await recordActivity(referrerId, "invite", { label: tg.username ?? tg.first_name ?? "New miner" });
        }
      }
    } else {
      if (existing.status && existing.status !== "active") {
        return res.status(403).json({
          error:
            existing.status === "banned"
              ? "This account has been permanently restricted."
              : "This account is temporarily suspended.",
          reason: existing.restriction_reason ?? null,
        });
      }
      userId = existing.id;
      const { error: updErr } = await supabaseAdmin
        .from("users")
        .update({
          username: tg.username ?? null,
          first_name: tg.first_name ?? null,
          last_name: tg.last_name ?? null,
          photo_url: tg.photo_url ?? null,
          last_seen_at: new Date().toISOString(),
        })
        .eq("id", userId);
      if (updErr) throw updErr;
    }

    const accessToken = signUserJwt({
      id: userId,
      telegramId: tg.id,
      username: tg.username,
    });

    const { data: freshUser, error: freshErr } = await supabaseAdmin
      .from("users")
      .select("gift_claimed, ton_balance, status")
      .eq("id", userId)
      .single();
    if (freshErr) throw freshErr;

    res.json({
      accessToken,
      refreshToken: accessToken,
      isNewUser,
      welcomeTon,
      giftClaimed: isNewUser ? false : Boolean(freshUser?.gift_claimed ?? true),
      user: {
        id: userId,
        telegramId: tg.id,
        username: tg.username ?? null,
        firstName: tg.first_name ?? null,
        lastName: tg.last_name ?? null,
        photoUrl: tg.photo_url ?? null,
      },
    });
  } catch (err) {
    next(err);
  }
});

function parseReferral(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const m = /^ref_(\d{1,15})$/.exec(raw);
  if (!m) return null;
  const id = Number(m[1]);
  return Number.isFinite(id) ? id : null;
}

authRouter.post("/claim-gift", requireAuth, async (req: any, res, next) => {
  try {
    const userId = req.auth!.sub;
    await supabaseAdmin.from("users").update({ gift_claimed: true }).eq("id", userId);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
