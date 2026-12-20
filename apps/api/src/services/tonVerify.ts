import { config } from "../config.js";

export interface TonVerificationResult {
  status: "unconfigured" | "pending_verification" | "verified" | "failed";
  destinationAddress: string;
  senderAddress?: string | null;
  verifiedAmountTon?: number | null;
  canonicalTxHash?: string | null;
  note: string;
}

function normalizeHash(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  // Hex hashes compared lowercase; base64/base64url normalized to standard base64 for comparison
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^0x[a-fA-F0-9]{64}$/.test(trimmed)) return trimmed.slice(2).toLowerCase();
  try {
    const std = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const pad = std.length % 4 === 0 ? "" : "=".repeat(4 - (std.length % 4));
    const buf = Buffer.from(std + pad, "base64");
    if (buf.length === 32) return buf.toString("hex");
  } catch {
    // ignore
  }
  return trimmed.toLowerCase();
}

function normalizeTonAddressCompare(addr: string): string {
  return String(addr ?? "")
    .trim()
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .toLowerCase();
}

function isTxSuccessful(tx: any): boolean {
  if (!tx || typeof tx !== "object") return false;
  if (tx.aborted === true) return false;
  if (tx?.in_msg?.bounced === true) return false;
  const desc = tx?.description;
  if (desc && typeof desc === "object") {
    if (desc.aborted === true) return false;
    if (desc.compute_ph && desc.compute_ph.success === false) return false;
    if (desc.action && desc.action.success === false) return false;
  }
  return true;
}

function decodeInMsgComment(inMsg: any): string {
  if (typeof inMsg?.message === "string" && inMsg.message.length > 0) {
    return inMsg.message;
  }
  // TON Center v2 sometimes returns msg_data with @type "msg.dataText" and base64 "text"
  const b64Text = inMsg?.msg_data?.text;
  if (typeof b64Text === "string" && b64Text.length > 0) {
    try {
      return Buffer.from(b64Text, "base64").toString("utf8");
    } catch {
      return "";
    }
  }
  return "";
}

/**
 * Verifies an incoming TON payment against the TON Center v2 API.
 * Security guarantees:
 *  - NEVER verifies based on comment alone (prevents replay under forged txHash strings).
 *  - Rejects aborted, failed, or bounced transactions.
 *  - Validates recipient, exact minimum amount, and canonical tx identity.
 *  - Paginates up to 4 pages (200 transactions) via (lt, hash) cursors.
 */
export async function verifyTonIncomingPayment(params: {
  txHash: string;
  expectedAmountTon: number;
  expectedComment?: string;
  fetchImpl?: typeof fetch;
  walletAddressOverride?: string;
  apiUrlOverride?: string;
}): Promise<TonVerificationResult> {
  const wallet = (params.walletAddressOverride ?? config.ton.walletAddress ?? "").trim();
  if (!wallet) {
    return {
      status: "unconfigured",
      destinationAddress: "",
      note: "TON_WALLET_ADDRESS is not configured on the server; manual admin review required.",
    };
  }

  const submitted = params.txHash.trim();
  if (!submitted || submitted.length < 10) {
    return {
      status: "failed",
      destinationAddress: wallet,
      note: "Invalid transaction reference.",
    };
  }

  const apiBase = (params.apiUrlOverride ?? config.ton.toncenterApiUrl).replace(/\/$/, "");
  const headers: Record<string, string> = { Accept: "application/json" };
  if (config.ton.toncenterApiKey) {
    headers["X-API-Key"] = config.ton.toncenterApiKey;
  }
  const doFetch = params.fetchImpl ?? fetch;

  const expectedNanotons = BigInt(Math.round(Number(params.expectedAmountTon) * 1_000_000_000));
  const normSubmitted = normalizeHash(submitted);
  const normWallet = normalizeTonAddressCompare(wallet);

  try {
    let cursorLt: string | null = null;
    let cursorHash: string | null = null;

    for (let page = 0; page < 4; page++) {
      let url = `${apiBase}/getTransactions?address=${encodeURIComponent(wallet)}&limit=50`;
      if (cursorLt && cursorHash) {
        url += `&lt=${encodeURIComponent(cursorLt)}&hash=${encodeURIComponent(cursorHash)}`;
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 8000);
      const resp = await doFetch(url, { headers, signal: controller.signal });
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

      if (json.result.length === 0) break;

      for (const tx of json.result) {
        const txIdHash = String(tx?.transaction_id?.hash ?? "").trim();
        const inMsg = tx?.in_msg;
        if (!inMsg) continue;

        const normTxId = normalizeHash(txIdHash);
        const normBodyHash = normalizeHash(String(inMsg?.body_hash ?? ""));
        const commentText = decodeInMsgComment(inMsg);

        const isCanonicalTxMatch = Boolean(normTxId && normTxId === normSubmitted);
        const isBodyHashMatch = Boolean(normBodyHash && normBodyHash === normSubmitted);
        const hasExpectedComment =
          !params.expectedComment || commentText === params.expectedComment || commentText.includes(params.expectedComment);

        // STRICT: Must match canonical tx hash OR (body hash AND expected order comment).
        // Comment-only matches are NEVER accepted because an attacker could submit a bogus txHash string.
        if (!isCanonicalTxMatch && !(isBodyHashMatch && params.expectedComment && hasExpectedComment)) {
          continue;
        }

        const canonicalTxHash = normTxId || txIdHash;
        const dest = String(inMsg?.destination ?? "").trim();
        const sender = String(inMsg?.source ?? "").trim();

        // Must be an incoming transfer (must have a sender and non-zero value)
        if (!sender) {
          return {
            status: "failed",
            destinationAddress: dest || wallet,
            canonicalTxHash,
            note: "Matched transaction is not an incoming user transfer.",
          };
        }

        // Verify recipient when TON Center reports destination
        if (dest && normalizeTonAddressCompare(dest) !== normWallet) {
          // Friendly bounceable/non-bounceable prefixes differ (EQ vs UQ) for the exact same account bytes;
          // compare payload substring after the 2-char tag if both are friendly format.
          const destBody = dest.length > 4 && /^(UQ|EQ|kQ|0Q)/.test(dest) ? normalizeTonAddressCompare(dest.slice(2)) : "";
          const walletBody = wallet.length > 4 && /^(UQ|EQ|kQ|0Q)/.test(wallet) ? normalizeTonAddressCompare(wallet.slice(2)) : "";
          const sameFriendlyBody = destBody && walletBody && destBody.slice(0, 44) === walletBody.slice(0, 44);
          if (!sameFriendlyBody) {
            return {
              status: "failed",
              destinationAddress: dest,
              senderAddress: sender,
              canonicalTxHash,
              note: "Payment destination does not match the platform TON wallet.",
            };
          }
        }

        // Reject failed, aborted, or bounced transactions
        if (!isTxSuccessful(tx)) {
          return {
            status: "failed",
            destinationAddress: dest || wallet,
            senderAddress: sender,
            canonicalTxHash,
            note: "Transaction failed, aborted, or bounced on-chain.",
          };
        }

        // If comment is expected and present on a canonical match, ensure it matches this order
        if (params.expectedComment && !hasExpectedComment) {
          return {
            status: "failed",
            destinationAddress: dest || wallet,
            senderAddress: sender,
            canonicalTxHash,
            note: "Transaction comment does not match this user/tier purchase order.",
          };
        }

        let valueNano: bigint;
        try {
          valueNano = BigInt(String(inMsg?.value ?? "0"));
        } catch {
          valueNano = 0n;
        }
        const amountTon = Number(valueNano) / 1_000_000_000;

        if (valueNano < expectedNanotons) {
          return {
            status: "failed",
            destinationAddress: dest || wallet,
            senderAddress: sender,
            verifiedAmountTon: amountTon,
            canonicalTxHash,
            note: `Received ${amountTon} TON, which is below required ${params.expectedAmountTon} TON.`,
          };
        }

        return {
          status: "verified",
          destinationAddress: dest || wallet,
          senderAddress: sender,
          verifiedAmountTon: amountTon,
          canonicalTxHash,
          note: `Verified on TON Center (${amountTon} TON received).`,
        };
      }

      if (json.result.length < 50) break;
      const last = json.result[json.result.length - 1];
      const nextLt = last?.transaction_id?.lt ? String(last.transaction_id.lt) : "";
      const nextHash = last?.transaction_id?.hash ? String(last.transaction_id.hash) : "";
      if (!nextLt || !nextHash || (nextLt === cursorLt && nextHash === cursorHash)) break;
      cursorLt = nextLt;
      cursorHash = nextHash;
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
