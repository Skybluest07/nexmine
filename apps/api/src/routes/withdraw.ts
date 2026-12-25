import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { WITHDRAW } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { checkIdempotency, recordLedger, storeIdempotency } from "../services/ledger.js";
import { MESSAGE_TEMPLATES, notifyUser } from "../services/notifications.js";

export const withdrawRouter = Router();

const Body = z.object({
  amount: z.number().positive().finite(),
  walletAddress: z.string().trim().min(10).max(120),
});

withdrawRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const idemKey = (req.headers["x-idempotency-key"] as string | undefined) || undefined;

    const cached = await checkIdempotency(idemKey, userId, "withdraw");
    if (cached) return res.status(cached.statusCode).json(cached.body);

    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }
    if (cfg.withdrawals_enabled === false) {
      return res.status(403).json({ error: "Withdrawals are temporarily paused." });
    }

    const { amount, walletAddress } = Body.parse(req.body);

    if (!/^(UQ|EQ|kQ|0Q)[A-Za-z0-9_-]{30,80}$/.test(walletAddress) && !/^0:[a-fA-F0-9]{64}$/.test(walletAddress)) {
      return res.status(400).json({ error: "Please provide a valid TON wallet address (UQ..., EQ..., or raw format)." });
    }

    const minWithdraw = Number(cfg.min_withdraw_ton ?? WITHDRAW.MIN_TON);
    const requiredRefs = Number(cfg.withdraw_required_refs ?? WITHDRAW.REQUIRED_ACTIVE_REFERRALS);

    if (amount < minWithdraw) {
      return res.status(400).json({ error: `Minimum withdrawal is ${minWithdraw} TON` });
    }

    const { data: activeRefs, error: refsErr } = await supabaseAdmin
      .from("referrals")
      .select("id, flagged_abuse")
      .eq("referrer_id", userId)
      .eq("status", "active");
    if (refsErr) throw refsErr;

    const qualified = (activeRefs ?? []).filter((r: any) => !r.flagged_abuse).length;

    if (qualified < requiredRefs) {
      return res.status(403).json({
        error: `You need ${requiredRefs} active referrals to withdraw.`,
        required: requiredRefs,
        current: qualified,
      });
    }

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_request_withdrawal", {
      p_user_id: userId,
      p_amount: amount,
      p_wallet: walletAddress,
      p_idem: idemKey ?? null,
    });

    if (rpcErr || !rpcRes || !rpcRes[0]) {
      return res.status(400).json({ error: rpcErr?.message ?? "Insufficient TON balance" });
    }

    const withdrawalId = rpcRes[0].withdrawal_id;
    const newTonBalance = Number(rpcRes[0].new_ton);

    await recordLedger({
      userId,
      asset: "TON",
      amount: -amount,
      balanceAfter: newTonBalance,
      txType: "withdraw_debit",
      referenceType: "withdrawal",
      referenceId: withdrawalId,
      idempotencyKey: idemKey ? `withdraw:${idemKey}` : undefined,
      description: `Withdrawal request to ${walletAddress.slice(0, 8)}…`,
    });

    const body = {
      withdrawalId,
      status: "pending",
      requestedAt: new Date().toISOString(),
      newTonBalance,
      note: "Manual admin payout review — not automated on-chain.",
    };
    const tmpl = MESSAGE_TEMPLATES.withdrawalPending(amount, walletAddress);
    notifyUser({
      userId,
      category: "payment",
      title: tmpl.title,
      body: tmpl.body,
      metadata: { withdrawalId, amountTon: amount, status: "pending" },
      dedupeKey: `wd_pending:${withdrawalId}`,
    }).catch(() => {});
    await storeIdempotency(idemKey, userId, "withdraw", 200, body);
    res.json(body);
  } catch (err) {
    next(err);
  }
});
