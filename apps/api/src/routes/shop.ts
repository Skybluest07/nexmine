import { Router } from "express";
import { z } from "zod";
import { SHOP } from "@novamine/shared";
import { config } from "../config.js";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { getPlatformConfig } from "../services/configService.js";
import {
  generatePaymentReference,
  parseCanonicalTonAddress,
  sha256Hex,
  tonToNanotons,
} from "../services/tonVerify.js";
import { runTonPaymentSyncCycle } from "../services/tonMonitor.js";

export const shopRouter = Router();

function serializeOrder(row: any, tierLabel?: string) {
  const nowMs = Date.now();
  const expiresAtMs = row.expires_at ? new Date(row.expires_at).getTime() : null;
  const isExpired =
    row.status === "expired" ||
    (row.status === "pending" && !row.legacy_manual && expiresAtMs !== null && expiresAtMs < nowMs);
  const paymentStatus =
    row.status === "confirmed"
      ? "confirmed"
      : isExpired
        ? "expired"
        : row.legacy_manual
          ? "legacy_pending"
          : row.payment_status ?? "awaiting_payment";

  return {
    orderId: row.id,
    tierId: row.tier_id,
    tierLabel: tierLabel ?? SHOP.TIERS.find((t) => t.id === row.tier_id)?.label ?? row.tier_id,
    novaGranted: Number(row.nova_granted ?? 0),
    expectedAmountTon: Number(row.ton_paid ?? 0),
    expectedAmountNanoton:
      row.expected_amount_nano != null
        ? String(row.expected_amount_nano)
        : tonToNanotons(Number(row.ton_paid ?? 0)).toString(),
    verifiedAmountTon: row.verified_amount_ton != null ? Number(row.verified_amount_ton) : null,
    destinationAddress: row.expected_destination || config.ton.walletAddress || "",
    paymentReference: row.payment_reference ?? null,
    comment: row.payment_reference ?? null,
    status: isExpired ? "expired" : row.status,
    paymentStatus,
    legacyManual: Boolean(row.legacy_manual),
    chainTxHash: row.chain_tx_hash ?? null,
    senderAddress: row.sender_address ?? null,
    failureReason: row.failure_reason ?? null,
    createdAt: row.created_at,
    expiresAt: row.expires_at ?? null,
    submittedAt: row.submitted_at ?? null,
    detectedAt: row.detected_at ?? null,
    confirmedAt: row.confirmed_at ?? null,
    serverTime: nowMs,
  };
}

async function resolveActiveTier(tierId: string) {
  const { data: dbTier } = await supabaseAdmin
    .from("shop_tiers")
    .select("*")
    .eq("id", tierId)
    .eq("active", true)
    .maybeSingle();

  if (dbTier) {
    return {
      id: String(dbTier.id),
      label: String(dbTier.label),
      priceTon: Number(dbTier.price_ton),
      novaPower: Number(dbTier.nova_power),
    };
  }
  const fallback = SHOP.TIERS.find((t) => t.id === tierId);
  if (!fallback) return null;
  return {
    id: fallback.id,
    label: fallback.label,
    priceTon: Number(fallback.priceTon),
    novaPower: Number(fallback.novaPower),
  };
}

shopRouter.get("/", async (_req, res) => {
  const wallet = config.ton.walletAddress ?? "";
  const walletValid = Boolean(wallet && parseCanonicalTonAddress(wallet));
  try {
    const { data: dbTiers } = await supabaseAdmin
      .from("shop_tiers")
      .select("*")
      .eq("active", true)
      .order("price_ton", { ascending: true });

    const tiers =
      dbTiers && dbTiers.length > 0
        ? dbTiers.map((t: any) => ({
            id: t.id,
            label: t.label,
            novaPower: Number(t.nova_power),
            priceTon: Number(t.price_ton),
            dailyTon: Number(t.daily_ton ?? 0),
            monthTon: Number(t.month_ton ?? 0),
            hot: !!t.hot,
          }))
        : SHOP.TIERS;

    res.json({
      tiers,
      walletAddress: wallet,
      tonVerificationConfigured: walletValid,
      autoVerification: true,
      orderTtlMinutes: config.ton.orderTtlMinutes,
    });
  } catch {
    res.json({
      tiers: SHOP.TIERS,
      walletAddress: wallet,
      tonVerificationConfigured: walletValid,
      autoVerification: true,
      orderTtlMinutes: config.ton.orderTtlMinutes,
    });
  }
});

const CreateOrderBody = z.object({
  tierId: z.string().trim().min(1).max(64),
});

/**
 * Creates a server-authoritative purchase intent BEFORE opening TonConnect.
 * Never trusts client-supplied price, userId, reward, destination, or payment status.
 */
shopRouter.post("/orders", requireAuth, async (req, res, next) => {
  try {
    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

    const wallet = (config.ton.walletAddress ?? "").trim();
    if (!wallet || !parseCanonicalTonAddress(wallet)) {
      return res.status(503).json({
        error: "Automatic TON payments are temporarily unavailable. Please try again later.",
      });
    }

    const { tierId } = CreateOrderBody.parse(req.body ?? {});
    const userId = (req as any).auth!.sub;

    const tier = await resolveActiveTier(tierId);
    if (!tier) return res.status(404).json({ error: "Unknown or inactive tier" });

    const expectedNano = tonToNanotons(tier.priceTon);
    if (expectedNano <= 0n) {
      return res.status(500).json({ error: "Tier price is misconfigured." });
    }

    const nowMs = Date.now();
    const expiresAt = new Date(nowMs + config.ton.orderTtlMinutes * 60_000).toISOString();

    // Retry once on the astronomically rare unique-reference collision
    let inserted: any = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const paymentReference = generatePaymentReference();
      const { data, error } = await supabaseAdmin
        .from("shop_purchases")
        .insert({
          user_id: userId,
          tier_id: tier.id,
          nova_granted: tier.novaPower,
          ton_paid: tier.priceTon,
          tx_hash: null,
          chain_tx_hash: null,
          payment_reference: paymentReference,
          expected_destination: wallet,
          expected_amount_nano: expectedNano.toString(),
          expires_at: expiresAt,
          status: "pending",
          payment_status: "awaiting_payment",
          verification_status: "pending_verification",
          verification_note: "Waiting for automatic on-chain TON payment detection.",
          legacy_manual: false,
        })
        .select("*")
        .single();

      if (!error && data) {
        inserted = data;
        break;
      }
      if (error?.code !== "23505") throw error;
    }

    if (!inserted) {
      return res.status(500).json({ error: "Could not allocate a unique payment order. Please retry." });
    }

    res.status(201).json({
      order: serializeOrder(inserted, tier.label),
    });
  } catch (err) {
    next(err);
  }
});

const SubmitBocBody = z.object({
  boc: z.string().trim().min(10).max(16_384).optional(),
});

/**
 * Records that the customer approved the TonConnect prompt.
 * SECURITY: Stores ONLY a SHA-256 fingerprint of the BOC as a hint.
 * NEVER treats BOC as proof of payment and NEVER credits balances here.
 */
shopRouter.post("/orders/:id/submitted", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const orderId = String(req.params.id ?? "").trim();
    const { boc } = SubmitBocBody.parse(req.body ?? {});

    const { data: order } = await supabaseAdmin
      .from("shop_purchases")
      .select("*")
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();

    if (!order) return res.status(404).json({ error: "Order not found" });
    if (order.status === "confirmed") {
      return res.json({ order: serializeOrder(order) });
    }
    if (order.status !== "pending") {
      return res.status(409).json({
        error: "This order is no longer open for payment.",
        order: serializeOrder(order),
      });
    }

    const nowIso = new Date().toISOString();
    const patch: Record<string, any> = {
      payment_status:
        order.payment_status === "awaiting_payment" ? "waiting_confirmation" : order.payment_status,
      submitted_at: order.submitted_at ?? nowIso,
      updated_at: nowIso,
    };
    if (boc && !order.submitted_boc_hash) {
      patch.submitted_boc_hash = sha256Hex(boc);
    }

    const { data: updated, error } = await supabaseAdmin
      .from("shop_purchases")
      .update(patch)
      .eq("id", orderId)
      .eq("user_id", userId)
      .select("*")
      .single();
    if (error) throw error;

    // Trigger a best-effort non-blocking check so fast confirmations appear quickly
    runTonPaymentSyncCycle().catch(() => {});

    res.json({ order: serializeOrder(updated) });
  } catch (err) {
    next(err);
  }
});

/** Lists the authenticated customer's purchase orders & legacy purchase history. */
shopRouter.get("/orders", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const { data, error } = await supabaseAdmin
      .from("shop_purchases")
      .select("*")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(30);
    if (error) throw error;

    res.json({
      orders: (data ?? []).map((row: any) => serializeOrder(row)),
      serverTime: Date.now(),
    });
  } catch (err) {
    next(err);
  }
});

/** Polls live status for one order belonging strictly to the authenticated user. */
shopRouter.get("/orders/:id", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const orderId = String(req.params.id ?? "").trim();

    const { data: order, error } = await supabaseAdmin
      .from("shop_purchases")
      .select("*")
      .eq("id", orderId)
      .eq("user_id", userId)
      .maybeSingle();

    if (error) throw error;
    if (!order) return res.status(404).json({ error: "Order not found" });

    res.json({ order: serializeOrder(order) });
  } catch (err) {
    next(err);
  }
});

/** Manual transaction hash submission has been permanently retired. */
shopRouter.post("/buy", requireAuth, async (_req, res) => {
  const cfg = await getPlatformConfig().catch(() => ({ maintenance_mode: false, maintenance_message: "" }));
  if (cfg.maintenance_mode) {
    return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
  }
  return res.status(410).json({
    error: "Manual transaction submission has been replaced by automatic TON order verification. Use POST /shop/orders.",
  });
});
