import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { STREAK_SCHEDULE } from "@novamine/shared";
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

    res.json({ days, month: monthKey, today, claimedCount: claimedSet.size });
  } catch (err) {
    next(err);
  }
});

streakRouter.post("/:day/claim", requireAuth, async (req: any, res: any, next: any) => {
  try {
    const userId = req.auth!.sub;
    const day = Number(req.params.day);
    const monthKey = currentMonthKey();
    const today = todayDay();

    if (day !== today) {
      return res.status(400).json({ error: "You can only claim today's reward" });
    }

    const schedule = STREAK_SCHEDULE.find((s) => s.day === day);
    if (!schedule) return res.status(400).json({ error: "Invalid day" });

    const { error: insErr } = await supabaseAdmin.from("streak_claims").insert({
      user_id: userId,
      month: monthKey,
      day,
      nova_award: schedule.nova,
      ton_award: schedule.ton,
    });
    if (insErr) {
      if (insErr.code === "23505") {
        return res.status(409).json({ error: "Already claimed today" });
      }
      throw insErr;
    }

    const { data: user, error: userErr } = await supabaseAdmin
      .from("users")
      .select("nova, ton_balance")
      .eq("id", userId)
      .single();
    if (userErr) throw userErr;

    const newNova = Number(user?.nova ?? 0) + schedule.nova;
    const newTon = +(Number(user?.ton_balance ?? 0) + schedule.ton).toFixed(9);
    const updates: any = {};
    if (schedule.nova > 0) updates.nova = newNova;
    if (schedule.ton > 0) updates.ton_balance = newTon;

    if (Object.keys(updates).length > 0) {
      const { error: updErr } = await supabaseAdmin.from("users").update(updates).eq("id", userId);
      if (updErr) throw updErr;
    }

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
