import { Router } from "express";
import { streakRouter } from "./streak.js";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { MINING, miningPowerFromNova } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";

export const meRouter = Router();
meRouter.use("/streak", streakRouter);

meRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const [
      { data: user, error },
      { data: session },
      { data: lastSpin },
      { data: todayDice },
      { data: activeRefs },
      { count: totalReferred },
      { data: announcements },
      cfg,
    ] = await Promise.all([
      supabaseAdmin
        .from("users")
        .select("id, telegram_id, username, first_name, last_name, photo_url, nova, hashes, ton_balance, daily_rate, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, gift_claimed, status, notifications_muted, created_at, last_seen_at")
        .eq("id", userId)
        .single(),
      supabaseAdmin
        .from("mining_sessions")
        .select("id, started_at, claim_ready_at, claimed_at")
        .eq("user_id", userId)
        .is("claimed_at", null)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("slot_spins")
        .select("next_available_at")
        .eq("user_id", userId)
        .order("spun_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("dice_rolls")
        .select("id, value, reward, rolled_at")
        .eq("user_id", userId)
        .gte("rolled_at", startOfUtcDay.toISOString())
        .maybeSingle(),
      supabaseAdmin
        .from("referrals")
        .select("id, flagged_abuse")
        .eq("referrer_id", userId)
        .eq("status", "active"),
      supabaseAdmin
        .from("referrals")
        .select("id", { count: "exact", head: true })
        .eq("referrer_id", userId),
      supabaseAdmin
        .from("announcements")
        .select("id, title, body, pinned, sent_at, created_at")
        .eq("status", "sent")
        .order("created_at", { ascending: false })
        .limit(5),
      getPlatformConfig(),
    ]);

    if (error) throw error;

    const qualifiedFriends = (activeRefs ?? []).filter((r: any) => !r.flagged_abuse).length;

    res.json({
      user,
      mining: session
        ? {
            sessionId: session.id,
            startedAt: session.started_at,
            claimReadyAt: session.claim_ready_at,
            claimable: session.claim_ready_at
              ? new Date(session.claim_ready_at).getTime() <= Date.now()
              : false,
          }
        : null,
      slots: { nextAvailableAt: lastSpin?.next_available_at ?? null },
      dice: {
        todayRolled: !!todayDice,
        todayValue: todayDice?.value ?? null,
        todayReward: todayDice?.reward ?? null,
      },
      referrals: {
        total: totalReferred ?? 0,
        qualified: qualifiedFriends,
        requiredForWithdraw: Number(cfg.withdraw_required_refs ?? 5),
        activeDaysRequired: Number(cfg.referral_active_days_required ?? 10),
      },
      announcements: announcements ?? [],
      config: {
        platformName: cfg.platform_name ?? "NEXMINE",
        tagline: cfg.tagline ?? "Mine. Earn. Grow.",
        botUsername: cfg.bot_username ?? "GetNexMineBot",
        maintenanceMode: !!cfg.maintenance_mode,
        maintenanceMessage: cfg.maintenance_message ?? "",
        miningEnabled: cfg.mining_enabled !== false,
        miningSessionHours: Number(cfg.mining_session_hours ?? 24),
        miningNovaPerClaim: Number(cfg.mining_nova_per_claim ?? 1300),
        miningRateMultiplier: Number(cfg.mining_base_rate_multiplier ?? 1),
        slotsEnabled: cfg.games_slots_enabled !== false,
        diceEnabled: cfg.games_dice_enabled !== false,
        swapEnabled: cfg.swap_enabled !== false,
        swapHashToTonRate: Number(cfg.swap_hash_to_ton_rate ?? 11.5054),
        withdrawalsEnabled: cfg.withdrawals_enabled !== false,
        minWithdrawTon: Number(cfg.min_withdraw_ton ?? 2.0),
        withdrawRequiredRefs: Number(cfg.withdraw_required_refs ?? 5),
        welcomeTon: Number(cfg.welcome_ton ?? 1.5),
        referralTon: Number(cfg.referral_ton ?? 0.005),
        adsEnabled: !!cfg.ads_enabled,
        adProvider: cfg.ad_provider ?? "unconfigured",
        adRewardNova: Number(cfg.ad_reward_nova ?? 25),
      },
    });
  } catch (err) {
    next(err);
  }
});

meRouter.patch("/mining-power", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const [{ data: user, error }, cfg] = await Promise.all([
      supabaseAdmin
        .from("users")
        .select("nova, base_mining_power, purchased_mining_power, bonus_mining_power")
        .eq("id", userId)
        .single(),
      getPlatformConfig(),
    ]);
    if (error) throw error;

    const basePower = Math.max(Number(user.base_mining_power ?? 1000), miningPowerFromNova(user.nova));
    const purchasedPower = Math.max(0, Number(user.purchased_mining_power ?? 0));
    const bonusPower = Math.max(0, Number(user.bonus_mining_power ?? 0));
    const totalPower = MINING.totalPower(basePower, purchasedPower, bonusPower);
    const swapRate = Number(cfg.swap_hash_to_ton_rate ?? 11.5054);
    const mult = Number(cfg.mining_base_rate_multiplier ?? 1);
    const dailyRate = MINING.hashesPerSession({ basePower, purchasedPower, bonusPower }, mult, swapRate);

    await supabaseAdmin
      .from("users")
      .update({
        base_mining_power: basePower,
        mining_power: totalPower,
        daily_rate: dailyRate,
      })
      .eq("id", userId);

    res.json({
      mining_power: totalPower,
      base_mining_power: basePower,
      purchased_mining_power: purchasedPower,
      bonus_mining_power: bonusPower,
      daily_rate: dailyRate,
    });
  } catch (err) {
    next(err);
  }
});

meRouter.patch("/preferences", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const notificationsMuted = Boolean(req.body?.notificationsMuted);
    await supabaseAdmin
      .from("users")
      .update({ notifications_muted: notificationsMuted })
      .eq("id", userId);
    res.json({ ok: true, notificationsMuted });
  } catch (err) {
    next(err);
  }
});

meRouter.get("/transactions", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const limit = Math.min(Number(req.query.limit ?? 50), 100);
    const { data, error } = await supabaseAdmin
      .from("ledger_transactions")
      .select("id, asset, amount, balance_after, tx_type, description, reference_id, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(limit);
    if (error) throw error;
    res.json({ transactions: data ?? [] });
  } catch (err) {
    next(err);
  }
});

meRouter.get("/withdrawals", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data, error } = await supabaseAdmin
      .from("withdrawals")
      .select("id, amount_ton, wallet_address, status, tx_hash, requested_at, processed_at, notes")
      .eq("user_id", userId)
      .order("requested_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    res.json({ withdrawals: data ?? [] });
  } catch (err) {
    next(err);
  }
});

meRouter.get("/purchases", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data, error } = await supabaseAdmin
      .from("shop_purchases")
      .select("id, tier_id, nova_granted, ton_paid, tx_hash, status, verification_status, verification_note, created_at, confirmed_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) throw error;
    res.json({ purchases: data ?? [] });
  } catch (err) {
    next(err);
  }
});

meRouter.get("/config", requireAuth, async (_req: any, res: any, next: any) => {
  try {
    const cfg = await getPlatformConfig();
    res.json({
      minWithdrawTon: Number(cfg.min_withdraw_ton ?? 2.0),
      welcomeTon: Number(cfg.welcome_ton ?? 1.5),
      referralTon: Number(cfg.referral_ton ?? 0.005),
      swapRate: Number(cfg.swap_hash_to_ton_rate ?? 11.5054),
      withdrawRequiredRefs: Number(cfg.withdraw_required_refs ?? 5),
      miningEnabled: cfg.mining_enabled !== false,
      maintenanceMode: !!cfg.maintenance_mode,
    });
  } catch (err) {
    next(err);
  }
});
