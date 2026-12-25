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
    const nowMs = Date.now();
    const startOfUtcDay = new Date(nowMs);
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const [
      userRes,
      sessionRes,
      { data: lastSpin },
      { data: todayDice },
      { data: activeRefs },
      { count: totalReferred },
      { data: announcements },
      { data: shopTiers },
      unreadRes,
      cfg,
    ] = await Promise.all([
      supabaseAdmin
        .from("users")
        .select("id, telegram_id, username, first_name, last_name, photo_url, nova, hashes, ton_balance, daily_rate, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, gift_claimed, status, notifications_muted, notify_mining_ready, notify_referrals, notify_tasks, notify_payments, notify_announcements, created_at, last_seen_at")
        .eq("id", userId)
        .single(),
      supabaseAdmin
        .from("mining_sessions")
        .select("id, started_at, claim_ready_at, claimed_at, session_hours, power_snapshot, base_power_snapshot, purchased_power_snapshot, bonus_power_snapshot, multiplier_snapshot, swap_rate_snapshot, estimated_hashes")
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
      supabaseAdmin
        .from("shop_tiers")
        .select("nova_power, daily_ton")
        .eq("active", true),
      supabaseAdmin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null),
      getPlatformConfig(),
    ]);

    let user = userRes.data;
    if (userRes.error && /column .* does not exist/i.test(String(userRes.error.message ?? ""))) {
      const fbUser = await supabaseAdmin
        .from("users")
        .select("id, telegram_id, username, first_name, last_name, photo_url, nova, hashes, ton_balance, daily_rate, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, gift_claimed, status, notifications_muted, created_at, last_seen_at")
        .eq("id", userId)
        .single();
      if (fbUser.error) throw fbUser.error;
      user = fbUser.data;
    } else if (userRes.error) {
      throw userRes.error;
    }

    let session = sessionRes.data;
    if (sessionRes.error && /column .* does not exist/i.test(String(sessionRes.error.message ?? ""))) {
      const fbSess = await supabaseAdmin
        .from("mining_sessions")
        .select("id, started_at, claim_ready_at, claimed_at")
        .eq("user_id", userId)
        .is("claimed_at", null)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      session = fbSess.data;
    }

    const tierList = Array.isArray(shopTiers) && shopTiers.length > 0 ? shopTiers : undefined;
    const swapRate = Math.max(0.0001, Number(cfg.swap_hash_to_ton_rate ?? 11.5054));
    const multiplier = Math.max(0, Number(cfg.mining_base_rate_multiplier ?? 1));
    const sessionHours = MINING.sanitizeSessionHours(cfg.mining_session_hours ?? 24);
    const basePower = Math.max(
      Number(user?.base_mining_power ?? miningPowerFromNova(user?.nova)),
      miningPowerFromNova(user?.nova)
    );
    const purchasedPower = Math.max(0, Number(user?.purchased_mining_power ?? 0));
    const bonusPower = Math.max(0, Number(user?.bonus_mining_power ?? 0));

    const currentMetrics = MINING.calculateMiningMetrics({
      basePower,
      purchasedPower,
      bonusPower,
      multiplier,
      swapRate,
      sessionHours,
      tierList,
    });

    let miningPayload: any = null;
    if (session) {
      const startMs = new Date(session.started_at).getTime();
      const endMs = new Date(session.claim_ready_at).getTime();
      const derivedHours =
        Number.isFinite(startMs) && endMs > startMs
          ? MINING.sanitizeSessionHours((endMs - startMs) / (60 * 60 * 1000))
          : sessionHours;
      const activeHours = MINING.sanitizeSessionHours(session.session_hours ?? derivedHours);
      const claimMetrics = MINING.calculateMiningMetrics({
        basePower: Math.max(basePower, Number(session.base_power_snapshot ?? 0)),
        purchasedPower: Math.max(purchasedPower, Number(session.purchased_power_snapshot ?? 0)),
        bonusPower: Math.max(bonusPower, Number(session.bonus_power_snapshot ?? 0)),
        multiplier: Number(session.multiplier_snapshot ?? multiplier),
        swapRate: Number(session.swap_rate_snapshot ?? swapRate),
        sessionHours: activeHours,
        tierList,
      });
      const progressInfo = MINING.computeSessionProgress({
        startedAt: session.started_at,
        claimReadyAt: session.claim_ready_at,
        targetHashes: claimMetrics.hashesPerSession,
        nowMs,
      });
      miningPayload = {
        sessionId: session.id,
        startedAt: session.started_at,
        claimReadyAt: session.claim_ready_at,
        sessionHours: activeHours,
        powerSnapshot: claimMetrics.power.totalPower,
        estimatedHashes: claimMetrics.hashesPerSession,
        accruedHashes: progressInfo.accruedHashes,
        claimableHashes: progressInfo.claimableHashes,
        progress: progressInfo.progress,
        remainingMs: progressInfo.remainingMs,
        durationMs: progressInfo.durationMs,
        claimable: progressInfo.claimable,
      };
    }

    const qualifiedFriends = (activeRefs ?? []).filter((r: any) => !r.flagged_abuse).length;

    res.json({
      serverTime: nowMs,
      unreadNotifications: unreadRes.error ? 0 : Number(unreadRes.count ?? 0),
      user,
      mining: miningPayload,
      miningMetrics: currentMetrics,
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
        miningSessionHours: sessionHours,
        miningNovaPerClaim: Number(cfg.mining_nova_per_claim ?? 1300),
        miningRateMultiplier: multiplier,
        slotsEnabled: cfg.games_slots_enabled !== false,
        diceEnabled: cfg.games_dice_enabled !== false,
        swapEnabled: cfg.swap_enabled !== false,
        swapHashToTonRate: swapRate,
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
    const [{ data: user, error }, cfg, { data: shopTiers }] = await Promise.all([
      supabaseAdmin
        .from("users")
        .select("nova, base_mining_power, purchased_mining_power, bonus_mining_power")
        .eq("id", userId)
        .single(),
      getPlatformConfig(),
      supabaseAdmin.from("shop_tiers").select("nova_power, daily_ton").eq("active", true),
    ]);
    if (error) throw error;

    const basePower = Math.max(Number(user.base_mining_power ?? 1000), miningPowerFromNova(user.nova));
    const purchasedPower = Math.max(0, Number(user.purchased_mining_power ?? 0));
    const bonusPower = Math.max(0, Number(user.bonus_mining_power ?? 0));
    const totalPower = MINING.totalPower(basePower, purchasedPower, bonusPower);
    const swapRate = Number(cfg.swap_hash_to_ton_rate ?? 11.5054);
    const mult = Number(cfg.mining_base_rate_multiplier ?? 1);
    const tierList = Array.isArray(shopTiers) && shopTiers.length > 0 ? shopTiers : undefined;
    const dailyRate = MINING.hashesPerDay({ basePower, purchasedPower, bonusPower }, mult, swapRate, tierList);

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
    const body = req.body ?? {};
    const patch: Record<string, boolean> = {};
    if (typeof body.notificationsMuted === "boolean") patch.notifications_muted = body.notificationsMuted;
    if (typeof body.notifyMiningReady === "boolean") patch.notify_mining_ready = body.notifyMiningReady;
    if (typeof body.notifyReferrals === "boolean") patch.notify_referrals = body.notifyReferrals;
    if (typeof body.notifyTasks === "boolean") patch.notify_tasks = body.notifyTasks;
    if (typeof body.notifyPayments === "boolean") patch.notify_payments = body.notifyPayments;
    if (typeof body.notifyAnnouncements === "boolean") patch.notify_announcements = body.notifyAnnouncements;

    if (Object.keys(patch).length === 0 && "notificationsMuted" in body) {
      patch.notifications_muted = Boolean(body.notificationsMuted);
    }

    if (Object.keys(patch).length > 0) {
      const upd = await supabaseAdmin.from("users").update(patch).eq("id", userId);
      if (upd.error && /column .* does not exist/i.test(String(upd.error.message ?? ""))) {
        if ("notifications_muted" in patch) {
          await supabaseAdmin
            .from("users")
            .update({ notifications_muted: patch.notifications_muted })
            .eq("id", userId);
        }
      } else if (upd.error) {
        throw upd.error;
      }
    }

    const camelPrefs: Record<string, boolean> = {};
    if ("notifications_muted" in patch) camelPrefs.notificationsMuted = patch.notifications_muted;
    if ("notify_mining_ready" in patch) camelPrefs.notifyMiningReady = patch.notify_mining_ready;
    if ("notify_referrals" in patch) camelPrefs.notifyReferrals = patch.notify_referrals;
    if ("notify_tasks" in patch) camelPrefs.notifyTasks = patch.notify_tasks;
    if ("notify_payments" in patch) camelPrefs.notifyPayments = patch.notify_payments;
    if ("notify_announcements" in patch) camelPrefs.notifyAnnouncements = patch.notify_announcements;

    res.json({
      ok: true,
      ...(patch.notifications_muted !== undefined ? { notificationsMuted: patch.notifications_muted } : {}),
      preferences: camelPrefs,
    });
  } catch (err) {
    next(err);
  }
});

meRouter.get("/transactions", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const limit = Math.min(Math.max(1, Number(req.query.limit ?? 50)), 100);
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
      miningSessionHours: MINING.sanitizeSessionHours(cfg.mining_session_hours ?? 24),
    });
  } catch (err) {
    next(err);
  }
});
