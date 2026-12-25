import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { MINING, miningPowerFromNova, tierFromNova } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { checkIdempotency, recordActivity, recordLedger, storeIdempotency } from "../services/ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "../services/notifications.js";

export const miningRouter = Router();

async function getActiveShopTiers() {
  try {
    const { data } = await supabaseAdmin
      .from("shop_tiers")
      .select("nova_power, daily_ton")
      .eq("active", true);
    return Array.isArray(data) && data.length > 0 ? data : undefined;
  } catch {
    return undefined;
  }
}

miningRouter.post("/start", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const [cfg, tierList] = await Promise.all([getPlatformConfig(), getActiveShopTiers()]);

    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform is under maintenance." });
    }
    if (cfg.mining_enabled === false) {
      return res.status(403).json({ error: "Mining is currently paused by the administrator." });
    }

    const { data: active } = await supabaseAdmin
      .from("mining_sessions")
      .select("id, started_at, claim_ready_at, session_hours, estimated_hashes")
      .eq("user_id", userId)
      .is("claimed_at", null)
      .maybeSingle();

    if (active) {
      return res.status(409).json({
        error: "Mining session already active",
        sessionId: active.id,
        startedAt: active.started_at,
        claimReadyAt: active.claim_ready_at,
      });
    }

    const { data: user } = await supabaseAdmin
      .from("users")
      .select("nova, base_mining_power, purchased_mining_power, bonus_mining_power")
      .eq("id", userId)
      .maybeSingle();

    const sessionHours = MINING.sanitizeSessionHours(cfg.mining_session_hours ?? 24);
    const multiplier = Math.max(0, Number(cfg.mining_base_rate_multiplier ?? 1));
    const swapRate = Math.max(0.0001, Number(cfg.swap_hash_to_ton_rate ?? 11.5054));
    const basePower = Math.max(
      Number(user?.base_mining_power ?? miningPowerFromNova(user?.nova)),
      miningPowerFromNova(user?.nova)
    );
    const purchasedPower = Math.max(0, Number(user?.purchased_mining_power ?? 0));
    const bonusPower = Math.max(0, Number(user?.bonus_mining_power ?? 0));

    const metrics = MINING.calculateMiningMetrics({
      basePower,
      purchasedPower,
      bonusPower,
      multiplier,
      swapRate,
      sessionHours,
      tierList,
    });

    const startedAt = new Date();
    const claimReadyAt = new Date(startedAt.getTime() + sessionHours * 60 * 60 * 1000);

    // Try inserting with full historical snapshots (migration 0007); fall back safely if columns absent.
    let inserted: any = null;
    let error: any = null;

    const fullPayload = {
      user_id: userId,
      started_at: startedAt.toISOString(),
      claim_ready_at: claimReadyAt.toISOString(),
      session_hours: sessionHours,
      power_snapshot: metrics.power.totalPower,
      base_power_snapshot: metrics.power.basePower,
      purchased_power_snapshot: metrics.power.purchasedPower,
      bonus_power_snapshot: metrics.power.bonusPower,
      multiplier_snapshot: metrics.multiplier,
      swap_rate_snapshot: metrics.swapRate,
      estimated_hashes: metrics.hashesPerSession,
    };

    const fullInsert = await supabaseAdmin
      .from("mining_sessions")
      .insert(fullPayload)
      .select("id, started_at, claim_ready_at")
      .single();

    if (fullInsert.error && /column .* does not exist/i.test(String(fullInsert.error.message ?? ""))) {
      const fallback = await supabaseAdmin
        .from("mining_sessions")
        .insert({
          user_id: userId,
          started_at: startedAt.toISOString(),
          claim_ready_at: claimReadyAt.toISOString(),
        })
        .select("id, started_at, claim_ready_at")
        .single();
      inserted = fallback.data;
      error = fallback.error;
    } else {
      inserted = fullInsert.data;
      error = fullInsert.error;
    }

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "Mining session already active" });
      }
      throw error;
    }

    res.json({
      sessionId: inserted.id,
      startedAt: inserted.started_at,
      claimReadyAt: inserted.claim_ready_at,
      sessionHours,
      estimatedHashes: metrics.hashesPerSession,
      hashesPerDay: metrics.hashesPerDay,
      powerSnapshot: metrics.power.totalPower,
      serverTime: Date.now(),
    });
  } catch (err) {
    next(err);
  }
});

miningRouter.post("/claim", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const idemKey = req.headers["x-idempotency-key"] as string | undefined;

    const cached = await checkIdempotency(idemKey, userId, "mining_claim");
    if (cached) return res.status(cached.statusCode).json(cached.body);

    const [cfg, tierList] = await Promise.all([getPlatformConfig(), getActiveShopTiers()]);
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

    const { data: session, error: selErr } = await supabaseAdmin
      .from("mining_sessions")
      .select("id, started_at, claim_ready_at, claimed_at, session_hours, base_power_snapshot, purchased_power_snapshot, bonus_power_snapshot, multiplier_snapshot, swap_rate_snapshot, estimated_hashes")
      .eq("user_id", userId)
      .is("claimed_at", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();

    let activeSession = session;
    if (selErr && /column .* does not exist/i.test(String(selErr.message ?? ""))) {
      const fb = await supabaseAdmin
        .from("mining_sessions")
        .select("id, started_at, claim_ready_at, claimed_at")
        .eq("user_id", userId)
        .is("claimed_at", null)
        .order("started_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (fb.error) throw fb.error;
      activeSession = fb.data;
    } else if (selErr) {
      throw selErr;
    }

    if (!activeSession) return res.status(404).json({ error: "No active mining session" });

    const nowMs = Date.now();
    const readyMs = new Date(activeSession.claim_ready_at).getTime();
    if (!Number.isFinite(readyMs) || readyMs > nowMs) {
      return res.status(425).json({
        error: "Not claimable yet",
        claimReadyAt: activeSession.claim_ready_at,
        remainingMs: Math.max(0, readyMs - nowMs),
        serverTime: nowMs,
      });
    }

    const { data: user } = await supabaseAdmin
      .from("users")
      .select("mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, hashes, ton_balance, nova, username, first_name")
      .eq("id", userId)
      .single();
    if (!user) return res.status(404).json({ error: "User not found" });

    const currentMultiplier = Math.max(0, Number(cfg.mining_base_rate_multiplier ?? 1));
    const currentSwapRate = Math.max(0.0001, Number(cfg.swap_hash_to_ton_rate ?? 11.5054));
    const novaPerClaim = Math.max(0, Number(cfg.mining_nova_per_claim ?? MINING.NOVA_PER_CLAIM));

    // Derive session duration strictly from server timestamps when snapshot is absent
    const startMs = new Date(activeSession.started_at).getTime();
    const derivedHours =
      Number.isFinite(startMs) && readyMs > startMs
        ? MINING.sanitizeSessionHours((readyMs - startMs) / (60 * 60 * 1000))
        : MINING.sanitizeSessionHours(cfg.mining_session_hours ?? 24);
    const sessionHours = MINING.sanitizeSessionHours(activeSession.session_hours ?? derivedHours);

    const prevNova = Number(user.nova ?? 0);
    const prevTier = tierFromNova(prevNova);

    const currentBasePower = Math.max(
      Number(user.base_mining_power ?? miningPowerFromNova(prevNova)),
      miningPowerFromNova(prevNova)
    );
    const currentPurchasedPower = Math.max(0, Number(user.purchased_mining_power ?? 0));
    const currentBonusPower = Math.max(0, Number(user.bonus_mining_power ?? 0));

    // Preserve snapshotted power/rate/multiplier when session started if present
    // while still honoring mid-session upgrades if current power is higher.
    const claimBasePower = Math.max(currentBasePower, Number(activeSession.base_power_snapshot ?? 0));
    const claimPurchasedPower = Math.max(currentPurchasedPower, Number(activeSession.purchased_power_snapshot ?? 0));
    const claimBonusPower = Math.max(currentBonusPower, Number(activeSession.bonus_power_snapshot ?? 0));
    const claimMultiplier = Number(activeSession.multiplier_snapshot ?? currentMultiplier);
    const claimSwapRate = Number(activeSession.swap_rate_snapshot ?? currentSwapRate);

    const claimMetrics = MINING.calculateMiningMetrics({
      basePower: claimBasePower,
      purchasedPower: claimPurchasedPower,
      bonusPower: claimBonusPower,
      multiplier: claimMultiplier,
      swapRate: claimSwapRate,
      sessionHours,
      tierList,
    });
    const hashesEarned = claimMetrics.hashesPerSession;

    const nextBasePower = Math.max(currentBasePower, miningPowerFromNova(prevNova + novaPerClaim));
    const nextMetrics = MINING.calculateMiningMetrics({
      basePower: nextBasePower,
      purchasedPower: currentPurchasedPower,
      bonusPower: currentBonusPower,
      multiplier: currentMultiplier,
      swapRate: currentSwapRate,
      sessionHours: MINING.sanitizeSessionHours(cfg.mining_session_hours ?? 24),
      tierList,
    });
    // Store authoritative 24-hour (daily) hashes in users.daily_rate
    const dailyRate = nextMetrics.hashesPerDay;

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_claim_mining_session", {
      p_session_id: activeSession.id,
      p_user_id: userId,
      p_hashes_earned: hashesEarned,
      p_nova_earned: novaPerClaim,
      p_base_power: nextBasePower,
      p_daily_rate: dailyRate,
    });

    if (rpcErr || !rpcRes || !rpcRes[0]) {
      return res.status(409).json({ error: rpcErr?.message ?? "Session already claimed" });
    }

    const claimed = rpcRes[0];
    const nextTier = tierFromNova(Number(claimed.new_nova ?? prevNova + novaPerClaim));

    // Record historical nova_earned & final power snapshot best-effort
    await supabaseAdmin
      .from("mining_sessions")
      .update({
        nova_earned: novaPerClaim,
        power_snapshot: claimMetrics.power.totalPower,
        session_hours: sessionHours,
      })
      .eq("id", activeSession.id);

    const claimTpl = MESSAGE_TEMPLATES.miningClaimed(hashesEarned, novaPerClaim);

    await Promise.all([
      recordLedger({
        userId,
        asset: "HASHES",
        amount: hashesEarned,
        balanceAfter: Number(claimed.new_hashes),
        txType: "mining_claim",
        referenceType: "mining_session",
        referenceId: activeSession.id,
        idempotencyKey: `mining_hash:${activeSession.id}`,
        description: `Mining claim (${claimMetrics.power.totalPower.toLocaleString()} power · ${sessionHours}h)`,
      }),
      novaPerClaim > 0
        ? recordLedger({
            userId,
            asset: "NOVA",
            amount: novaPerClaim,
            balanceAfter: Number(claimed.new_nova),
            txType: "mining_claim",
            referenceType: "mining_session",
            referenceId: activeSession.id,
            idempotencyKey: `mining_nova:${activeSession.id}`,
            description: "Mining session NXP reward",
          })
        : Promise.resolve(),
      recordActivity(userId, "mine", {
        label: user.username ?? user.first_name ?? "Miner",
        hashes: hashesEarned,
        nova: novaPerClaim,
      }),
      notifyUser({
        userId,
        category: "mining",
        title: claimTpl.title,
        body: claimTpl.body,
        dedupeKey: `mining_claimed:${activeSession.id}`,
        sendTelegram: false,
      }),
      nextTier.power > prevTier.power
        ? notifyUser({
            userId,
            category: "rank",
            ...MESSAGE_TEMPLATES.rankAchieved(nextTier.label, nextTier.power),
            dedupeKey: `rank_tier:${userId}:${nextTier.power}`,
            sendTelegram: true,
          })
        : Promise.resolve(),
    ]);

    const body = {
      sessionId: activeSession.id,
      sessionHours,
      hashesEarned,
      novaEarned: novaPerClaim,
      hashes: Number(claimed.new_hashes),
      tonBalance: Number(claimed.new_ton),
      nova: Number(claimed.new_nova),
      miningPower: Number(claimed.new_mining_power),
      baseMiningPower: Number(claimed.new_base_power),
      purchasedMiningPower: Number(claimed.new_purchased_power),
      bonusMiningPower: Number(claimed.new_bonus_power),
      dailyRate,
      hashesPerSession: nextMetrics.hashesPerSession,
      rankUp: nextTier.power > prevTier.power ? { label: nextTier.label, power: nextTier.power } : null,
      serverTime: Date.now(),
    };
    await storeIdempotency(idemKey, userId, "mining_claim", 200, body);
    res.json(body);
  } catch (err) {
    next(err);
  }
});

miningRouter.get("/history", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const limitRaw = Number(req.query.limit ?? 30);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 100) : 30;
    const resFull = await supabaseAdmin
      .from("mining_sessions")
      .select("id, started_at, claim_ready_at, claimed_at, hashes_earned, nova_earned, session_hours, power_snapshot, estimated_hashes")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(limit);

    if (resFull.error && /column .* does not exist/i.test(String(resFull.error.message ?? ""))) {
      const fb = await supabaseAdmin
        .from("mining_sessions")
        .select("id, started_at, claim_ready_at, claimed_at, hashes_earned")
        .eq("user_id", userId)
        .order("started_at", { ascending: false })
        .limit(limit);
      if (fb.error) throw fb.error;
      return res.json({ sessions: fb.data ?? [] });
    }
    if (resFull.error) throw resFull.error;
    res.json({ sessions: resFull.data ?? [] });
  } catch (err) {
    next(err);
  }
});
