import { Router } from "express";
import { supabaseAdmin } from "../lib/supabase.js";

export const leaderboardRouter = Router();

leaderboardRouter.get("/", async (_req, res, next) => {
  try {
    // Prefer the safe public view (excludes private PII and wallet balances).
    const viewRes = await supabaseAdmin
      .from("leaderboard_public")
      .select("id, display_name, photo_url, mining_power, daily_rate")
      .order("mining_power", { ascending: false })
      .limit(50);

    let rows: any[] = [];
    if (!viewRes.error && Array.isArray(viewRes.data)) {
      rows = viewRes.data.map((u: any, i: number) => ({
        id: u.id,
        rank: i + 1,
        username: u.display_name ?? "Miner",
        photoUrl: u.photo_url ?? null,
        miningPower: Number(u.mining_power ?? 1000),
        dailyRate: Number(u.daily_rate ?? 0.005),
      }));
    } else {
      const { data, error } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, photo_url, mining_power, daily_rate, status")
        .eq("status", "active")
        .order("mining_power", { ascending: false })
        .limit(50);
      if (error) throw error;
      rows = (data ?? []).map((u: any, i: number) => ({
        id: u.id,
        rank: i + 1,
        username: u.username ?? u.first_name ?? "Miner",
        photoUrl: u.photo_url ?? null,
        miningPower: Number(u.mining_power ?? 1000),
        dailyRate: Number(u.daily_rate ?? 0.005),
      }));
    }

    res.json({ top: rows });
  } catch (err) {
    next(err);
  }
});

leaderboardRouter.get("/activity", async (_req, res) => {
  try {
    const { data } = await supabaseAdmin
      .from("activity_feed")
      .select("id, type, payload, created_at")
      .order("created_at", { ascending: false })
      .limit(20);
    res.json({ items: data ?? [] });
  } catch {
    res.json({ items: [] });
  }
});
