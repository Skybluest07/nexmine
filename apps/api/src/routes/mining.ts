import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { MINING, miningPowerFromNova } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { checkIdempotency, recordActivity, recordLedger, storeIdempotency } from "../services/ledger.js";

export const miningRouter = Router();

miningRouter.post("/start", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const cfg = await getPlatformConfig();

    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform is under maintenance." });
    }
    if (cfg.mining_enabled === false) {
      return res.status(403).json({ error: "Mining is currently paused by the administrator." });
    }

    const { data: active } = await supabaseAdmin
      .from("mining_sessions")
      .select("id, started_at, claim_ready_at")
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

    const sessionHours = Math.max(1, Number(cfg.mining_session_hours ?? 24));
    const startedAt = new Date();
    const claimReadyAt = new Date(startedAt.getTime() + sessionHours * 60 * 60 * 1000);

    const { data: inserted, error } = await supabaseAdmin
      .from("mining_sessions")
      .insert({
        user_id: userId,
        started_at: startedAt.toISOString(),
        claim_ready_at: claimReadyAt.toISOString(),
      })
      .select("id, started_at, claim_ready_at")
      .single();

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

    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform is under maintenance." });
    }

    const { data: session, error: selErr } = await supabaseAdmin
      .from("mining_sessions")
      .select("id, claim_ready_at, claimed_at")
      .eq("user_id", userId)
      .is("claimed_at", null)
      .order("started_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (selErr) throw selErr;

    if (!session) return res.status(404).json({ error: "No active mining session" });
    if (new Date(session.claim_ready_at).getTime() > Date.now()) {
      return res.status(425).json({ error: "Not claimable yet", claimReadyAt: session.claim_ready_at });
    }

    const { data: user } = await supabaseAdmin
      .from("users")
      .select("mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, hashes, ton_balance, nova, username, first_name")
      .eq("id", userId)
      .single();
    if (!user) return res.status(404).json({ error: "User not found" });

    const multiplier = Number(cfg.mining_base_rate_multiplier ?? 1);
    const swapRate = Number(cfg.swap_hash_to_ton_rate ?? 11.5054);
    const novaPerClaim = Math.max(0, Number(cfg.mining_nova_per_claim ?? MINING.NOVA_PER_CLAIM));

    const basePower = Number(user.base_mining_power ?? miningPowerFromNova(user.nova));
    const purchasedPower = Number(user.purchased_mining_power ?? 0);
    const bonusPower = Number(user.bonus_mining_power ?? 0);

    const hashesEarned = MINING.hashesPerSession(
      { basePower, purchasedPower, bonusPower },
      multiplier,
      swapRate
    );
    const nextBasePower = Math.max(basePower, miningPowerFromNova(Number(user.nova ?? 0) + novaPerClaim));
    const dailyRate = MINING.hashesPerSession(
      { basePower: nextBasePower, purchasedPower, bonusPower },
      multiplier,
      swapRate
    );

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_claim_mining_session", {
      p_session_id: session.id,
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

    await Promise.all([
      recordLedger({
        userId,
        asset: "HASHES",
        amount: hashesEarned,
        balanceAfter: Number(claimed.new_hashes),
        txType: "mining_claim",
        referenceType: "mining_session",
        referenceId: session.id,
        idempotencyKey: `mining_hash:${session.id}`,
        description: `Mining claim (${Number(claimed.new_mining_power)} total power)`,
      }),
      novaPerClaim > 0
        ? recordLedger({
            userId,
            asset: "NOVA",
            amount: novaPerClaim,
            balanceAfter: Number(claimed.new_nova),
            txType: "mining_claim",
            referenceType: "mining_session",
            referenceId: session.id,
            idempotencyKey: `mining_nova:${session.id}`,
            description: "Mining session NXP reward",
          })
        : Promise.resolve(),
      recordActivity(userId, "mine", {
        label: user.username ?? user.first_name ?? "Miner",
        hashes: hashesEarned,
        nova: novaPerClaim,
      }),
    ]);

    const body = {
      sessionId: session.id,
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
    const { data, error } = await supabaseAdmin
      .from("mining_sessions")
      .select("id, started_at, claim_ready_at, claimed_at, hashes_earned")
      .eq("user_id", userId)
      .order("started_at", { ascending: false })
      .limit(30);
    if (error) throw error;
    res.json({ sessions: data ?? [] });
  } catch (err) {
    next(err);
  }
});
