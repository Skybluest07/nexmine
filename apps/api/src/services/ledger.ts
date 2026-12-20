import { supabaseAdmin } from "../lib/supabase.js";

export type LedgerAsset = "NOVA" | "HASHES" | "TON";

export interface LedgerEntry {
  userId: string;
  asset: LedgerAsset;
  amount: number; // positive credit, negative debit
  balanceAfter?: number | null;
  txType:
    | "welcome_bonus"
    | "mining_claim"
    | "referral_bonus"
    | "referral_milestone"
    | "streak_reward"
    | "slot_win"
    | "dice_roll"
    | "task_reward"
    | "swap_debit"
    | "swap_credit"
    | "shop_purchase"
    | "deposit_ton"
    | "withdraw_debit"
    | "withdraw_refund"
    | "ad_reward"
    | "admin_adjustment";
  referenceType?: string;
  referenceId?: string;
  idempotencyKey?: string;
  description?: string;
  actorAdminId?: string;
  metadata?: Record<string, any>;
}

export async function recordLedger(entry: LedgerEntry) {
  try {
    const { data, error } = await supabaseAdmin
      .from("ledger_transactions")
      .insert({
        user_id: entry.userId,
        asset: entry.asset,
        amount: entry.amount,
        balance_after: entry.balanceAfter ?? null,
        tx_type: entry.txType,
        reference_type: entry.referenceType ?? null,
        reference_id: entry.referenceId ?? null,
        idempotency_key: entry.idempotencyKey ?? null,
        description: entry.description ?? null,
        actor_admin_id: entry.actorAdminId ?? null,
        metadata: entry.metadata ?? {},
      })
      .select("id")
      .maybeSingle();
    if (error && error.code !== "23505") {
      console.error("[ledger] failed to insert:", error.message);
    }
    return data ?? null;
  } catch (err: any) {
    console.error("[ledger] exception:", err?.message ?? err);
    return null;
  }
}

export async function recordActivity(userId: string, type: string, payload: Record<string, any>) {
  try {
    await supabaseAdmin.from("activity_feed").insert({
      user_id: userId,
      type,
      payload,
    });
  } catch {
    // Non-critical feed write
  }
}

export async function recordAdminAudit(params: {
  adminId?: string | null;
  adminEmail?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  beforeState?: any;
  afterState?: any;
  note?: string;
  ipAddress?: string;
}) {
  try {
    await supabaseAdmin.from("admin_audit_logs").insert({
      admin_id: params.adminId ?? null,
      admin_email: params.adminEmail ?? null,
      action: params.action,
      target_type: params.targetType ?? null,
      target_id: params.targetId ?? null,
      before_state: params.beforeState ?? null,
      after_state: params.afterState ?? null,
      note: params.note ?? null,
      ip_address: params.ipAddress ?? null,
    });
  } catch (err: any) {
    console.error("[audit] failed to record:", err?.message ?? err);
  }
}

export async function checkIdempotency(key: string | undefined, userId: string, scope: string) {
  if (!key || key.length < 6 || key.length > 128) return null;
  try {
    const { data } = await supabaseAdmin
      .from("idempotency_keys")
      .select("status_code, response_body, user_id, scope")
      .eq("key", key)
      .maybeSingle();
    if (data && data.user_id === userId && data.scope === scope) {
      return { statusCode: data.status_code, body: data.response_body };
    }
  } catch {
    // ignore cache miss
  }
  return null;
}

export async function storeIdempotency(
  key: string | undefined,
  userId: string,
  scope: string,
  statusCode: number,
  responseBody: any
) {
  if (!key || key.length < 6 || key.length > 128) return;
  try {
    await supabaseAdmin.from("idempotency_keys").upsert({
      key,
      user_id: userId,
      scope,
      status_code: statusCode,
      response_body: responseBody,
    });
  } catch {
    // ignore idempotency write conflict
  }
}
