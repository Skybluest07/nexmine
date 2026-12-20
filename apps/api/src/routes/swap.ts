import { Router } from "express";
import { z } from "zod";
import { requireAuth } from "../middleware/auth.js";
import { supabaseAdmin } from "../lib/supabase.js";
import { SWAP } from "@novamine/shared";
import { getPlatformConfig } from "../services/configService.js";
import { checkIdempotency, recordActivity, recordLedger, storeIdempotency } from "../services/ledger.js";

export const swapRouter = Router();

const Body = z.object({
  hashes: z.number().positive().finite(),
});

swapRouter.post("/", requireAuth, async (req, res, next) => {
  try {
    const userId = (req as any).auth!.sub;
    const idemKey = req.headers["x-idempotency-key"] as string | undefined;

    const cached = await checkIdempotency(idemKey, userId, "swap");
    if (cached) return res.status(cached.statusCode).json(cached.body);

    const cfg = await getPlatformConfig();
    if (cfg.maintenance_mode) {
      return res.status(503).json({ error: cfg.maintenance_message || "Platform under maintenance." });
    }
    if (cfg.swap_enabled === false) {
      return res.status(403).json({ error: "Swaps are currently paused." });
    }

    const { hashes } = Body.parse(req.body);
    const rate = Number(cfg.swap_hash_to_ton_rate ?? SWAP.HASH_TO_TON_RATE);

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_swap_hashes_to_ton", {
      p_user_id: userId,
      p_hashes: hashes,
      p_rate: rate,
    });

    if (rpcErr || !rpcRes || !rpcRes[0]) {
      return res.status(400).json({ error: rpcErr?.message ?? "Insufficient hashes for swap" });
    }

    const result = rpcRes[0];
    const newHashes = Number(result.new_hashes);
    const newTon = Number(result.new_ton);
    const tonOut = Number(result.ton_out);

    await Promise.all([
      recordLedger({
        userId,
        asset: "HASHES",
        amount: -hashes,
        balanceAfter: newHashes,
        txType: "swap_debit",
        description: `Swapped ${hashes} Hashes to TON`,
        metadata: { rate, tonOut },
      }),
      recordLedger({
        userId,
        asset: "TON",
        amount: tonOut,
        balanceAfter: newTon,
        txType: "swap_credit",
        description: `Received ${tonOut} TON from swap`,
        metadata: { rate, hashes },
      }),
      recordActivity(userId, "swap", { hashes, ton: tonOut }),
    ]);

    const body = {
      hashesSwapped: hashes,
      tonReceived: tonOut,
      rate,
      hashes: newHashes,
      tonBalance: newTon,
    };
    await storeIdempotency(idemKey, userId, "swap", 200, body);
    res.json(body);
  } catch (err) {
    next(err);
  }
});
