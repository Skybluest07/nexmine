import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { TASKS } from "@novamine/shared";
import { config } from "../config.js";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";

export const tasksRouter = Router();

function isSafeHttpUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const u = new URL(raw);
    return u.protocol === "https:" || u.protocol === "http:";
  } catch {
    return false;
  }
}

async function verifyTelegramMembership(chatId: string, telegramUserId: number): Promise<{ ok: boolean; reason?: string }> {
  if (!config.bot.token) {
    return { ok: false, reason: "Telegram verification is currently unavailable." };
  }
  try {
    const url = `https://api.telegram.org/bot${config.bot.token}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${encodeURIComponent(String(telegramUserId))}`;
    const resp = await fetch(url);
    const data: any = await resp.json().catch(() => ({}));
    if (!resp.ok || !data?.ok) {
      return { ok: false, reason: "Please join the channel first, then tap Verify again." };
    }
    const status = String(data?.result?.status ?? "");
    if (["creator", "administrator", "member", "restricted"].includes(status)) {
      return { ok: true };
    }
    return { ok: false, reason: "You have not joined this channel yet." };
  } catch {
    return { ok: false, reason: "Unable to verify channel membership right now. Please try again." };
  }
}

tasksRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data: dbTasks } = await supabaseAdmin
      .from("tasks")
      .select("id, label, description, reward, action, url, category, active, sort_order, verify_chat_id")
      .eq("active", true)
      .order("sort_order", { ascending: true });

    const rawTasks =
      dbTasks && dbTasks.length > 0
        ? dbTasks.map((t: any) => ({
            id: t.id,
            label: t.label ?? "Task",
            description: t.description ?? "",
            reward: Number(t.reward ?? 0),
            action: t.action ?? "Claim",
            url: isSafeHttpUrl(t.url) ? t.url : null,
            category: t.category ?? "community",
            requiresVerification: Boolean(t.verify_chat_id),
          }))
        : TASKS.LIST.map((t) => ({
            ...t,
            url: isSafeHttpUrl(t.url) ? t.url : null,
            requiresVerification: false,
          }));

    const { data: completions } = await supabaseAdmin
      .from("tasks_completed")
      .select("task_id")
      .eq("user_id", userId);

    const completedSet = new Set((completions ?? []).map((c: any) => c.task_id));

    res.json({
      tasks: rawTasks.map((t: any) => ({ ...t, done: completedSet.has(t.id) })),
    });
  } catch (err) {
    next(err);
  }
});

const Params = z.object({ id: z.string().min(1).max(64) });

tasksRouter.post("/:id/claim", requireAuth, async (req, res, next) => {
  try {
    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

    const { id } = Params.parse(req.params);
    const userId = (req as any).auth!.sub;

    let task: { id: string; label: string; reward: number; verifyChatId?: string | null; category?: string } | null = null;
    const { data: dbTask } = await supabaseAdmin
      .from("tasks")
      .select("id, label, reward, active, verify_chat_id, category")
      .eq("id", id)
      .maybeSingle();

    if (dbTask) {
      if (dbTask.active === false) return res.status(403).json({ error: "Task is no longer active." });
      task = {
        id: dbTask.id,
        label: dbTask.label ?? "Task",
        reward: Number(dbTask.reward ?? 0),
        verifyChatId: dbTask.verify_chat_id ?? null,
        category: dbTask.category ?? "community",
      };
    } else {
      const found = TASKS.LIST.find((t) => String(t.id) === id);
      if (found) task = { id: found.id, label: found.label, reward: found.reward, category: found.category };
    }

    if (!task) return res.status(404).json({ error: "Unknown task" });

    // If task requires Telegram channel membership verification, verify via Bot API before awarding
    if (task.verifyChatId) {
      const { data: userRow } = await supabaseAdmin
        .from("users")
        .select("telegram_id")
        .eq("id", userId)
        .single();
      if (!userRow?.telegram_id) {
        return res.status(400).json({ error: "Telegram account link required to verify this task." });
      }
      const check = await verifyTelegramMembership(task.verifyChatId, Number(userRow.telegram_id));
      if (!check.ok) {
        return res.status(400).json({ error: check.reason || "Task requirement not verified yet." });
      }
    }

    const { error: insErr } = await supabaseAdmin
      .from("tasks_completed")
      .insert({ user_id: userId, task_id: task.id });
    if (insErr) {
      if (insErr.code === "23505") {
        return res.status(409).json({ error: "Task already claimed" });
      }
      throw insErr;
    }

    let nextNova: number | null = null;
    if (task.reward > 0) {
      const { data: novaData, error: rpcError } = await supabaseAdmin.rpc("increment_user_nova", {
        p_user_id: userId,
        p_amount: task.reward,
      });
      if (rpcError) throw rpcError;
      nextNova = Number(novaData);

      await recordLedger({
        userId,
        asset: "NOVA",
        amount: task.reward,
        balanceAfter: nextNova,
        txType: "task_reward",
        referenceType: "task",
        referenceId: task.id,
        idempotencyKey: `task:${userId}:${task.id}`,
        description: `Completed task: ${task.label}`,
      });
    }

    if (nextNova == null) {
      const { data: updated } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
      nextNova = updated ? Number(updated.nova ?? 0) : null;
    }

    res.json({ taskId: task.id, reward: task.reward, nova: nextNova });
  } catch (err) {
    next(err);
  }
});
