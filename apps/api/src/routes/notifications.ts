import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";

export const notificationsRouter = Router();

notificationsRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const limitRaw = Number(req.query.limit ?? 30);
    const offsetRaw = Number(req.query.offset ?? 0);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), 100) : 30;
    const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
    const unreadOnly = req.query.unread === "true";

    let query = supabaseAdmin
      .from("notifications")
      .select("id, category, title, body, metadata, read_at, created_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (unreadOnly) query = query.is("read_at", null);

    const [{ data, error }, { count: unreadCount }] = await Promise.all([
      query,
      supabaseAdmin
        .from("notifications")
        .select("id", { count: "exact", head: true })
        .eq("user_id", userId)
        .is("read_at", null),
    ]);

    if (error) {
      // Gracefully return empty list if migration 0007 hasn't run yet on remote DB
      return res.json({ notifications: [], unreadCount: 0, pagination: { limit, offset } });
    }

    res.json({
      notifications: data ?? [],
      unreadCount: Number(unreadCount ?? 0),
      pagination: { limit, offset },
    });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.get("/unread-count", requireAuth, async (req, res) => {
  try {
    const userId = (req as any).auth!.sub;
    const { count, error } = await supabaseAdmin
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .eq("user_id", userId)
      .is("read_at", null);
    if (error) return res.json({ unreadCount: 0 });
    res.json({ unreadCount: Number(count ?? 0) });
  } catch {
    res.json({ unreadCount: 0 });
  }
});

const IdParams = z.object({ id: z.string().min(1).max(80) });

notificationsRouter.post("/:id/read", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { id } = IdParams.parse(req.params);
    const nowIso = new Date().toISOString();
    const { data, error } = await supabaseAdmin
      .from("notifications")
      .update({ read_at: nowIso })
      .eq("id", id)
      .eq("user_id", userId)
      .select("id, read_at")
      .maybeSingle();
    if (error) throw error;
    if (!data) return res.status(404).json({ error: "Notification not found" });
    res.json({ ok: true, id: data.id, readAt: data.read_at });
  } catch (err) {
    next(err);
  }
});

notificationsRouter.post("/read-all", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const nowIso = new Date().toISOString();
    const { error } = await supabaseAdmin
      .from("notifications")
      .update({ read_at: nowIso })
      .eq("user_id", userId)
      .is("read_at", null);
    if (error) throw error;
    res.json({ ok: true, readAt: nowIso });
  } catch (err) {
    next(err);
  }
});
