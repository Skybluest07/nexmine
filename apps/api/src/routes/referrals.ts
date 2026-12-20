import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { REFERRAL_MILESTONES, WITHDRAW } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";

export const referralsRouter = Router();

referralsRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const cfg = await getPlatformConfig();

    const { data: rows, error } = await supabaseAdmin
      .from("referrals")
      .select("id, status, active_days_this_month, nova_earned, ton_earned, created_at, referred:referred_id ( id, username, first_name, photo_url )")
      .eq("referrer_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const list = rows ?? [];
    res.json({
      total: list.length,
      qualified: list.filter((r: any) => r.status === "active").length,
      pending: list.filter((r: any) => r.status === "pending").length,
      requiredForWithdraw: Number(cfg.withdraw_required_refs ?? WITHDRAW.REQUIRED_ACTIVE_REFERRALS),
      activeDaysRequired: Number(cfg.referral_active_days_required ?? WITHDRAW.ACTIVE_MIN_DAYS_MINED_THIS_MONTH),
      referralTonBonus: Number(cfg.referral_ton ?? 0.005),
      referralNovaBonus: Number(cfg.referral_nova ?? 0),
      milestones: REFERRAL_MILESTONES,
      list,
    });
  } catch (err) {
    next(err);
  }
});

referralsRouter.post("/milestones/:count/claim", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const count = Number(req.params.count);
    const milestone = REFERRAL_MILESTONES.find((m) => m.count === count);
    if (!milestone) return res.status(400).json({ error: "Invalid milestone" });

    const { data: refs } = await supabaseAdmin
      .from("referrals")
      .select("id")
      .eq("referrer_id", userId)
      .eq("status", "active");
    if ((refs?.length ?? 0) < count) {
      return res.status(400).json({ error: `Need ${count} active referrals to claim this milestone.` });
    }

    const { error: claimErr } = await supabaseAdmin
      .from("milestone_claims")
      .insert({ user_id: userId, milestone: count, nova_award: milestone.reward });
    if (claimErr) {
      if (claimErr.code === "23505") {
        return res.status(409).json({ error: "Milestone already claimed" });
      }
      throw claimErr;
    }

    let newNova: number;
    const { data: novaData, error: rpcErr } = await supabaseAdmin.rpc("increment_user_nova", {
      p_user_id: userId,
      p_amount: milestone.reward,
    });
    if (rpcErr) {
      const { data: user } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
      newNova = Number(user?.nova ?? 0) + milestone.reward;
      await supabaseAdmin.from("users").update({ nova: newNova }).eq("id", userId);
    } else {
      newNova = Number(novaData);
    }

    await recordLedger({
      userId,
      asset: "NOVA",
      amount: milestone.reward,
      balanceAfter: newNova,
      txType: "referral_milestone",
      idempotencyKey: `milestone:${userId}:${count}`,
      description: `Referral milestone (${count} active friends)`,
    });

    res.json({ ok: true, nova_awarded: milestone.reward, new_nova: newNova });
  } catch (err) {
    next(err);
  }
});

referralsRouter.get("/milestones", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data } = await supabaseAdmin
      .from("milestone_claims")
      .select("milestone")
      .eq("user_id", userId);
    res.json({ claimed: (data ?? []).map((r: any) => Number(r.milestone)) });
  } catch (err) {
    next(err);
  }
});
