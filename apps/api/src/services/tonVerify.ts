import crypto from "node:crypto";
import { config } from "../config.js";

export interface TonIncomingTx {
  chainTxHash: string;
  lt: string;
  utime: number;
  senderAddress: string;
  destinationAddress: string;
  canonicalDestination: string | null;
  amountNano: bigint;
  amountTon: number;
  comment: string;
  orderReference: string | null;
  successful: boolean;
  bounced: boolean;
  aborted: boolean;
  raw: any;
}

export interface TonTransactionsPageResult {
  ok: boolean;
  transactions: TonIncomingTx[];
  nextCursorLt: string | null;
  nextCursorHash: string | null;
  reachedEnd: boolean;
  error?: string;
  rateLimited?: boolean;
  retryAfterSec?: number;
  httpStatus?: number;
}

export interface TonVerificationResult {
  status: "unconfigured" | "pending_verification" | "verified" | "failed";
  destinationAddress: string;
  senderAddress?: string | null;
  verifiedAmountTon?: number | null;
  canonicalTxHash?: string | null;
  note: string;
}

/** Strict payment reference pattern: unpredictable crypto-random NXM-<16 HEX> token. */
export const ORDER_REF_REGEX = /\b(NXM-[A-F0-9]{16})\b/i;

export function generatePaymentReference(): string {
  return `NXM-${crypto.randomBytes(8).toString("hex").toUpperCase()}`;
}

export function sha256Hex(value: string): string {
  return crypto.createHash("sha256").update(String(value ?? ""), "utf8").digest("hex");
}

export function normalizeTxHash(value: string): string {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return "";
  if (/^[a-fA-F0-9]{64}$/.test(trimmed)) return trimmed.toLowerCase();
  if (/^0x[a-fA-F0-9]{64}$/.test(trimmed)) return trimmed.slice(2).toLowerCase();
  try {
    const std = trimmed.replace(/-/g, "+").replace(/_/g, "/");
    const pad = std.length % 4 === 0 ? "" : "=".repeat(4 - (std.length % 4));
    const buf = Buffer.from(std + pad, "base64");
    if (buf.length === 32) return buf.toString("hex");
  } catch {
    // fallback below
  }
  return trimmed.toLowerCase();
}

/** Exact decimal TON string/number to bigint nanotons without floating-point drift. */
export function tonToNanotons(amountTon: number | string): bigint {
  const raw = typeof amountTon === "number" ? amountTon.toFixed(9) : String(amountTon ?? "").trim();
  if (!/^\d+(\.\d+)?$/.test(raw)) return 0n;
  const [whole, frac = ""] = raw.split(".");
  const paddedFrac = (frac + "000000000").slice(0, 9);
  return BigInt(whole) * 1_000_000_000n + BigInt(paddedFrac);
}

export function nanotonsToTon(nano: bigint): number {
  const whole = nano / 1_000_000_000n;
  const rem = nano % 1_000_000_000n;
  return Number(`${whole}.${rem.toString().padStart(9, "0")}`);
}

/** Standard XMODEM / CCITT CRC16 used by TON user-friendly addresses. */
export function crc16Ccitt(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i] << 8;
    for (let j = 0; j < 8; j++) {
      if (crc & 0x8000) crc = ((crc << 1) ^ 0x1021) & 0xffff;
      else crc = (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Decodes ANY valid TON address format (raw `0:hex`, bounceable `EQ`, non-bounceable `UQ`,
 * testnet `kQ`/`0Q`) into canonical `<workchain>:<64-char-lowercase-hex>` account identity.
 * Validates the CRC16-CCITT checksum on friendly addresses.
 */
export function parseCanonicalTonAddress(addr: string | null | undefined): string | null {
  const trimmed = String(addr ?? "").trim();
  if (!trimmed) return null;

  // Raw format: workchain:64-hex
  const rawMatch = /^(-?\d+):([a-fA-F0-9]{64})$/.exec(trimmed);
  if (rawMatch) {
    const wc = Number(rawMatch[1]);
    if (!Number.isInteger(wc) || wc < -128 || wc > 127) return null;
    return `${wc}:${rawMatch[2].toLowerCase()}`;
  }

  // Friendly base64 / base64url (48 chars => 36 bytes)
  const b64 = trimmed.replace(/-/g, "+").replace(/_/g, "/");
  if (!/^[A-Za-z0-9+/]{48}$/.test(b64)) return null;
  let buf: Buffer;
  try {
    buf = Buffer.from(b64, "base64");
  } catch {
    return null;
  }
  if (buf.length !== 36) return null;

  const expectedCrc = crc16Ccitt(buf.subarray(0, 34));
  const actualCrc = buf.readUInt16BE(34);
  if (expectedCrc !== actualCrc) return null;

  const tag = buf[0];
  // Valid base tags: 0x11 bounceable, 0x51 non-bounceable (optionally + 0x80 testnet bit)
  const baseTag = tag & 0x7f;
  if (baseTag !== 0x11 && baseTag !== 0x51) return null;

  const workchain = buf.readInt8(1);
  const hashHex = buf.subarray(2, 34).toString("hex");
  return `${workchain}:${hashHex}`;
}

export function isSameTonAccount(a: string | null | undefined, b: string | null | undefined): boolean {
  const ca = parseCanonicalTonAddress(a);
  const cb = parseCanonicalTonAddress(b);
  if (!ca || !cb) return false;
  return ca === cb;
}

export function isTxSuccessful(tx: any): boolean {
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

export function decodeInMsgComment(inMsg: any): string {
  if (typeof inMsg?.message === "string" && inMsg.message.length > 0) {
    return inMsg.message;
  }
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
 * Extracts a unique NEXMINE order reference from an incoming tx comment.
 * Refuses ambiguous messages containing more than one distinct NXM- reference.
 */
export function extractOrderReference(comment: string | null | undefined): string | null {
  const text = String(comment ?? "").trim();
  if (!text) return null;
  const matches = text.match(/NXM-[A-F0-9]{16}/gi);
  if (!matches || matches.length === 0) return null;
  const unique = new Set(matches.map((m) => m.toUpperCase()));
  if (unique.size !== 1) return null;
  return [...unique][0];
}

function parseRetryAfterHeader(value: string | null): number {
  if (!value) return 15;
  const sec = Number(value.trim());
  if (Number.isFinite(sec) && sec > 0) return Math.min(300, Math.ceil(sec));
  const asDate = Date.parse(value);
  if (Number.isFinite(asDate)) {
    const diff = Math.ceil((asDate - Date.now()) / 1000);
    if (diff > 0) return Math.min(300, diff);
  }
  return 15;
}

export function parseTonCenterTransaction(tx: any): TonIncomingTx | null {
  const rawHash = String(tx?.transaction_id?.hash ?? "").trim();
  const chainTxHash = normalizeTxHash(rawHash);
  const lt = String(tx?.transaction_id?.lt ?? "").trim();
  if (!chainTxHash || !lt) return null;

  const inMsg = tx?.in_msg ?? {};
  const senderAddress = String(inMsg?.source ?? "").trim();
  const destinationAddress = String(inMsg?.destination ?? "").trim();
  const canonicalDestination = parseCanonicalTonAddress(destinationAddress);
  const comment = decodeInMsgComment(inMsg);
  const orderReference = extractOrderReference(comment);
  const bounced = Boolean(inMsg?.bounced);
  const aborted = Boolean(tx?.aborted === true || tx?.description?.aborted === true);
  const successful = isTxSuccessful(tx);

  let amountNano = 0n;
  try {
    amountNano = BigInt(String(inMsg?.value ?? "0"));
    if (amountNano < 0n) amountNano = 0n;
  } catch {
    amountNano = 0n;
  }

  const utime = Number(tx?.utime ?? 0);

  return {
    chainTxHash,
    lt,
    utime: Number.isFinite(utime) && utime > 0 ? Math.floor(utime) : 0,
    senderAddress,
    destinationAddress,
    canonicalDestination,
    amountNano,
    amountTon: nanotonsToTon(amountNano),
    comment,
    orderReference,
    successful,
    bounced,
    aborted,
    raw: tx,
  };
}

/**
 * Fetches one cursor-paginated page of incoming transactions from TON Center v2.
 * Handles timeouts, HTTP 429 Retry-After headers, and malformed responses cleanly.
 */
export async function fetchTonTransactionsPage(params: {
  walletAddress: string;
  limit?: number;
  cursorLt?: string | null;
  cursorHash?: string | null;
  apiUrlOverride?: string;
  apiKeyOverride?: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): Promise<TonTransactionsPageResult> {
  const wallet = params.walletAddress.trim();
  const limit = Math.min(100, Math.max(1, params.limit ?? 50));
  const apiBase = (params.apiUrlOverride ?? config.ton.toncenterApiUrl).replace(/\/$/, "");
  const apiKey = (params.apiKeyOverride ?? config.ton.toncenterApiKey ?? "").trim();
  const headers: Record<string, string> = { Accept: "application/json" };
  if (apiKey) headers["X-API-Key"] = apiKey;

  let url = `${apiBase}/getTransactions?address=${encodeURIComponent(wallet)}&limit=${limit}`;
  if (params.cursorLt && params.cursorHash) {
    url += `&lt=${encodeURIComponent(params.cursorLt)}&hash=${encodeURIComponent(params.cursorHash)}`;
  }

  const doFetch = params.fetchImpl ?? fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), params.timeoutMs ?? 10_000);

  try {
    const resp = await doFetch(url, { headers, signal: controller.signal });
    clearTimeout(timer);

    if (resp.status === 429) {
      const retryAfterSec = parseRetryAfterHeader(resp.headers?.get?.("retry-after") ?? null);
      return {
        ok: false,
        transactions: [],
        nextCursorLt: null,
        nextCursorHash: null,
        reachedEnd: false,
        rateLimited: true,
        retryAfterSec,
        httpStatus: 429,
        error: `TON Center rate limit (429); retry after ${retryAfterSec}s`,
      };
    }

    if (!resp.ok) {
      return {
        ok: false,
        transactions: [],
        nextCursorLt: null,
        nextCursorHash: null,
        reachedEnd: false,
        httpStatus: resp.status,
        error: `TON Center HTTP ${resp.status}`,
      };
    }

    const json: any = await resp.json();
    if (!json?.ok || !Array.isArray(json.result)) {
      return {
        ok: false,
        transactions: [],
        nextCursorLt: null,
        nextCursorHash: null,
        reachedEnd: false,
        error: String(json?.error ?? "Malformed TON Center response"),
      };
    }

    const parsed: TonIncomingTx[] = [];
    for (const rawTx of json.result) {
      const tx = parseTonCenterTransaction(rawTx);
      if (tx) parsed.push(tx);
    }

    const reachedEnd = json.result.length < limit;
    const last = json.result[json.result.length - 1];
    const nextCursorLt = last?.transaction_id?.lt ? String(last.transaction_id.lt) : null;
    const nextCursorHash = last?.transaction_id?.hash ? String(last.transaction_id.hash) : null;

    return {
      ok: true,
      transactions: parsed,
      nextCursorLt,
      nextCursorHash,
      reachedEnd,
    };
  } catch (err: any) {
    clearTimeout(timer);
    const isTimeout = err?.name === "AbortError";
    return {
      ok: false,
      transactions: [],
      nextCursorLt: null,
      nextCursorHash: null,
      reachedEnd: false,
      error: isTimeout ? "TON Center request timeout" : `TON Center network error: ${String(err?.message ?? err)}`,
    };
  }
}

/**
 * Diagnostic read-only lookup for an explicit reference/hash (used strictly by admin recovery inspection).
 * Never credits balances and never accepts comment-only matches.
 */
export async function inspectTonTransactionByHash(params: {
  txHash: string;
  expectedAmountTon: number;
  expectedReference?: string | null;
  walletAddressOverride?: string;
  apiUrlOverride?: string;
  fetchImpl?: typeof fetch;
}): Promise<TonVerificationResult> {
  const wallet = (params.walletAddressOverride ?? config.ton.walletAddress ?? "").trim();
  if (!wallet) {
    return {
      status: "unconfigured",
      destinationAddress: "",
      note: "TON_WALLET_ADDRESS is not configured on the server.",
    };
  }
  const canonicalTarget = parseCanonicalTonAddress(wallet);
  if (!canonicalTarget) {
    return {
      status: "failed",
      destinationAddress: wallet,
      note: "Configured TON_WALLET_ADDRESS is invalid.",
    };
  }
  const targetHash = normalizeTxHash(params.txHash);
  if (!targetHash || targetHash.length < 32) {
    return {
      status: "failed",
      destinationAddress: wallet,
      note: "Invalid transaction hash format.",
    };
  }

  const expectedNano = tonToNanotons(params.expectedAmountTon);
  let cursorLt: string | null = null;
  let cursorHash: string | null = null;

  for (let page = 0; page < 4; page++) {
    const res = await fetchTonTransactionsPage({
      walletAddress: wallet,
      limit: 50,
      cursorLt,
      cursorHash,
      apiUrlOverride: params.apiUrlOverride,
      fetchImpl: params.fetchImpl,
    });
    if (!res.ok) {
      return {
        status: "pending_verification",
        destinationAddress: wallet,
        note: res.error ?? "TON Center unavailable.",
      };
    }
    for (const tx of res.transactions) {
      if (tx.chainTxHash !== targetHash) continue;
      if (!tx.senderAddress) {
        return {
          status: "failed",
          destinationAddress: tx.destinationAddress || wallet,
          canonicalTxHash: tx.chainTxHash,
          note: "Matched transaction is not an incoming user transfer.",
        };
      }
      if (tx.canonicalDestination !== canonicalTarget) {
        return {
          status: "failed",
          destinationAddress: tx.destinationAddress,
          senderAddress: tx.senderAddress,
          canonicalTxHash: tx.chainTxHash,
          note: "Payment destination does not match the platform TON wallet.",
        };
      }
      if (!tx.successful) {
        return {
          status: "failed",
          destinationAddress: tx.destinationAddress || wallet,
          senderAddress: tx.senderAddress,
          canonicalTxHash: tx.chainTxHash,
          note: "Transaction failed, aborted, or bounced on-chain.",
        };
      }
      if (params.expectedReference && tx.orderReference !== params.expectedReference.toUpperCase()) {
        return {
          status: "failed",
          destinationAddress: tx.destinationAddress || wallet,
          senderAddress: tx.senderAddress,
          canonicalTxHash: tx.chainTxHash,
          note: "Transaction comment reference does not match this order.",
        };
      }
      if (tx.amountNano < expectedNano) {
        return {
          status: "failed",
          destinationAddress: tx.destinationAddress || wallet,
          senderAddress: tx.senderAddress,
          verifiedAmountTon: tx.amountTon,
          canonicalTxHash: tx.chainTxHash,
          note: `Received ${tx.amountTon} TON, below required ${params.expectedAmountTon} TON.`,
        };
      }
      return {
        status: "verified",
        destinationAddress: tx.destinationAddress || wallet,
        senderAddress: tx.senderAddress,
        verifiedAmountTon: tx.amountTon,
        canonicalTxHash: tx.chainTxHash,
        note: `Verified on TON Center (${tx.amountTon} TON received).`,
      };
    }
    if (res.reachedEnd || !res.nextCursorLt || !res.nextCursorHash) break;
    cursorLt = res.nextCursorLt;
    cursorHash = res.nextCursorHash;
  }

  return {
    status: "pending_verification",
    destinationAddress: wallet,
    note: "Transaction not found in recent TON Center history.",
  };
}
