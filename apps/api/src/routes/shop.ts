import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { SHOP } from "@novamine/shared";
import { verifyTonIncomingPayment } from "../services/tonVerify.js";
import { recordActivity, recordLedger } from "../services/ledger.js";
import { config } from "../config.js";

export const shopRouter = Router();

shopRouter.get("/", async (_req, res) => {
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
      walletAddress: config.ton.walletAddress ?? "",
      tonVerificationConfigured: Boolean(config.ton.walletAddress),
    });
  } catch {
    res.json({
      tiers: SHOP.TIERS,
      walletAddress: config.ton.walletAddress ?? "",
      tonVerificationConfigured: Boolean(config.ton.walletAddress),
    });
  }
});

const BuyBody = z.object({
  tierId: z.string().min(1).max(64),
  txHash: z.string().trim().min(10).max(4096),
});

shopRouter.post("/buy", requireAuth, async (req, res, next) => {
  try {
    const { tierId, txHash } = BuyBody.parse(req.body);
    const userId = (req as any).auth!.sub;

    // Look up tier strictly from server DB / shared constants (never trust client price)
    let tier: any = null;
    const { data: dbTier } = await supabaseAdmin
      .from("shop_tiers")
      .select("*")
      .eq("id", tierId)
      .eq("active", true)
      .maybeSingle();

    if (dbTier) {
      tier = {
        id: dbTier.id,
        label: dbTier.label,
        priceTon: Number(dbTier.price_ton),
        novaPower: Number(dbTier.nova_power),
      };
    } else {
      tier = SHOP.TIERS.find((t) => t.id === tierId);
    }
    if (!tier) return res.status(404).json({ error: "Unknown or inactive tier" });

    // Prevent replay / duplicate crediting
    const { data: existingTx } = await supabaseAdmin
      .from("shop_purchases")
      .select("id, status, verification_status")
      .eq("tx_hash", txHash)
      .maybeSingle();
    if (existingTx) {
      return res.status(409).json({
        error: "This transaction has already been submitted.",
        purchaseId: existingTx.id,
        status: existingTx.status,
      });
    }

    // Attempt real server-side verification via TON Center v2 API
    const verification = await verifyTonIncomingPayment({
      txHash,
      expectedAmountTon: tier.priceTon,
      expectedComment: `nexmine:${tier.id}:${userId}`,
    });

    const isAutoVerified = verification.status === "verified";
    const initialStatus = isAutoVerified ? "confirmed" : verification.status === "failed" ? "rejected" : "pending";

    const { data: purchase, error } = await supabaseAdmin
      .from("shop_purchases")
      .insert({
        user_id: userId,
        tier_id: tier.id,
        nova_granted: tier.novaPower,
        ton_paid: tier.priceTon,
        tx_hash: txHash,
        status: initialStatus,
        verification_status: verification.status,
        sender_address: verification.senderAddress ?? null,
        destination_address: verification.destinationAddress || null,
        verified_amount_ton: verification.verifiedAmountTon ?? null,
        verified_at: isAutoVerified ? new Date().toISOString() : null,
        confirmed_at: isAutoVerified ? new Date().toISOString() : null,
        verification_note: verification.note,
      })
      .select("id, status, verification_status, verification_note")
      .single();

    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "Duplicate transaction hash." });
      }
      throw error;
    }

    // Credit power ONLY when server-side TON Center verification explicitly confirmed receipt
    if (isAutoVerified) {
      const { data: user } = await supabaseAdmin
        .from("users")
        .select("nova, mining_power")
        .eq("id", userId)
        .single();
      if (user) {
        const nextNova = Number(user.nova ?? 0) + Number(tier.novaPower);
        const nextPower = Number(user.mining_power ?? 1000) + Number(tier.novaPower);
        await supabaseAdmin
          .from("users")
          .update({ nova: nextNova, mining_power: nextPower })
          .eq("id", userId);
        await recordLedger({
          userId,
          asset: "NOVA",
          amount: Number(tier.novaPower),
          balanceAfter: nextNova,
          txType: "shop_purchase",
          referenceType: "shop_purchase",
          referenceId: purchase.id,
          idempotencyKey: `purchase:${purchase.id}`,
          description: `Verified purchase: ${tier.label}`,
        });
        await recordActivity(userId, "buy", { label: tier.label, ton: tier.priceTon });
      }
    }

    res.json({
      purchaseId: purchase.id,
      status: purchase.status,
      verificationStatus: purchase.verification_status,
      note: purchase.verification_note,
    });
  } catch (err) {
    next(err);
  }
});
