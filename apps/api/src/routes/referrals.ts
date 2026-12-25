import { Router } from "express";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { REFERRAL_MILESTONES, WITHDRAW } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "../services/notifications.js";

export const referralsRouter = Router();

referralsRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const cfg = await getPlatformConfig();

    const { data: rows, error } = await supabaseAdmin
      .from("referrals")
      .select("id, status, active_days_this_month, nova_earned, ton_earned, flagged_abuse, created_at, referred:referred_id ( id, username, first_name, photo_url )")
      .eq("referrer_id", userId)
      .order("created_at", { ascending: false });
    if (error) throw error;

    const list = rows ?? [];
    const totalTonEarned = list.reduce((s: number, r: any) => s + Number(r.ton_earned ?? 0), 0);
    const totalNovaEarned = list.reduce((s: number, r: any) => s + Number(r.nova_earned ?? 0), 0);

    res.json({
      total: list.length,
      qualified: list.filter((r: any) => r.status === "active" && !r.flagged_abuse).length,
      pending: list.filter((r: any) => r.status === "pending" || r.flagged_abuse).length,
      totalTonEarned: +totalTonEarned.toFixed(6),
      totalNovaEarned,
      requiredForWithdraw: Number(cfg.withdraw_required_refs ?? WITHDRAW.REQUIRED_ACTIVE_REFERRALS),
      activeDaysRequired: Number(cfg.referral_active_days_required ?? WITHDRAW.ACTIVE_MIN_DAYS_MINED_THIS_MONTH),
      referralTonBonus: Number(cfg.referral_ton ?? 0.005),
      referralNovaBonus: Number(cfg.referral_nova ?? 0),
      milestones: REFERRAL_MILESTONES,
      list: list.map(({ flagged_abuse, ...rest }: any) => ({
        ...rest,
        status: flagged_abuse ? "pending" : rest.status,
      })),
    });
  } catch (err) {
    next(err);
  }
});

referralsRouter.post("/milestones/:count/claim", requireAuth, async (req, res, next) => {
  try {
    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

    const userId = (req as any).auth!.sub;
    const count = Number(req.params.count);
    const milestone = REFERRAL_MILESTONES.find((m) => m.count === count);
    if (!milestone) return res.status(400).json({ error: "Invalid milestone" });

    const { data: refs, error: refsErr } = await supabaseAdmin
      .from("referrals")
      .select("id, flagged_abuse")
      .eq("referrer_id", userId)
      .eq("status", "active");
    if (refsErr) throw refsErr;
    const validCount = (refs ?? []).filter((r: any) => !r.flagged_abuse).length;
    if (validCount < count) {
      return res.status(400).json({ error: `Need ${count} valid active referrals to claim this milestone.` });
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

    const { data: novaData, error: rpcErr } = await supabaseAdmin.rpc("increment_user_nova", {
      p_user_id: userId,
      p_amount: milestone.reward,
    });
    if (rpcErr) throw rpcErr;
    const newNova = Number(novaData);

    await recordLedger({
      userId,
      asset: "NOVA",
      amount: milestone.reward,
      balanceAfter: newNova,
      txType: "referral_milestone",
      idempotencyKey: `milestone:${userId}:${count}`,
      description: `Referral milestone (${count} active friends)`,
    });

    const tmpl = MESSAGE_TEMPLATES.referralMilestone(count, milestone.reward);
    notifyUser({
      userId,
      category: "referral",
      title: tmpl.title,
      body: tmpl.body,
      metadata: { milestone: count, reward: milestone.reward },
      dedupeKey: `ref_milestone:${userId}:${count}`,
    }).catch(() => {});

    res.json({ ok: true, nova_awarded: milestone.reward, new_nova: newNova });
  } catch (err) {
    next(err);
  }
});

referralsRouter.get("/milestones", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data, error } = await supabaseAdmin
      .from("milestone_claims")
      .select("milestone")
      .eq("user_id", userId);
    if (error) throw error;
    res.json({ claimed: (data ?? []).map((r: any) => Number(r.milestone)) });
  } catch (err) {
    next(err);
  }
});
