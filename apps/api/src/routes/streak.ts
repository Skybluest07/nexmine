import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { STREAK_SCHEDULE } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";

export const streakRouter = Router();

function currentMonthKey() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

function todayDay() {
  return new Date().getUTCDate();
}

streakRouter.get("/", requireAuth, async (req: any, res: any, next: any) => {
  try {
    const userId = req.auth!.sub;
    const monthKey = currentMonthKey();
    const today = todayDay();

    const { data: claims, error: claimsErr } = await supabaseAdmin
      .from("streak_claims")
      .select("day")
      .eq("user_id", userId)
      .eq("month", monthKey);
    if (claimsErr) throw claimsErr;

    const claimedSet = new Set((claims ?? []).map((c: any) => Number(c.day)));

    const days = STREAK_SCHEDULE.map((s) => ({
      day: s.day,
      nova: s.nova,
      ton: s.ton,
      claimed: claimedSet.has(s.day),
      isToday: s.day === today,
      isPast: s.day < today,
    }));

    res.json({
      days,
      month: monthKey,
      today,
      claimedCount: claimedSet.size,
      claimedDays: [...claimedSet],
      canClaimToday: !claimedSet.has(today),
      nextClaimableDay: today,
    });
  } catch (err) {
    next(err);
  }
});

streakRouter.post("/:day/claim", requireAuth, async (req: any, res: any, next: any) => {
  try {
    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

    const userId = req.auth!.sub;
    const day = Number(req.params.day);
    const monthKey = currentMonthKey();
    const today = todayDay();

    if (day !== today) {
      return res.status(400).json({ error: "You can only claim today's reward" });
    }

    const schedule = STREAK_SCHEDULE.find((s) => s.day === day);
    if (!schedule) return res.status(400).json({ error: "Invalid day" });

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_claim_streak", {
      p_user_id: userId,
      p_month: monthKey,
      p_day: day,
      p_nova_award: schedule.nova,
      p_ton_award: schedule.ton,
    });

    if (rpcErr || !rpcRes || !rpcRes[0]) {
      if (rpcErr?.code === "23505" || /already claimed/i.test(String(rpcErr?.message ?? ""))) {
        return res.status(409).json({ error: "Already claimed today" });
      }
      throw rpcErr ?? new Error("Failed to claim streak reward");
    }

    const newNova = Number(rpcRes[0].new_nova);
    const newTon = Number(rpcRes[0].new_ton);

    if (schedule.nova > 0) {
      await recordLedger({
        userId,
        asset: "NOVA",
        amount: schedule.nova,
        balanceAfter: newNova,
        txType: "streak_reward",
        idempotencyKey: `streak_nova:${userId}:${monthKey}:${day}`,
        description: `Daily check-in Day ${day}`,
      });
    }
    if (schedule.ton > 0) {
      await recordLedger({
        userId,
        asset: "TON",
        amount: schedule.ton,
        balanceAfter: newTon,
        txType: "streak_reward",
        idempotencyKey: `streak_ton:${userId}:${monthKey}:${day}`,
        description: `Daily check-in Day ${day}`,
      });
    }

    res.json({
      ok: true,
      nova: schedule.nova,
      ton: schedule.ton,
      new_nova: newNova,
      new_ton_balance: newTon,
    });
  } catch (err) {
    next(err);
  }
});
