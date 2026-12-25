import crypto from "node:crypto";
import { MINING, SHOP, miningPowerFromNova } from "@novamine/shared";
import { config } from "../config.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "./configService.js";
import { recordActivity, recordLedger } from "./ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "./notifications.js";
import {
  fetchTonTransactionsPage,
  parseCanonicalTonAddress,
  tonToNanotons,
  type TonIncomingTx,
} from "./tonVerify.js";

const SYNC_STATE_ID = "primary";
const WORKER_INSTANCE_ID = `api-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
const LEASE_DURATION_MS = 45_000;

let pollTimer: NodeJS.Timeout | null = null;
let inProcessRunning = false;
let lastCycleSummary: TonSyncCycleResult | null = null;

export interface TonSyncCycleResult {
  ok: boolean;
  skipped?: boolean;
  reason?: string;
  scanned: number;
  confirmed: number;
  rejected: number;
  unmatched: number;
  expiredOrders: number;
  deferredFinality: number;
  rateLimited?: boolean;
  retryAfterSec?: number;
  error?: string;
  cursorLt?: string | null;
  cursorHash?: string | null;
  syncedAt: string;
}

export interface TonSyncOptions {
  fetchImpl?: typeof fetch;
  nowMs?: number;
  walletAddressOverride?: string;
  apiUrlOverride?: string;
  apiKeyOverride?: string;
  minFinalitySecOverride?: number;
  maxPagesOverride?: number;
  allowOverpaymentOverride?: boolean;
  force?: boolean;
  ignoreBackoff?: boolean;
  processNotifications?: boolean;
}

function compareLt(a: string | null | undefined, b: string | null | undefined): number {
  try {
    const ba = BigInt(String(a ?? "0"));
    const bb = BigInt(String(b ?? "0"));
    if (ba < bb) return -1;
    if (ba > bb) return 1;
    return 0;
  } catch {
    return String(a ?? "").localeCompare(String(b ?? ""));
  }
}

async function recordProcessedTx(entry: {
  tx: TonIncomingTx;
  orderId?: string | null;
  status: "matched" | "unmatched" | "failed" | "duplicate" | "expired" | "ignored";
  reason: string;
  nowIso: string;
}) {
  const { error } = await supabaseAdmin.from("ton_processed_transactions").insert({
    chain_tx_hash: entry.tx.chainTxHash,
    lt: entry.tx.lt,
    utime: entry.tx.utime || null,
    sender_address: entry.tx.senderAddress || null,
    destination_address: entry.tx.destinationAddress || null,
    amount_nano: entry.tx.amountNano.toString(),
    comment: entry.tx.comment ? entry.tx.comment.slice(0, 500) : null,
    order_id: entry.orderId ?? null,
    status: entry.status,
    reason: entry.reason.slice(0, 400),
    metadata: {
      orderReference: entry.tx.orderReference,
      bounced: entry.tx.bounced,
      aborted: entry.tx.aborted,
    },
    processed_at: entry.nowIso,
  });
  if (error && error.code !== "23505") {
    throw error;
  }
  return !error;
}

async function resolveTierLabel(tierId: string): Promise<string> {
  try {
    const { data: dbTier } = await supabaseAdmin
      .from("shop_tiers")
      .select("label")
      .eq("id", tierId)
      .maybeSingle();
    if (dbTier?.label) return String(dbTier.label);
  } catch {
    // fallback to shared catalog
  }
  return SHOP.TIERS.find((t) => t.id === tierId)?.label ?? tierId;
}

async function expireStaleOrders(nowIso: string): Promise<number> {
  const { data: stale } = await supabaseAdmin
    .from("shop_purchases")
    .select("id")
    .eq("status", "pending")
    .eq("legacy_manual", false)
    .not("expires_at", "is", null)
    .lt("expires_at", nowIso)
    .limit(100);

  if (!Array.isArray(stale) || stale.length === 0) return 0;

  let expiredCount = 0;
  for (const row of stale) {
    const { data: upd } = await supabaseAdmin
      .from("shop_purchases")
      .update({
        status: "expired",
        payment_status: "expired",
        failure_reason: "Order expired before on-chain payment was confirmed.",
        updated_at: nowIso,
      })
      .eq("id", row.id)
      .eq("status", "pending")
      .eq("legacy_manual", false)
      .select("id")
      .maybeSingle();
    if (upd) expiredCount += 1;
  }
  return expiredCount;
}

async function getOrInitSyncState(wallet: string, nowIso: string): Promise<any> {
  const { data: existing } = await supabaseAdmin
    .from("ton_sync_state")
    .select("*")
    .eq("id", SYNC_STATE_ID)
    .maybeSingle();
  if (existing) return existing;

  const initial = {
    id: SYNC_STATE_ID,
    wallet_address: wallet,
    last_cursor_lt: null,
    last_cursor_hash: null,
    last_success_at: null,
    last_attempt_at: null,
    consecutive_failures: 0,
    next_run_at: nowIso,
    last_error: null,
    worker_lock_until: null,
    worker_owner: null,
    updated_at: nowIso,
  };
  await supabaseAdmin.from("ton_sync_state").upsert(initial);
  return initial;
}

async function acquireWorkerLease(state: any, nowMs: number, force: boolean): Promise<boolean> {
  const lockUntilMs = state?.worker_lock_until ? new Date(state.worker_lock_until).getTime() : 0;
  if (!force && lockUntilMs > nowMs && state?.worker_owner !== WORKER_INSTANCE_ID) {
    return false;
  }
  const newLockIso = new Date(nowMs + LEASE_DURATION_MS).toISOString();
  const nowIso = new Date(nowMs).toISOString();
  const { data: updated, error } = await supabaseAdmin
    .from("ton_sync_state")
    .update({
      worker_owner: WORKER_INSTANCE_ID,
      worker_lock_until: newLockIso,
      last_attempt_at: nowIso,
      updated_at: nowIso,
    })
    .eq("id", SYNC_STATE_ID)
    .select("worker_owner, worker_lock_until")
    .maybeSingle();

  if (error) return false;
  return updated?.worker_owner === WORKER_INSTANCE_ID;
}

async function releaseWorkerLease(patch: Record<string, any>, nowMs: number) {
  await supabaseAdmin
    .from("ton_sync_state")
    .update({
      ...patch,
      worker_lock_until: null,
      worker_owner: null,
      updated_at: new Date(nowMs).toISOString(),
    })
    .eq("id", SYNC_STATE_ID);
}

/**
 * Executes one durable TON payment monitoring & reconciliation cycle.
 * Safe under concurrent workers, API restarts, HTTP 429 rate limits, and network timeouts.
 */
export async function runTonPaymentSyncCycle(options: TonSyncOptions = {}): Promise<TonSyncCycleResult> {
  const nowMs = options.nowMs ?? Date.now();
  const nowSec = Math.floor(nowMs / 1000);
  const nowIso = new Date(nowMs).toISOString();
  const wallet = (options.walletAddressOverride ?? config.ton.walletAddress ?? "").trim();

  if (!wallet) {
    const res: TonSyncCycleResult = {
      ok: true,
      skipped: true,
      reason: "wallet_unconfigured",
      scanned: 0,
      confirmed: 0,
      rejected: 0,
      unmatched: 0,
      expiredOrders: 0,
      deferredFinality: 0,
      syncedAt: nowIso,
    };
    lastCycleSummary = res;
    return res;
  }

  const canonicalWallet = parseCanonicalTonAddress(wallet);
  if (!canonicalWallet) {
    const res: TonSyncCycleResult = {
      ok: false,
      skipped: true,
      reason: "invalid_wallet_address",
      error: "Configured TON_WALLET_ADDRESS is not a valid TON address.",
      scanned: 0,
      confirmed: 0,
      rejected: 0,
      unmatched: 0,
      expiredOrders: 0,
      deferredFinality: 0,
      syncedAt: nowIso,
    };
    lastCycleSummary = res;
    return res;
  }

  if (inProcessRunning && !options.force) {
    return {
      ok: true,
      skipped: true,
      reason: "in_process_busy",
      scanned: 0,
      confirmed: 0,
      rejected: 0,
      unmatched: 0,
      expiredOrders: 0,
      deferredFinality: 0,
      syncedAt: nowIso,
    };
  }

  inProcessRunning = true;
  let leaseAcquired = false;

  try {
    const expiredOrders = await expireStaleOrders(nowIso);
    const state = await getOrInitSyncState(wallet, nowIso);

    if (!options.ignoreBackoff && state?.next_run_at) {
      const nextRunMs = new Date(state.next_run_at).getTime();
      if (Number.isFinite(nextRunMs) && nextRunMs > nowMs) {
        return {
          ok: true,
          skipped: true,
          reason: "backoff_active",
          scanned: 0,
          confirmed: 0,
          rejected: 0,
          unmatched: 0,
          expiredOrders,
          deferredFinality: 0,
          syncedAt: nowIso,
        };
      }
    }

    leaseAcquired = await acquireWorkerLease(state, nowMs, Boolean(options.force));
    if (!leaseAcquired) {
      return {
        ok: true,
        skipped: true,
        reason: "lease_held",
        scanned: 0,
        confirmed: 0,
        rejected: 0,
        unmatched: 0,
        expiredOrders,
        deferredFinality: 0,
        syncedAt: nowIso,
      };
    }

    // Reset cursor cleanly if the configured destination wallet changed
    const savedCanonical = parseCanonicalTonAddress(state?.wallet_address);
    const cursorLt: string | null = savedCanonical === canonicalWallet ? state?.last_cursor_lt ?? null : null;
    const cursorHash: string | null = savedCanonical === canonicalWallet ? state?.last_cursor_hash ?? null : null;

    const maxPages = options.maxPagesOverride ?? config.ton.maxPagesPerSync;
    const minFinalitySec = options.minFinalitySecOverride ?? config.ton.minFinalitySec;
    const allowOverpayment = options.allowOverpaymentOverride ?? config.ton.allowOverpayment;

    const newlyDiscovered: TonIncomingTx[] = [];
    let pageCursorLt: string | null = null;
    let pageCursorHash: string | null = null;

    for (let page = 0; page < maxPages; page++) {
      const pageRes = await fetchTonTransactionsPage({
        walletAddress: wallet,
        limit: 50,
        cursorLt: pageCursorLt,
        cursorHash: pageCursorHash,
        apiUrlOverride: options.apiUrlOverride,
        apiKeyOverride: options.apiKeyOverride,
        fetchImpl: options.fetchImpl,
      });

      if (!pageRes.ok) {
        const failures = Number(state?.consecutive_failures ?? 0) + 1;
        const backoffSec = pageRes.rateLimited
          ? Math.max(5, Number(pageRes.retryAfterSec ?? 15))
          : Math.min(300, 10 * 2 ** Math.min(5, failures - 1));
        const nextRunIso = new Date(nowMs + backoffSec * 1000).toISOString();

        await releaseWorkerLease(
          {
            wallet_address: wallet,
            consecutive_failures: failures,
            next_run_at: nextRunIso,
            last_error: pageRes.error ?? "TON Center fetch failed",
          },
          nowMs
        );
        leaseAcquired = false;

        const failResult: TonSyncCycleResult = {
          ok: false,
          scanned: 0,
          confirmed: 0,
          rejected: 0,
          unmatched: 0,
          expiredOrders,
          deferredFinality: 0,
          rateLimited: pageRes.rateLimited,
          retryAfterSec: pageRes.rateLimited ? backoffSec : undefined,
          error: pageRes.error,
          cursorLt,
          cursorHash,
          syncedAt: nowIso,
        };
        lastCycleSummary = failResult;
        return failResult;
      }

      let hitPersistedCursor = false;
      for (const tx of pageRes.transactions) {
        if (cursorLt) {
          const cmp = compareLt(tx.lt, cursorLt);
          if (cmp < 0 || (cmp === 0 && tx.chainTxHash === cursorHash)) {
            hitPersistedCursor = true;
            break;
          }
        }
        newlyDiscovered.push(tx);
      }

      if (hitPersistedCursor || pageRes.reachedEnd || !pageRes.nextCursorLt || !pageRes.nextCursorHash) {
        break;
      }
      pageCursorLt = pageRes.nextCursorLt;
      pageCursorHash = pageRes.nextCursorHash;
    }

    // Sort oldest -> newest so cursor advances strictly monotonically
    newlyDiscovered.sort((a, b) => compareLt(a.lt, b.lt));

    let confirmed = 0;
    let rejected = 0;
    let unmatched = 0;
    let deferredFinality = 0;
    let highestProcessedLt = cursorLt;
    let highestProcessedHash = cursorHash;
    let blockedByFinality = false;

    const cfg = await getPlatformConfig();
    const { data: activeTiers } = await supabaseAdmin
      .from("shop_tiers")
      .select("id, label, nova_power, price_ton, daily_ton, month_ton")
      .eq("active", true);
    const tierList = (activeTiers ?? []).map((t: any) => ({
      id: t.id,
      label: t.label,
      novaPower: Number(t.nova_power),
      priceTon: Number(t.price_ton),
      dailyTon: Number(t.daily_ton ?? 0),
      monthTon: Number(t.month_ton ?? 0),
    }));

    for (const tx of newlyDiscovered) {
      // Idempotency check: skip already processed canonical tx hashes
      const { data: already } = await supabaseAdmin
        .from("ton_processed_transactions")
        .select("chain_tx_hash")
        .eq("chain_tx_hash", tx.chainTxHash)
        .maybeSingle();

      if (already) {
        if (!blockedByFinality) {
          highestProcessedLt = tx.lt;
          highestProcessedHash = tx.chainTxHash;
        }
        continue;
      }

      // Finality guard: never finalize or advance cursor past insufficiently confirmed txs
      if (minFinalitySec > 0 && tx.utime > 0 && nowSec - tx.utime < minFinalitySec) {
        blockedByFinality = true;
        deferredFinality += 1;
        continue;
      }

      const advanceCursor = () => {
        if (!blockedByFinality) {
          highestProcessedLt = tx.lt;
          highestProcessedHash = tx.chainTxHash;
        }
      };

      // Ignore non-incoming/empty-sender transactions
      if (!tx.senderAddress) {
        await recordProcessedTx({
          tx,
          status: "ignored",
          reason: "Outgoing or internal system transaction without external sender.",
          nowIso,
        });
        advanceCursor();
        continue;
      }

      // Pre-lookup order by exact unique payment_reference (never by sender address alone)
      const order = tx.orderReference
        ? (
            await supabaseAdmin
              .from("shop_purchases")
              .select("*")
              .eq("payment_reference", tx.orderReference)
              .maybeSingle()
          ).data
        : null;

      // Reject wrong destination wallet
      if (tx.canonicalDestination !== canonicalWallet) {
        await recordProcessedTx({
          tx,
          orderId: order?.id ?? null,
          status: "failed",
          reason: "Payment destination does not match configured NEXMINE wallet.",
          nowIso,
        });
        if (order && order.status === "pending" && !order.legacy_manual) {
          await supabaseAdmin
            .from("shop_purchases")
            .update({
              payment_status: "failed",
              failure_reason: "Incoming transfer destination did not match our wallet.",
              updated_at: nowIso,
            })
            .eq("id", order.id)
            .eq("status", "pending");
        }
        rejected += 1;
        advanceCursor();
        continue;
      }

      // Reject aborted, failed, or bounced transactions
      if (!tx.successful) {
        await recordProcessedTx({
          tx,
          orderId: order?.id ?? null,
          status: "failed",
          reason: tx.bounced
            ? "Transaction bounced on-chain."
            : "Transaction aborted or failed execution on-chain.",
          nowIso,
        });
        if (order && order.status === "pending" && !order.legacy_manual) {
          await supabaseAdmin
            .from("shop_purchases")
            .update({
              payment_status: "failed",
              chain_tx_hash: null,
              failure_reason: "Your TON transfer failed or bounced on-chain.",
              updated_at: nowIso,
            })
            .eq("id", order.id)
            .eq("status", "pending");
        }
        rejected += 1;
        advanceCursor();
        continue;
      }

      // Reject missing/invalid/ambiguous order reference
      if (!tx.orderReference) {
        await recordProcessedTx({
          tx,
          status: "unmatched",
          reason: "Missing or ambiguous NXM payment reference comment.",
          nowIso,
        });
        unmatched += 1;
        advanceCursor();
        continue;
      }

      if (!order) {
        await recordProcessedTx({
          tx,
          status: "unmatched",
          reason: `No purchase order matched reference ${tx.orderReference}.`,
          nowIso,
        });
        unmatched += 1;
        advanceCursor();
        continue;
      }

      // Never auto-fulfill quarantined legacy manual purchases
      if (order.legacy_manual) {
        await recordProcessedTx({
          tx,
          orderId: order.id,
          status: "unmatched",
          reason: "Matched legacy manual purchase; explicit reconciliation required.",
          nowIso,
        });
        unmatched += 1;
        advanceCursor();
        continue;
      }

      // Already confirmed order — reject replay/double payment safely
      if (order.status === "confirmed") {
        await recordProcessedTx({
          tx,
          orderId: order.id,
          status: "duplicate",
          reason: "Order was already confirmed by another transaction.",
          nowIso,
        });
        rejected += 1;
        advanceCursor();
        continue;
      }

      // Order expired before confirmation
      const orderExpired =
        order.status === "expired" ||
        (order.expires_at && new Date(order.expires_at).getTime() < nowMs);
      if (orderExpired) {
        if (order.status === "pending") {
          await supabaseAdmin
            .from("shop_purchases")
            .update({
              status: "expired",
              payment_status: "expired",
              failure_reason: "Payment arrived after order expiration window.",
              updated_at: nowIso,
            })
            .eq("id", order.id)
            .eq("status", "pending");
        }
        await recordProcessedTx({
          tx,
          orderId: order.id,
          status: "expired",
          reason: "Payment arrived after order expiration.",
          nowIso,
        });
        rejected += 1;
        advanceCursor();
        continue;
      }

      if (order.status !== "pending") {
        await recordProcessedTx({
          tx,
          orderId: order.id,
          status: "failed",
          reason: `Order status "${order.status}" is not eligible for fulfillment.`,
          nowIso,
        });
        rejected += 1;
        advanceCursor();
        continue;
      }

      // Amount check in exact nanotons (BigInt)
      const expectedNano =
        order.expected_amount_nano != null
          ? BigInt(String(order.expected_amount_nano))
          : tonToNanotons(Number(order.ton_paid));

      if (tx.amountNano < expectedNano) {
        const msg = `Received ${tx.amountTon} TON, which is below required ${order.ton_paid} TON.`;
        await recordProcessedTx({ tx, orderId: order.id, status: "failed", reason: msg, nowIso });
        await supabaseAdmin
          .from("shop_purchases")
          .update({
            payment_status: "failed",
            failure_reason: msg,
            verification_note: msg,
            detected_at: order.detected_at ?? nowIso,
            updated_at: nowIso,
          })
          .eq("id", order.id)
          .eq("status", "pending");
        rejected += 1;
        advanceCursor();
        continue;
      }

      if (!allowOverpayment && tx.amountNano > expectedNano) {
        const msg = `Received ${tx.amountTon} TON; exact payment of ${order.ton_paid} TON is required.`;
        await recordProcessedTx({ tx, orderId: order.id, status: "failed", reason: msg, nowIso });
        await supabaseAdmin
          .from("shop_purchases")
          .update({
            payment_status: "failed",
            failure_reason: msg,
            verification_note: msg,
            detected_at: order.detected_at ?? nowIso,
            updated_at: nowIso,
          })
          .eq("id", order.id)
          .eq("status", "pending");
        rejected += 1;
        advanceCursor();
        continue;
      }

      // Transition order cleanly: payment_detected -> verifying
      await supabaseAdmin
        .from("shop_purchases")
        .update({
          payment_status: "verifying",
          detected_at: order.detected_at ?? nowIso,
          confirmation_attempts: Number(order.confirmation_attempts ?? 0) + 1,
          updated_at: nowIso,
        })
        .eq("id", order.id)
        .eq("status", "pending");

      // Authoritative shared mining power calculation before atomic fulfillment
      const { data: buyer } = await supabaseAdmin
        .from("users")
        .select("nova, base_mining_power, purchased_mining_power, bonus_mining_power")
        .eq("id", order.user_id)
        .maybeSingle();

      const swapRate = Number(cfg.swap_hash_to_ton_rate ?? 11.5054);
      const mult = Number(cfg.mining_base_rate_multiplier ?? 1);
      const nextNovaEst = Number(buyer?.nova ?? 0) + Number(order.nova_granted);
      const nextBasePower = Math.max(Number(buyer?.base_mining_power ?? 1000), miningPowerFromNova(nextNovaEst));
      const nextPurchasedEst = Number(buyer?.purchased_mining_power ?? 0) + Number(order.nova_granted);
      const nextDailyHashes = MINING.hashesPerDay(
        {
          basePower: nextBasePower,
          purchasedPower: nextPurchasedEst,
          bonusPower: Number(buyer?.bonus_mining_power ?? 0),
        },
        mult,
        swapRate,
        tierList.length > 0 ? tierList : undefined
      );

      const note = `Automatically confirmed on TON (${tx.amountTon} TON received).`;
      const { data: fulfilled, error: rpcErr } = await supabaseAdmin.rpc("atomic_fulfill_ton_order", {
        p_order_id: order.id,
        p_chain_tx_hash: tx.chainTxHash,
        p_chain_tx_lt: tx.lt,
        p_chain_tx_utime: tx.utime || null,
        p_sender_address: tx.senderAddress,
        p_destination_address: tx.destinationAddress || wallet,
        p_amount_nano: tx.amountNano.toString(),
        p_verified_amount_ton: tx.amountTon,
        p_comment: tx.comment,
        p_note: note,
        p_base_power: nextBasePower,
        p_daily_rate: nextDailyHashes,
      });

      if (rpcErr || !fulfilled || !fulfilled[0]) {
        const errMsg = String(rpcErr?.message ?? "Fulfillment rejected");
        if (/duplicate/i.test(errMsg) || rpcErr?.code === "23505" || /already confirmed/i.test(errMsg)) {
          rejected += 1;
          advanceCursor();
          continue;
        }
        await supabaseAdmin
          .from("shop_purchases")
          .update({
            last_error: errMsg.slice(0, 300),
            updated_at: nowIso,
          })
          .eq("id", order.id)
          .eq("status", "pending");
        rejected += 1;
        advanceCursor();
        continue;
      }

      const f = fulfilled[0];
      const tierLabel = await resolveTierLabel(order.tier_id);

      // Post-commit idempotent ledger entry, activity item & deduplicated Telegram+in-app notification
      await recordLedger({
        userId: order.user_id,
        asset: "NOVA",
        amount: Number(order.nova_granted),
        balanceAfter: Number(f.new_nova),
        txType: "shop_purchase",
        referenceType: "shop_purchase",
        referenceId: order.id,
        idempotencyKey: `purchase:${order.id}`,
        description: `Automatic TON upgrade: ${tierLabel}`,
      });
      await recordActivity(order.user_id, "buy", { label: tierLabel, ton: order.ton_paid });

      const tmpl = MESSAGE_TEMPLATES.upgradeActivated(tierLabel, Number(order.nova_granted));
      await notifyUser({
        userId: order.user_id,
        category: "payment",
        title: tmpl.title,
        body: tmpl.body,
        metadata: {
          orderId: order.id,
          paymentReference: order.payment_reference,
          tierId: order.tier_id,
          chainTxHash: tx.chainTxHash,
          verifiedAmountTon: tx.amountTon,
          status: "confirmed",
        },
        dedupeKey: `upgrade_activated:${order.id}`,
        sendTelegram: options.processNotifications !== false,
      }).catch(() => {});

      confirmed += 1;
      advanceCursor();
    }

    const nextRunIso = new Date(nowMs + config.ton.monitorIntervalMs).toISOString();
    await releaseWorkerLease(
      {
        wallet_address: wallet,
        last_cursor_lt: highestProcessedLt,
        last_cursor_hash: highestProcessedHash,
        last_success_at: nowIso,
        consecutive_failures: 0,
        next_run_at: nextRunIso,
        last_error: null,
      },
      nowMs
    );
    leaseAcquired = false;

    const okResult: TonSyncCycleResult = {
      ok: true,
      scanned: newlyDiscovered.length,
      confirmed,
      rejected,
      unmatched,
      expiredOrders,
      deferredFinality,
      cursorLt: highestProcessedLt,
      cursorHash: highestProcessedHash,
      syncedAt: nowIso,
    };
    lastCycleSummary = okResult;
    return okResult;
  } catch (err: any) {
    if (leaseAcquired) {
      const nextRunIso = new Date(nowMs + 15_000).toISOString();
      await releaseWorkerLease(
        { last_error: String(err?.message ?? err).slice(0, 300), next_run_at: nextRunIso },
        nowMs
      ).catch(() => {});
    }
    const errRes: TonSyncCycleResult = {
      ok: false,
      scanned: 0,
      confirmed: 0,
      rejected: 0,
      unmatched: 0,
      expiredOrders: 0,
      deferredFinality: 0,
      error: String(err?.message ?? err),
      syncedAt: nowIso,
    };
    lastCycleSummary = errRes;
    return errRes;
  } finally {
    inProcessRunning = false;
  }
}

export async function getTonMonitorHealth() {
  const [{ data: state }, pendingRes, legacyRes, processedRes] = await Promise.all([
    supabaseAdmin.from("ton_sync_state").select("*").eq("id", SYNC_STATE_ID).maybeSingle(),
    supabaseAdmin
      .from("shop_purchases")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .eq("legacy_manual", false),
    supabaseAdmin
      .from("shop_purchases")
      .select("id", { count: "exact", head: true })
      .eq("status", "pending")
      .eq("legacy_manual", true),
    supabaseAdmin
      .from("ton_processed_transactions")
      .select("chain_tx_hash", { count: "exact", head: true }),
  ]);

  const configured = Boolean(config.ton.walletAddress && parseCanonicalTonAddress(config.ton.walletAddress));
  const lastSuccessAt = state?.last_success_at ?? null;
  const failures = Number(state?.consecutive_failures ?? 0);
  const status = !configured
    ? "unconfigured"
    : !config.ton.monitorEnabled
      ? "disabled"
      : failures >= 3
        ? "degraded"
        : lastSuccessAt
          ? "healthy"
          : "starting";

  return {
    status,
    configured,
    monitorEnabled: config.ton.monitorEnabled,
    intervalMs: config.ton.monitorIntervalMs,
    orderTtlMinutes: config.ton.orderTtlMinutes,
    minFinalitySec: config.ton.minFinalitySec,
    allowOverpayment: config.ton.allowOverpayment,
    pendingOrdersCount: Number(pendingRes?.count ?? 0),
    legacyPendingCount: Number(legacyRes?.count ?? 0),
    processedTxCount: Number(processedRes?.count ?? 0),
    lastSuccessAt,
    lastAttemptAt: state?.last_attempt_at ?? null,
    consecutiveFailures: failures,
    lastError: state?.last_error ?? null,
    nextRunAt: state?.next_run_at ?? null,
    lastCursorLt: state?.last_cursor_lt ?? null,
    lastCycle: lastCycleSummary,
  };
}

export function startTonPaymentMonitor() {
  if (pollTimer) return;
  if (!config.ton.monitorEnabled) {
    console.log("[ton-monitor] disabled via TON_MONITOR_ENABLED=false");
    return;
  }
  if (!config.ton.walletAddress) {
    console.log("[ton-monitor] TON_WALLET_ADDRESS not set — monitor idle until configured");
    return;
  }

  const runTick = () => {
    runTonPaymentSyncCycle().catch((err) => {
      console.error("[ton-monitor] cycle error:", err?.message ?? err);
    });
  };

  // Run an initial recovery check shortly after boot so restarts resume immediately
  const initial = setTimeout(runTick, 2_500);
  if (typeof initial.unref === "function") initial.unref();

  pollTimer = setInterval(runTick, config.ton.monitorIntervalMs);
  if (typeof pollTimer.unref === "function") pollTimer.unref();
  console.log(`[ton-monitor] started (interval=${config.ton.monitorIntervalMs}ms, ttl=${config.ton.orderTtlMinutes}m)`);
}

export function stopTonPaymentMonitor() {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}
