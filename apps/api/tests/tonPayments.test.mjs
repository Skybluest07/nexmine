import { describe, it } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function makeFriendlyTon(crc16Ccitt, tag, wc, hexHash) {
  const payload = Buffer.alloc(34);
  payload[0] = tag;
  payload.writeInt8(wc, 1);
  Buffer.from(hexHash, "hex").copy(payload, 2);
  const crc = crc16Ccitt(payload);
  const full = Buffer.alloc(36);
  payload.copy(full, 0);
  full.writeUInt16BE(crc, 34);
  return full.toString("base64url");
}

function makeTx({ hash, lt, utime, sender, destination, valueNano, comment, aborted = false, bounced = false, computeSuccess = true, actionSuccess = true }) {
  return {
    transaction_id: { hash, lt: String(lt) },
    utime,
    aborted,
    description: {
      aborted,
      compute_ph: { success: computeSuccess },
      action: { success: actionSuccess },
    },
    in_msg: {
      source: sender,
      destination,
      value: String(valueNano),
      message: comment,
      bounced,
    },
  };
}

describe("Automatic TON payment detection & fulfillment suite", async () => {
  const { supabaseAdmin } = await import("../dist/lib/supabase.js");
  const {
    crc16Ccitt,
    parseCanonicalTonAddress,
    extractOrderReference,
    generatePaymentReference,
    tonToNanotons,
  } = await import("../dist/services/tonVerify.js");
  const { runTonPaymentSyncCycle, getTonMonitorHealth } = await import("../dist/services/tonMonitor.js");
  const { MESSAGE_TEMPLATES } = await import("../dist/services/notifications.js");
  const { MINING, SHOP } = await import("@novamine/shared");

  const walletHex = "aa".repeat(32);
  const walletUQ = makeFriendlyTon(crc16Ccitt, 0x51, 0, walletHex);
  const walletEQ = makeFriendlyTon(crc16Ccitt, 0x11, 0, walletHex);
  const wrongDest = makeFriendlyTon(crc16Ccitt, 0x51, 0, "bb".repeat(32));
  const senderAddr = makeFriendlyTon(crc16Ccitt, 0x51, 0, "cc".repeat(32));
  const tier = SHOP.TIERS[0];

  async function seedBuyer(tgId) {
    const { data: u, error } = await supabaseAdmin
      .from("users")
      .insert({
        telegram_id: tgId,
        username: `ton_buyer_${tgId}`,
        first_name: "Ton",
        nova: 5000,
        base_mining_power: 1000,
        purchased_mining_power: 0,
        bonus_mining_power: 0,
        mining_power: 1000,
        daily_rate: 0.00036,
        status: "active",
      })
      .select("*")
      .single();
    if (error) throw error;
    return u;
  }

  async function seedOrder(userId, overrides = {}) {
    const ref = overrides.payment_reference ?? generatePaymentReference();
    const expiresAt = overrides.expires_at ?? new Date(Date.now() + 30 * 60_000).toISOString();
    const { data: o, error } = await supabaseAdmin
      .from("shop_purchases")
      .insert({
        user_id: userId,
        tier_id: tier.id,
        nova_granted: tier.novaPower,
        ton_paid: tier.priceTon,
        expected_destination: walletUQ,
        expected_amount_nano: tonToNanotons(tier.priceTon).toString(),
        payment_reference: ref,
        expires_at: expiresAt,
        status: "pending",
        payment_status: "waiting_confirmation",
        legacy_manual: false,
        ...overrides,
      })
      .select("*")
      .single();
    if (error) throw error;
    return o;
  }

  async function resetCursor() {
    await supabaseAdmin.from("ton_sync_state").delete().eq("id", "primary");
  }

  it("canonicalizes EQ/UQ/raw TON addresses, rejects corrupted CRC16, and parses strict NXM references", () => {
    assert.equal(parseCanonicalTonAddress(walletUQ), `0:${walletHex}`);
    assert.equal(parseCanonicalTonAddress(walletEQ), `0:${walletHex}`);
    assert.equal(parseCanonicalTonAddress(`0:${walletHex}`), `0:${walletHex}`);

    // Corrupt last char to break CRC16 checksum
    const tampered = walletUQ.slice(0, -1) + (walletUQ.endsWith("A") ? "B" : "A");
    assert.equal(parseCanonicalTonAddress(tampered), null);

    // Reference extraction rules
    const r1 = generatePaymentReference();
    assert.match(r1, /^NXM-[A-F0-9]{16}$/);
    assert.equal(extractOrderReference(r1), r1);
    assert.equal(extractOrderReference(`order ${r1.toLowerCase()}`), r1);
    assert.equal(extractOrderReference("nexmine:old_generic_comment"), null);
    assert.equal(extractOrderReference(`${r1} ${generatePaymentReference()}`), null); // ambiguous
  });

  it("automatically detects valid incoming TON tx, credits atomically, recalculates daily_rate, and deduplicates Upgrade Activated notification", async () => {
    await resetCursor();
    const buyer = await seedBuyer(710001);
    const order = await seedOrder(buyer.id);
    const validHash = "1".repeat(64);
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    const txList = [
      makeTx({
        hash: validHash,
        lt: 5001,
        utime: nowSec - 60,
        sender: senderAddr,
        destination: walletEQ, // EQ bounceable must canonically match UQ wallet
        valueNano: tonToNanotons(tier.priceTon),
        comment: order.payment_reference,
      }),
    ];
    const fakeFetch = async () => ({ ok: true, json: async () => ({ ok: true, result: txList }) });

    const res1 = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
      nowMs,
      ignoreBackoff: true,
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.confirmed, 1);

    // Repeat cycle & replay same tx -> must NEVER double-credit or send duplicate notification
    await resetCursor();
    const res2 = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
      nowMs: nowMs + 10_000,
      ignoreBackoff: true,
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.confirmed, 0);

    const { data: updatedUser } = await supabaseAdmin.from("users").select("*").eq("id", buyer.id).single();
    assert.equal(Number(updatedUser.nova), 5000 + tier.novaPower);
    assert.equal(Number(updatedUser.purchased_mining_power), tier.novaPower);
    const expectedDaily = MINING.hashesPerDay(
      {
        basePower: Number(updatedUser.base_mining_power),
        purchasedPower: tier.novaPower,
        bonusPower: 0,
      },
      1,
      11.5054
    );
    assert.ok(Math.abs(Number(updatedUser.daily_rate) - expectedDaily) < 1e-6);

    const { data: ledgerRows } = await supabaseAdmin
      .from("ledger_transactions")
      .select("*")
      .eq("user_id", buyer.id)
      .eq("tx_type", "shop_purchase");
    assert.equal(ledgerRows.length, 1);

    const { data: notifRows } = await supabaseAdmin
      .from("notifications")
      .select("*")
      .eq("user_id", buyer.id)
      .eq("dedupe_key", `upgrade_activated:${order.id}`);
    assert.equal(notifRows.length, 1);
    const expectedTmpl = MESSAGE_TEMPLATES.upgradeActivated(tier.label, tier.novaPower);
    assert.equal(notifRows[0].title, expectedTmpl.title);
    assert.equal(notifRows[0].body, expectedTmpl.body);
  });

  it("rejects wrong destination, underpayment, missing/wrong comment, bounced/aborted/failed tx, and replay across orders", async () => {
    await resetCursor();
    const buyer = await seedBuyer(710002);
    const oWrongDest = await seedOrder(buyer.id);
    const oUnder = await seedOrder(buyer.id);
    const oBounced = await seedOrder(buyer.id);
    const oAborted = await seedOrder(buyer.id);
    const oReplayA = await seedOrder(buyer.id);
    const oReplayB = await seedOrder(buyer.id);
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);

    const replayHash = "9".repeat(64);
    const txs = [
      makeTx({ hash: "2".repeat(64), lt: 6001, utime: nowSec - 30, sender: senderAddr, destination: wrongDest, valueNano: tonToNanotons(tier.priceTon), comment: oWrongDest.payment_reference }),
      makeTx({ hash: "3".repeat(64), lt: 6002, utime: nowSec - 30, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon) - 1n, comment: oUnder.payment_reference }),
      makeTx({ hash: "4".repeat(64), lt: 6003, utime: nowSec - 30, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: "wrong_ref" }),
      makeTx({ hash: "5".repeat(64), lt: 6004, utime: nowSec - 30, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: oBounced.payment_reference, bounced: true }),
      makeTx({ hash: "6".repeat(64), lt: 6005, utime: nowSec - 30, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: oAborted.payment_reference, actionSuccess: false }),
      makeTx({ hash: replayHash, lt: 6006, utime: nowSec - 30, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: oReplayA.payment_reference }),
    ];

    const res = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => ({ ok: true, json: async () => ({ ok: true, result: txs }) }),
      nowMs,
      ignoreBackoff: true,
    });
    assert.equal(res.confirmed, 1); // ONLY oReplayA
    assert.ok(res.rejected >= 4);
    assert.ok(res.unmatched >= 1);

    // Attempt to replay the exact same hash against oReplayB via RPC directly -> MUST fail
    const { error: replayErr } = await supabaseAdmin.rpc("atomic_fulfill_ton_order", {
      p_order_id: oReplayB.id,
      p_chain_tx_hash: replayHash,
      p_amount_nano: tonToNanotons(tier.priceTon).toString(),
      p_verified_amount_ton: tier.priceTon,
    });
    assert.ok(replayErr, "Replay across orders must be rejected");

    // Verify none of the rejected orders were confirmed
    for (const bad of [oWrongDest, oUnder, oBounced, oAborted, oReplayB]) {
      const { data: row } = await supabaseAdmin.from("shop_purchases").select("status").eq("id", bad.id).single();
      assert.notEqual(row.status, "confirmed");
    }
  });

  it("enforces concurrent fulfillment idempotency, expires late orders, and quarantines legacy manual pending rows", async () => {
    await resetCursor();
    const buyer = await seedBuyer(710003);
    const concurrentOrder = await seedOrder(buyer.id);
    const expiredOrder = await seedOrder(buyer.id, {
      expires_at: new Date(Date.now() - 60_000).toISOString(),
    });
    const legacyOrder = await seedOrder(buyer.id, {
      legacy_manual: true,
      payment_status: "legacy_pending",
    });

    const raceHash = "a1".repeat(32);
    const [r1, r2, r3] = await Promise.all([
      supabaseAdmin.rpc("atomic_fulfill_ton_order", {
        p_order_id: concurrentOrder.id,
        p_chain_tx_hash: raceHash,
        p_amount_nano: tonToNanotons(tier.priceTon).toString(),
        p_verified_amount_ton: tier.priceTon,
      }),
      supabaseAdmin.rpc("atomic_fulfill_ton_order", {
        p_order_id: concurrentOrder.id,
        p_chain_tx_hash: raceHash,
        p_amount_nano: tonToNanotons(tier.priceTon).toString(),
        p_verified_amount_ton: tier.priceTon,
      }),
      supabaseAdmin.rpc("atomic_fulfill_ton_order", {
        p_order_id: concurrentOrder.id,
        p_chain_tx_hash: "a2".repeat(32),
        p_amount_nano: tonToNanotons(tier.priceTon).toString(),
        p_verified_amount_ton: tier.priceTon,
      }),
    ]);
    const successes = [r1, r2, r3].filter((r) => !r.error && r.data?.[0]);
    assert.equal(successes.length, 1, "Concurrent fulfillment must credit strictly once");

    // Late payment for expired order & legacy manual purchase must NOT credit
    const nowMs = Date.now();
    const nowSec = Math.floor(nowMs / 1000);
    await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          result: [
            makeTx({ hash: "b1".repeat(32), lt: 7001, utime: nowSec - 10, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: expiredOrder.payment_reference }),
            makeTx({ hash: "b2".repeat(32), lt: 7002, utime: nowSec - 10, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: legacyOrder.payment_reference }),
          ],
        }),
      }),
      nowMs,
      ignoreBackoff: true,
    });

    const { data: expRow } = await supabaseAdmin.from("shop_purchases").select("status").eq("id", expiredOrder.id).single();
    assert.equal(expRow.status, "expired");
    const { data: legRow } = await supabaseAdmin.from("shop_purchases").select("status, legacy_manual, payment_status").eq("id", legacyOrder.id).single();
    assert.equal(legRow.status, "pending");
    assert.equal(legRow.legacy_manual, true);
    assert.equal(legRow.payment_status, "legacy_pending");
  });

  it("handles TON Center HTTP 429 retry-after backoff, timeout errors, finality deferral, and persisted cursor recovery", async () => {
    await resetCursor();
    const nowMs = Date.now();

    // HTTP 429 with Retry-After: 42
    const rlRes = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => ({
        ok: false,
        status: 429,
        headers: { get: (k) => (k.toLowerCase() === "retry-after" ? "42" : null) },
      }),
      nowMs,
      ignoreBackoff: true,
    });
    assert.equal(rlRes.ok, false);
    assert.equal(rlRes.rateLimited, true);
    assert.equal(rlRes.retryAfterSec, 42);

    // Subsequent call before backoff expires must skip cleanly
    const skipped = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => { throw new Error("should not call fetch during backoff"); },
      nowMs: nowMs + 5_000,
    });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, "backoff_active");

    // Timeout handling
    const timeoutRes = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => {
        const err = new Error("aborted");
        err.name = "AbortError";
        throw err;
      },
      nowMs: nowMs + 60_000,
      ignoreBackoff: true,
    });
    assert.equal(timeoutRes.ok, false);
    assert.match(timeoutRes.error, /timeout/i);

    // Persisted cursor recovery + finality deferral
    const buyer = await seedBuyer(710004);
    const order = await seedOrder(buyer.id);
    const nowSec = Math.floor((nowMs + 120_000) / 1000);
    const txHash = "c1".repeat(32);

    // Tx timestamp only 5s old with minFinalitySec=30 -> deferred, cursor does NOT advance past it
    const deferred = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          result: [
            makeTx({ hash: txHash, lt: 9001, utime: nowSec - 5, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: order.payment_reference }),
          ],
        }),
      }),
      nowMs: nowMs + 120_000,
      minFinalitySecOverride: 30,
      ignoreBackoff: true,
    });
    assert.equal(deferred.deferredFinality, 1);
    assert.equal(deferred.confirmed, 0);

    // Once finalized (>30s), next cycle resumes and confirms cleanly and persists cursor
    const confirmed = await runTonPaymentSyncCycle({
      walletAddressOverride: walletUQ,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({
          ok: true,
          result: [
            makeTx({ hash: txHash, lt: 9001, utime: nowSec - 5, sender: senderAddr, destination: walletUQ, valueNano: tonToNanotons(tier.priceTon), comment: order.payment_reference }),
          ],
        }),
      }),
      nowMs: nowMs + 170_000,
      minFinalitySecOverride: 30,
      ignoreBackoff: true,
    });
    assert.equal(confirmed.confirmed, 1);
    assert.equal(confirmed.cursorLt, "9001");

    const health = await getTonMonitorHealth();
    assert.equal(health.lastCursorLt, "9001");
  });

  it("removes all manual tx hash verification UI, state, and API calls from customer web app", () => {
    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    const apiSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/lib/api.js"), "utf8");

    const forbidden = [
      "manualTxByTier",
      "handleManualTxSubmit",
      "Already paid? Submit tx hash manually",
      "TON tx hash",
      "paste your explorer tx hash",
      "buyShopTier",
      "/shop/buy",
    ];
    for (const token of forbidden) {
      assert.ok(!appSrc.includes(token), `App.jsx still contains forbidden manual token: ${token}`);
      assert.ok(!apiSrc.includes(token), `web api.js still contains forbidden manual token: ${token}`);
    }

    assert.ok(appSrc.includes("createShopOrder"), "App.jsx must create server-side order intents");
    assert.ok(appSrc.includes("submitShopOrderBoc"), "App.jsx must notify backend on wallet approval");
    assert.ok(appSrc.includes("getShopOrder"), "App.jsx must auto-poll server order status");
    assert.ok(appSrc.includes("Waiting for TON network confirmation"), "App.jsx must render live payment status steps");
  });
});
