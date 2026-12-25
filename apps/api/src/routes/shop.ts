import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { MINING, SHOP, miningPowerFromNova } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { verifyTonIncomingPayment } from "../services/tonVerify.js";
import { recordActivity, recordLedger } from "../services/ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "../services/notifications.js";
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
    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }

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

    // Prevent replay / duplicate crediting on submitted txHash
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

    // Strict server-side verification via TON Center v2 API
    const verification = await verifyTonIncomingPayment({
      txHash,
      expectedAmountTon: tier.priceTon,
      expectedComment: `nexmine:${tier.id}:${userId}`,
    });

    // Block replay using canonical on-chain tx hash even if client sent a different string format
    if (verification.canonicalTxHash) {
      const { data: existingChain } = await supabaseAdmin
        .from("shop_purchases")
        .select("id, status")
        .eq("chain_tx_hash", verification.canonicalTxHash)
        .maybeSingle();
      if (existingChain) {
        return res.status(409).json({
          error: "This on-chain payment has already been redeemed.",
          purchaseId: existingChain.id,
          status: existingChain.status,
        });
      }
    }

    const isAutoVerified = verification.status === "verified";
    const initialStatus = verification.status === "failed" ? "rejected" : "pending";

    // Always insert as "pending" (or "rejected") first, then atomically transition pending -> confirmed
    // via RPC so duplicate concurrent calls can NEVER double-credit!
    const { data: purchase, error } = await supabaseAdmin
      .from("shop_purchases")
      .insert({
        user_id: userId,
        tier_id: tier.id,
        nova_granted: tier.novaPower,
        ton_paid: tier.priceTon,
        tx_hash: txHash,
        chain_tx_hash: verification.canonicalTxHash ?? null,
        status: initialStatus,
        verification_status: verification.status,
        sender_address: verification.senderAddress ?? null,
        destination_address: verification.destinationAddress || null,
        verified_amount_ton: verification.verifiedAmountTon ?? null,
        verified_at: isAutoVerified ? new Date().toISOString() : null,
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

    let finalStatus = purchase.status;
    if (isAutoVerified) {
      const { data: user } = await supabaseAdmin
        .from("users")
        .select("nova, base_mining_power, purchased_mining_power, bonus_mining_power")
        .eq("id", userId)
        .single();
      const swapRate = Number(cfg.swap_hash_to_ton_rate ?? 11.5054);
      const mult = Number(cfg.mining_base_rate_multiplier ?? 1);
      const nextNovaEst = Number(user?.nova ?? 0) + Number(tier.novaPower);
      const nextBasePower = Math.max(Number(user?.base_mining_power ?? 1000), miningPowerFromNova(nextNovaEst));
      const nextPurchasedEst = Number(user?.purchased_mining_power ?? 0) + Number(tier.novaPower);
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
      const nextDailyHashes = MINING.hashesPerDay(
        { basePower: nextBasePower, purchasedPower: nextPurchasedEst, bonusPower: Number(user?.bonus_mining_power ?? 0) },
        mult,
        swapRate,
        tierList.length > 0 ? tierList : undefined
      );

      const { data: confirmed, error: confErr } = await supabaseAdmin.rpc("atomic_confirm_shop_purchase", {
        p_purchase_id: purchase.id,
        p_admin_id: null,
        p_verification_status: "verified",
        p_note: verification.note,
        p_base_power: nextBasePower,
        p_daily_rate: nextDailyHashes,
      });

      if (!confErr && confirmed && confirmed[0]) {
        finalStatus = "confirmed";
        await recordLedger({
          userId,
          asset: "NOVA",
          amount: Number(tier.novaPower),
          balanceAfter: Number(confirmed[0].new_nova),
          txType: "shop_purchase",
          referenceType: "shop_purchase",
          referenceId: purchase.id,
          idempotencyKey: `purchase:${purchase.id}`,
          description: `Verified purchase: ${tier.label}`,
        });
        await recordActivity(userId, "buy", { label: tier.label, ton: tier.priceTon });
        const tmpl = MESSAGE_TEMPLATES.shopPurchaseConfirmed(tier.label, Number(tier.novaPower));
        notifyUser({
          userId,
          category: "payment",
          title: tmpl.title,
          body: tmpl.body,
          metadata: { purchaseId: purchase.id, tierId: tier.id, status: "confirmed" },
          dedupeKey: `purchase_confirmed:${purchase.id}`,
        }).catch(() => {});
      }
    } else if (finalStatus === "pending") {
      const tmpl = MESSAGE_TEMPLATES.shopPurchaseSubmitted(tier.label, Number(tier.priceTon));
      notifyUser({
        userId,
        category: "payment",
        title: tmpl.title,
        body: tmpl.body,
        metadata: { purchaseId: purchase.id, tierId: tier.id, status: "pending" },
        dedupeKey: `purchase_pending:${purchase.id}`,
      }).catch(() => {});
    }

    res.json({
      purchaseId: purchase.id,
      status: finalStatus,
      verificationStatus: purchase.verification_status,
      note: purchase.verification_note,
    });
  } catch (err) {
    next(err);
  }
});
