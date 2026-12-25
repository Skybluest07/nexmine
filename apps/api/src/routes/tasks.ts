import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { TASKS } from "@novamine/shared";
import { config } from "../config.js";
import { getPlatformConfig } from "../services/configService.js";
import { recordLedger } from "../services/ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "../services/notifications.js";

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

async function verifyTelegramMembership(chatId: string, telegramUserId: number): Promise<{ ok: boolean; reason?: string; unavailable?: boolean }> {
  if (!config.bot.token) {
    return {
      ok: false,
      unavailable: true,
      reason: "Verification pending: Telegram membership check is unavailable until the bot is connected.",
    };
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    const url = `https://api.telegram.org/bot${config.bot.token}/getChatMember?chat_id=${encodeURIComponent(chatId)}&user_id=${encodeURIComponent(String(telegramUserId))}`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timer);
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
    return { ok: false, unavailable: true, reason: "Unable to verify channel membership right now. Please try again." };
  }
}

function deriveTaskEligibility(rawTask: any, completedSet: Set<string>) {
  const done = completedSet.has(rawTask.id);
  const requiresVerification = Boolean(rawTask.verify_chat_id || rawTask.requiresVerification);
  if (done) {
    return {
      done: true,
      status: "completed",
      statusReason: null,
      requiresVerification,
    };
  }
  if (rawTask.active === false) {
    return {
      done: false,
      status: "unavailable",
      statusReason: "This task is no longer active.",
      requiresVerification,
    };
  }
  if (requiresVerification && !config.bot.token) {
    return {
      done: false,
      status: "pending_verification",
      statusReason: "Telegram channel verification is currently unavailable on this server.",
      requiresVerification: true,
    };
  }
  return {
    done: false,
    status: "ready",
    statusReason: requiresVerification ? "Join the channel first, then tap Verify to claim." : null,
    requiresVerification,
  };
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
            action: t.action ?? (t.verify_chat_id ? "Verify" : "Claim"),
            url: isSafeHttpUrl(t.url) ? t.url : null,
            category: t.category ?? "community",
            verify_chat_id: t.verify_chat_id ?? null,
            active: t.active !== false,
          }))
        : TASKS.LIST.map((t) => ({
            ...t,
            url: isSafeHttpUrl(t.url) ? t.url : null,
            verify_chat_id: null,
            active: true,
          }));

    const { data: completions } = await supabaseAdmin
      .from("tasks_completed")
      .select("task_id")
      .eq("user_id", userId);

    const completedSet = new Set<string>((completions ?? []).map((c: any) => String(c.task_id)));

    res.json({
      tasks: rawTasks.map((t: any) => {
        const elig = deriveTaskEligibility(t, completedSet);
        const { verify_chat_id, active, ...pub } = t;
        return { ...pub, ...elig };
      }),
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

    // Always verify Telegram channel membership when required before awarding any reward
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
        return res.status(check.unavailable ? 503 : 400).json({
          error: check.reason || "Task requirement not verified yet.",
          status: "pending_verification",
        });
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

      await Promise.all([
        recordLedger({
          userId,
          asset: "NOVA",
          amount: task.reward,
          balanceAfter: nextNova,
          txType: "task_reward",
          referenceType: "task",
          referenceId: task.id,
          idempotencyKey: `task:${userId}:${task.id}`,
          description: `Completed task: ${task.label}`,
        }),
        notifyUser({
          userId,
          category: "task",
          ...MESSAGE_TEMPLATES.taskReward(task.label, task.reward),
          dedupeKey: `task_reward:${userId}:${task.id}`,
          sendTelegram: false,
        }),
      ]);
    }

    if (nextNova == null) {
      const { data: updated } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
      nextNova = updated ? Number(updated.nova ?? 0) : null;
    }

    res.json({ taskId: task.id, reward: task.reward, nova: nextNova, status: "completed" });
  } catch (err) {
    next(err);
  }
});
