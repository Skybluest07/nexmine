// Provider-ready rewarded ad integration.
// Never grants rewards from an unverified client success message alone.
import { Router } from "express";
import crypto from "node:crypto";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { config } from "../config.js";
import { timingSafeStringEqual } from "../lib/security.js";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";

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
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }
    const provider = String(cfg.ad_provider ?? "unconfigured");

    if (!cfg.ads_enabled || provider === "unconfigured") {
      return res.status(503).json({
        error: "Rewarded ad provider is not configured yet.",
        configured: false,
      });
    }

    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const dailyCap = Math.max(0, Number(cfg.ad_daily_cap ?? 5));
    const { count } = await supabaseAdmin
      .from("ad_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .eq("status", "rewarded")
      .gte("created_at", startOfDay.toISOString());

    if ((count ?? 0) >= dailyCap) {
      return res.status(429).json({ error: `Daily rewarded ad limit reached (${dailyCap}/day).` });
    }

    const nonce = crypto.randomBytes(16).toString("hex");
    const { error } = await supabaseAdmin.from("ad_events").insert({
      user_id: userId,
      provider,
      placement,
      nonce,
      status: "started",
      reward_nova: Math.max(0, Number(cfg.ad_reward_nova ?? 25)),
    });
    if (error) throw error;

    res.json({ nonce, provider, placement });
  } catch (err) {
    next(err);
  }
});

// Server-to-server callback endpoint for real ad networks.
// Strictly requires AD_POSTBACK_SECRET in the x-ad-postback-secret header (never in URL query strings).
adsRouter.post("/postback", async (req, res, next) => {
  try {
    const expected = config.ads.postbackSecret || process.env.AD_POSTBACK_SECRET || "";
    const provided = String(req.headers["x-ad-postback-secret"] ?? "");
    if (!expected || !provided || !timingSafeStringEqual(provided, expected)) {
      return res.status(401).json({ error: "Postback authentication required" });
    }

    const nonce = String(req.body?.nonce ?? "").trim();
    if (!nonce) return res.status(400).json({ error: "Missing nonce" });

    const { data: evt } = await supabaseAdmin
      .from("ad_events")
      .select("*")
      .eq("nonce", nonce)
      .maybeSingle();
    if (!evt || evt.status === "rewarded") {
      return res.status(409).json({ error: "Invalid or already rewarded event" });
    }

    const cfg = await getPlatformConfig();
    const dailyCap = Math.max(0, Number(cfg.ad_daily_cap ?? 5));
    const startOfDay = new Date();
    startOfDay.setUTCHours(0, 0, 0, 0);
    const { count } = await supabaseAdmin
      .from("ad_events")
      .select("id", { count: "exact", head: true })
      .eq("user_id", evt.user_id)
      .eq("status", "rewarded")
      .gte("created_at", startOfDay.toISOString());

    if ((count ?? 0) >= dailyCap) {
      await supabaseAdmin.from("ad_events").update({ status: "rejected" }).eq("id", evt.id);
      return res.status(429).json({ error: "Daily ad reward cap reached" });
    }

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_reward_ad_event", {
      p_event_id: evt.id,
    });
    if (rpcErr || !rpcRes || !rpcRes[0]) {
      return res.status(409).json({ error: rpcErr?.message ?? "Already rewarded" });
    }

    const rewardNova = Number(rpcRes[0].reward_nova ?? 0);
    const newNova = Number(rpcRes[0].new_nova ?? 0);
    if (rewardNova > 0) {
      await recordLedger({
        userId: evt.user_id,
        asset: "NOVA",
        amount: rewardNova,
        balanceAfter: newNova,
        txType: "ad_reward",
        referenceType: "ad_event",
        referenceId: evt.id,
        idempotencyKey: `ad:${evt.id}`,
        description: `Verified rewarded ad (${evt.provider})`,
      });
    }

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});
