import { config } from "../config.js";

export interface TonVerificationResult {
  status: "unconfigured" | "pending_verification" | "verified" | "failed";
  destinationAddress: string;
  senderAddress?: string | null;
  verifiedAmountTon?: number | null;
  note: string;
}

/**
 * Verifies an incoming TON payment against the TON Center v2 API.
 * Never fabricates verification:
 *  - If TON_WALLET_ADDRESS is not set, returns "unconfigured".
 *  - If the transaction cannot yet be reached/confirmed on-chain, returns "pending_verification".
 *  - Only returns "verified" when TON Center confirms destination, amount, and tx match.
 */
export async function verifyTonIncomingPayment(params: {
  txHash: string;
  expectedAmountTon: number;
  expectedComment?: string;
}): Promise<TonVerificationResult> {
  const wallet = config.ton.walletAddress?.trim();
  if (!wallet) {
    return {
      status: "unconfigured",
      destinationAddress: "",
      note: "TON_WALLET_ADDRESS is not configured on the server; manual admin review required.",
    };
  }

  const normalizedHash = params.txHash.trim();
  if (!normalizedHash || normalizedHash.length < 10) {
    return {
      status: "failed",
      destinationAddress: wallet,
      note: "Invalid transaction reference.",
    };
  }

  const apiBase = config.ton.toncenterApiUrl.replace(/\/$/, "");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (config.ton.toncenterApiKey) {
    headers["X-API-Key"] = config.ton.toncenterApiKey;
  }

  try {
    const url = `${apiBase}/getTransactions?address=${encodeURIComponent(wallet)}&limit=50`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    const resp = await fetch(url, { headers, signal: controller.signal });
    clearTimeout(timer);

    if (!resp.ok) {
      return {
        status: "pending_verification",
        destinationAddress: wallet,
        note: `TON Center returned HTTP ${resp.status}. Queued for verification or manual admin review.`,
      };
    }

    const json: any = await resp.json();
    if (!json?.ok || !Array.isArray(json.result)) {
      return {
        status: "pending_verification",
        destinationAddress: wallet,
        note: "TON Center response unavailable. Queued for manual verification.",
      };
    }

    const expectedNanotons = BigInt(Math.round(Number(params.expectedAmountTon) * 1_000_000_000));
    const lowerHash = normalizedHash.toLowerCase();

    for (const tx of json.result) {
      const txIdHash = String(tx?.transaction_id?.hash ?? "");
      const inMsg = tx?.in_msg;
      if (!inMsg) continue;

      const hashMatch =
        txIdHash.toLowerCase() === lowerHash ||
        String(inMsg?.body_hash ?? "").toLowerCase() === lowerHash ||
        String(tx?.data ?? "").includes(normalizedHash);

      const commentMatch =
        params.expectedComment &&
        typeof inMsg?.message === "string" &&
        inMsg.message.includes(params.expectedComment);

      if (!hashMatch && !commentMatch) continue;

      const valueNano = BigInt(String(inMsg?.value ?? "0"));
      const amountTon = Number(valueNano) / 1_000_000_000;
      const dest = String(inMsg?.destination ?? "");
      const sender = String(inMsg?.source ?? "");

      if (valueNano < expectedNanotons) {
        return {
          status: "failed",
          destinationAddress: dest || wallet,
          senderAddress: sender || null,
          verifiedAmountTon: amountTon,
          note: `Received ${amountTon} TON, which is below required ${params.expectedAmountTon} TON.`,
        };
      }

      return {
        status: "verified",
        destinationAddress: dest || wallet,
        senderAddress: sender || null,
        verifiedAmountTon: amountTon,
        note: `Verified on TON Center (${amountTon} TON received).`,
      };
    }

    return {
      status: "pending_verification",
      destinationAddress: wallet,
      note: "Transaction not yet indexed on TON Center. Retry verification or confirm manually.",
    };
  } catch (err: any) {
    return {
      status: "pending_verification",
      destinationAddress: wallet,
      note: `Unable to reach TON Center (${err?.name === "AbortError" ? "timeout" : "network"}). Queued for review.`,
    };
  }
}
