import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { SLOTS, DICE } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { recordActivity, recordLedger } from "../services/ledger.js";

export const gamesRouter = Router();

// Per-user in-process spin mutex (prevents burst double-spins on single instance while DB enforces daily limits)
const activeSpinLocks = new Set<string>();

gamesRouter.post("/slots/spin", requireAuth, async (req, res, next) => {
  const userId = (req as any).auth!.sub;
  if (activeSpinLocks.has(userId)) {
    return res.status(429).json({ error: "Spin already in progress. Please wait." });
  }
  activeSpinLocks.add(userId);
  try {
    const cfg = await getPlatformConfig();

    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }
    if (cfg.games_slots_enabled === false) {
      return res.status(403).json({ error: "Slots are currently disabled." });
    }

    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);
    const maxDaily = Math.max(1, Number(cfg.games_max_daily_slot_spins ?? 20));

    const [{ data: lastSpin }, { count: todaySpins }] = await Promise.all([
      supabaseAdmin
        .from("slot_spins")
        .select("next_available_at")
        .eq("user_id", userId)
        .order("spun_at", { ascending: false })
        .limit(1)
        .maybeSingle(),
      supabaseAdmin
        .from("slot_spins")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .gte("spun_at", startOfUtcDay.toISOString()),
    ]);

    if ((todaySpins ?? 0) >= maxDaily) {
      return res.status(429).json({ error: `Daily spin limit reached (${maxDaily}/day).` });
    }

    if (lastSpin?.next_available_at && new Date(lastSpin.next_available_at).getTime() > Date.now()) {
      return res.status(429).json({
        error: "Slots cooling down",
        nextAvailableAt: lastSpin.next_available_at,
      });
    }

    const outcome = SLOTS.rollOutcome();
    const cooldownSec =
      Math.floor(Math.random() * (SLOTS.COOLDOWN_MAX_SEC - SLOTS.COOLDOWN_MIN_SEC + 1)) +
      SLOTS.COOLDOWN_MIN_SEC;
    const now = new Date();
    const nextAvailableAt = new Date(now.getTime() + cooldownSec * 1000);

    const { data: spinRow, error: spinErr } = await supabaseAdmin
      .from("slot_spins")
      .insert({
        user_id: userId,
        reels: outcome.reels,
        reward: outcome.reward,
        spun_at: now.toISOString(),
        next_available_at: nextAvailableAt.toISOString(),
      })
      .select("id")
      .single();

    // STRICT: Never credit rewards if the spin record failed to persist
    if (spinErr || !spinRow?.id) {
      if (spinErr?.code === "23505") {
        return res.status(429).json({ error: "Duplicate spin request rejected." });
      }
      throw spinErr ?? new Error("Failed to record slot spin");
    }

    let nextNova: number | null = null;
    if (outcome.reward > 0) {
      const { data: novaData, error: rpcError } = await supabaseAdmin.rpc("increment_user_nova", {
        p_user_id: userId,
        p_amount: outcome.reward,
      });
      if (rpcError) throw rpcError;
      nextNova = Number(novaData);

      await recordLedger({
        userId,
        asset: "NOVA",
        amount: outcome.reward,
        balanceAfter: nextNova,
        txType: "slot_win",
        referenceType: "slot_spin",
        referenceId: spinRow.id,
        idempotencyKey: `slot:${spinRow.id}`,
        description: `Slot win (${outcome.reels.join(" ")})`,
      });
      await recordActivity(userId, "spin", { reward: outcome.reward });
    }

    if (nextNova == null) {
      const { data: updated } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
      nextNova = updated ? Number(updated.nova ?? 0) : null;
    }

    res.json({
      reels: outcome.reels,
      reward: outcome.reward,
      nextAvailableAt: nextAvailableAt.toISOString(),
      nova: nextNova,
    });
  } catch (err) {
    next(err);
  } finally {
    activeSpinLocks.delete(userId);
  }
});

gamesRouter.post("/dice/roll", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const cfg = await getPlatformConfig();

    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }
    if (cfg.games_dice_enabled === false) {
      return res.status(403).json({ error: "Daily dice is currently disabled." });
    }

    const startOfUtcDay = new Date();
    startOfUtcDay.setUTCHours(0, 0, 0, 0);

    const { data: today } = await supabaseAdmin
      .from("dice_rolls")
      .select("id")
      .eq("user_id", userId)
      .gte("rolled_at", startOfUtcDay.toISOString())
      .maybeSingle();
    if (today) return res.status(429).json({ error: "Already rolled today" });

    const value = 1 + Math.floor(Math.random() * 6);
    const reward = DICE.rewardFor(value);
    const nowIso = new Date().toISOString();
    const utcDay = nowIso.slice(0, 10);

    const { data: diceRow, error: diceErr } = await supabaseAdmin
      .from("dice_rolls")
      .insert({
        user_id: userId,
        value,
        reward,
        rolled_at: nowIso,
      })
      .select("id")
      .single();

    // CRITICAL FIX: Abort immediately if DB insert failed (e.g., concurrent 23505 unique conflict)
    // so a duplicate roll NEVER credits NOVA twice!
    if (diceErr || !diceRow?.id) {
      if (diceErr?.code === "23505") {
        return res.status(429).json({ error: "Already rolled today" });
      }
      throw diceErr ?? new Error("Failed to record dice roll");
    }

    let nextNova: number | null = null;
    if (reward > 0) {
      const { data: novaData, error: rpcError } = await supabaseAdmin.rpc("increment_user_nova", {
        p_user_id: userId,
        p_amount: reward,
      });
      if (rpcError) throw rpcError;
      nextNova = Number(novaData);

      await recordLedger({
        userId,
        asset: "NOVA",
        amount: reward,
        balanceAfter: nextNova,
        txType: "dice_roll",
        referenceType: "dice_roll",
        referenceId: diceRow.id,
        idempotencyKey: `dice:${userId}:${utcDay}`,
        description: `Daily dice roll (${value})`,
      });
      await recordActivity(userId, "dice", { value, reward });
    }

    if (nextNova == null) {
      const { data: updated } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
      nextNova = updated ? Number(updated.nova ?? 0) : null;
    }

    res.json({ value, reward, nova: nextNova });
  } catch (err) {
    next(err);
  }
});
