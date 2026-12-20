// Provider-ready rewarded ad integration.
// Never grants rewards from an unverified client success message alone.
import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "../services/configService.js";

export const adsRouter = Router();

adsRouter.get("/status", requireAuth, async (req, res) => {
  const userId = (req as any).auth!.sub;
  const cfg = await getPlatformConfig();
  const startOfDay = new Date();
  startOfDay.setUTCHours(0, 0, 0, 0);

  const { count } = await supabaseAdmin
    .from("ad_events")
    .select("id", { count: "exact", head: true })
    .eq("user_id", userId)
    .eq("status", "rewarded")
    .gte("created_at", startOfDay.toISOString());

  const provider = String(cfg.ad_provider ?? "unconfigured");
  const configured = provider !== "unconfigured" && Boolean(cfg.ads_enabled);

  res.json({
    enabled: Boolean(cfg.ads_enabled),
    configured,
    provider,
    rewardNova: Number(cfg.ad_reward_nova ?? 25),
    dailyCap: Number(cfg.ad_daily_cap ?? 5),
    watchedToday: count ?? 0,
    triggers: cfg.ad_triggers ?? {},
  });
});

const StartBody = z.object({
  placement: z.enum(["start_mining", "collect_mining", "spin_slot", "dice_roll", "reward_video"]),
});

adsRouter.post("/session", requireAuth, async (req, res, next) => {
  try {
    const { placement } = StartBody.parse(req.body);
    const userId = (req as any).auth!.sub;
    const cfg = await getPlatformConfig();
    const provider = String(cfg.ad_provider ?? "unconfigured");

    if (!cfg.ads_enabled || provider === "unconfigured") {
      return res.status(503).json({
        error: "Rewarded ad provider is not configured yet.",
        configured: false,
      });
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    await supabaseAdmin.from("ad_events").insert({
      user_id: userId,
      provider,
      placement,
      nonce,
      status: "started",
      reward_nova: Number(cfg.ad_reward_nova ?? 25),
    });

    res.json({ nonce, provider, placement });
  } catch (err) {
    next(err);
  }
});

// Server-to-server callback endpoint for real ad networks (Adsgram / Monetag / custom).
// Requires AD_POSTBACK_SECRET matching header or query parameter.
adsRouter.post("/postback", async (req, res) => {
  const expected = process.env.AD_POSTBACK_SECRET;
  const provided = String(req.headers["x-ad-postback-secret"] ?? req.query.secret ?? "");
  if (!expected || provided !== expected) {
    return res.status(401).json({ error: "Postback authentication required" });
  }
  const nonce = String(req.body?.nonce ?? req.query.nonce ?? "");
  if (!nonce) return res.status(400).json({ error: "Missing nonce" });

  const { data: evt } = await supabaseAdmin
    .from("ad_events")
    .select("*")
    .eq("nonce", nonce)
    .maybeSingle();
  if (!evt || evt.status === "rewarded") {
    return res.status(409).json({ error: "Invalid or already rewarded event" });
  }

  await supabaseAdmin
    .from("ad_events")
    .update({ status: "rewarded", completed_at: new Date().toISOString() })
    .eq("id", evt.id);

  await supabaseAdmin.rpc("increment_user_nova", {
    p_user_id: evt.user_id,
    p_amount: Number(evt.reward_nova ?? 0),
  });

  res.json({ ok: true });
});
