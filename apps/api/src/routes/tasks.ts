import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { TASKS } from "@novamine/shared";
import { recordLedger } from "../services/ledger.js";

export const tasksRouter = Router();

tasksRouter.get("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data: dbTasks } = await supabaseAdmin
      .from("tasks")
      .select("id, label, description, reward, action, url, category, active, sort_order")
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
            url: t.url ?? null,
            category: t.category ?? "community",
          }))
        : TASKS.LIST;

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
    const { id } = Params.parse(req.params);
    const userId = (req as any).auth!.sub;

    let task: { id: string; label: string; reward: number } | null = null;
    const { data: dbTask } = await supabaseAdmin
      .from("tasks")
      .select("id, label, reward, active")
      .eq("id", id)
      .maybeSingle();

    if (dbTask) {
      if (dbTask.active === false) return res.status(403).json({ error: "Task is no longer active." });
      task = { id: dbTask.id, label: dbTask.label ?? "Task", reward: Number(dbTask.reward ?? 0) };
    } else {
      const found = TASKS.LIST.find((t) => String(t.id) === id);
      if (found) task = { id: found.id, label: found.label, reward: found.reward };
    }

    if (!task) return res.status(404).json({ error: "Unknown task" });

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
      if (rpcError) {
        const { data: user } = await supabaseAdmin.from("users").select("nova").eq("id", userId).single();
        if (user) {
          nextNova = Number(user.nova ?? 0) + task.reward;
          await supabaseAdmin.from("users").update({ nova: nextNova }).eq("id", userId);
        }
      } else {
        nextNova = Number(novaData);
      }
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
