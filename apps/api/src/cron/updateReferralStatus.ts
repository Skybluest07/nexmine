/**
 * updateReferralStatus.ts
 *
 * Runs once per day (scheduled in index.ts).
 *
 * What it does:
 *  1. For every pending/active referral this month, counts how many days
 *     the referred user has claimed their streak reward (streak_claims table).
 *  2. Updates active_days_this_month on the referrals row.
 *  3. If active_days_this_month >= 10, flips status to "active".
 *  4. If a new month has started, resets active_days_this_month back to 0
 *     and flips "active" rows back to "pending" so users must re-qualify.
 */

import { supabaseAdmin, isPermissionDeniedError } from "../lib/supabase.js";
import { getPlatformConfig } from "../services/configService.js";

function currentMonthKey() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export async function updateReferralStatus(): Promise<{
  ok: boolean;
  month: string;
  total: number;
  updated: number;
  error?: string;
}> {
  const monthKey = currentMonthKey();
  console.log(`[cron] updateReferralStatus running for month=${monthKey}`);

  try {
    const cfg = await getPlatformConfig();
    const requiredActiveDays = Math.max(1, Number(cfg.referral_active_days_required ?? 10));

    // 1. Paginate all referrals in chunks of 500 to avoid PostgREST's 1,000-row default cap
    const referrals: any[] = [];
    const PAGE_SIZE = 500;
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data: page, error: refErr } = await supabaseAdmin
        .from("referrals")
        .select("id, referred_id, status, active_days_this_month, month_key, flagged_abuse")
        .order("id", { ascending: true })
        .range(offset, offset + PAGE_SIZE - 1);
      if (refErr) throw refErr;
      if (!page || page.length === 0) break;
      referrals.push(...page);
      if (page.length < PAGE_SIZE) break;
    }

    if (referrals.length === 0) {
      console.log("[cron] No referrals found, skipping.");
      return { ok: true, month: monthKey, total: 0, updated: 0 };
    }

    // 2. Fetch streak_claims for all referred users this month in safe batches of 200
    const referredIds = [...new Set(referrals.map((r: any) => r.referred_id).filter(Boolean))];
    const claimCount: Record<string, number> = {};
    const ID_BATCH_SIZE = 200;

    for (let i = 0; i < referredIds.length; i += ID_BATCH_SIZE) {
      const batch = referredIds.slice(i, i + ID_BATCH_SIZE);
      for (let offset = 0; ; offset += PAGE_SIZE) {
        const { data: claims, error: claimErr } = await supabaseAdmin
          .from("streak_claims")
          .select("user_id, day")
          .in("user_id", batch)
          .eq("month", monthKey)
          .range(offset, offset + PAGE_SIZE - 1);

        if (claimErr) throw claimErr;
        if (!claims || claims.length === 0) break;

        for (const c of claims) {
          claimCount[c.user_id] = (claimCount[c.user_id] ?? 0) + 1;
        }
        if (claims.length < PAGE_SIZE) break;
      }
    }

    // 3. Update each referral row only when status, count, or month changed.
    // Abuse-flagged referrals are NEVER promoted to "active".
    let updated = 0;
    for (const ref of referrals) {
      const activeDays = claimCount[ref.referred_id] ?? 0;
      const newStatus = !ref.flagged_abuse && activeDays >= requiredActiveDays ? "active" : "pending";

      const changed =
        ref.active_days_this_month !== activeDays ||
        ref.status !== newStatus ||
        ref.month_key !== monthKey;

      if (changed) {
        const { error: updateErr } = await supabaseAdmin
          .from("referrals")
          .update({
            active_days_this_month: activeDays,
            status: newStatus,
            month_key: monthKey,
          })
          .eq("id", ref.id);

        if (updateErr) {
          console.error(`[cron] Failed to update referral ${ref.id}:`, updateErr.message);
        } else {
          updated++;
        }
      }
    }

    console.log(`[cron] updateReferralStatus done — ${updated}/${referrals.length} rows updated`);
    return { ok: true, month: monthKey, total: referrals.length, updated };
  } catch (err: any) {
    const message = err?.message ?? String(err);
    if (isPermissionDeniedError(err)) {
      console.error(
        `[cron] updateReferralStatus permission error: ${message} — verify migration 0004 is applied and SUPABASE_SERVICE_ROLE_KEY uses the service_role/secret key.`
      );
    } else {
      console.error("[cron] updateReferralStatus error:", message);
    }
    return { ok: false, month: monthKey, total: 0, updated: 0, error: message };
  }
}
