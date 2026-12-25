import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3098;
const BOOTSTRAP_PORT = 3096;
const BASE = `http://127.0.0.1:${PORT}`;
const BOOTSTRAP_BASE = `http://127.0.0.1:${BOOTSTRAP_PORT}`;
const TEST_AD_SECRET = "test-ad-postback-secret-0123456789";
const TEST_BOOTSTRAP_SECRET = "test-owner-bootstrap-secret-987654";

let serverProc;

function makeDevInitData({ id, username, first_name = "Test", last_name = "Miner" }) {
  const params = new URLSearchParams({
    user: JSON.stringify({ id, username, first_name, last_name, language_code: "en", is_premium: false }),
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "TEST_QUERY",
    hash: "DEV_NO_HMAC",
  });
  return params.toString();
}

function makeSignedInitData({ id, username, botToken, authDate = Math.floor(Date.now() / 1000) }) {
  const entries = [
    ["auth_date", String(authDate)],
    ["query_id", "SIGNED_QUERY"],
    ["user", JSON.stringify({ id, username, first_name: "Signed", last_name: "User" })],
  ].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto.createHmac("sha256", "WebAppData").update(botToken).digest();
  const hash = crypto.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const params = new URLSearchParams(entries);
  params.set("hash", hash);
  return params.toString();
}

function crc32c(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      const mask = -(crc & 1);
      crc = (crc >>> 1) ^ (0x82f63b78 & mask);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

async function reqAt(base, urlPath, { method = "GET", token, body, headers = {} } = {}) {
  const finalHeaders = { "Content-Type": "application/json", ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${base}${urlPath}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body: json };
}

function req(urlPath, opts) {
  return reqAt(BASE, urlPath, opts);
}

async function waitForHealth(base = BASE, timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`API server at ${base} did not become healthy in time`);
}

describe("NEXMINE API & Owner Console integration tests", () => {
  let referrerToken;
  let referrerId;
  let userToken;
  let userId;
  let adminToken;
  let ownerAdminId;
  let withdrawalId;

  before(async () => {
    const entry = path.resolve(__dirname, "../dist/index.js");
    serverProc = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: "test",
        ALLOW_DEV_AUTH: "true",
        SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        BOT_TOKEN: "",
        TON_WALLET_ADDRESS: "",
        ADMIN_SECRET: "",
        ADMIN_BOOTSTRAP_SECRET: "",
        AD_POSTBACK_SECRET: TEST_AD_SECRET,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHealth(BASE);
  });

  after(() => {
    if (serverProc && !serverProc.killed) serverProc.kill("SIGTERM");
  });

  it("health, shop catalog respond cleanly while public leaderboard & activity are closed for privacy", async () => {
    const health = await req("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.ok, true);
    assert.equal(typeof health.body.commit, "string");
    assert.equal(typeof health.body.webhookConfigured, "boolean");

    const shop = await req("/shop");
    assert.equal(shop.status, 200);
    assert.ok(Array.isArray(shop.body.tiers) && shop.body.tiers.length > 0);
    assert.equal(shop.body.tonVerificationConfigured, false);

    const lb = await req("/leaderboard");
    assert.equal(lb.status, 410);
    assert.equal(lb.body.code, "LEADERBOARD_REMOVED");

    const act = await req("/leaderboard/activity");
    assert.equal(act.status, 410);
    assert.equal(act.body.code, "PUBLIC_ACTIVITY_REMOVED");
  });

  it("registers users with welcome bonus and referral bonus in immutable ledger", async () => {
    const refAuth = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9001001, username: "alice_ref" }) },
    });
    assert.equal(refAuth.status, 200);
    assert.equal(refAuth.body.isNewUser, true);
    referrerToken = refAuth.body.accessToken;
    referrerId = refAuth.body.user.id;

    const bobAuth = await req("/auth/telegram", {
      method: "POST",
      body: {
        initData: makeDevInitData({ id: 9001002, username: "bob_miner" }),
        startParam: "ref_9001001",
      },
    });
    assert.equal(bobAuth.status, 200);
    assert.equal(bobAuth.body.isNewUser, true);
    userToken = bobAuth.body.accessToken;
    userId = bobAuth.body.user.id;

    const txRes = await req("/me/transactions", { token: referrerToken });
    assert.equal(txRes.status, 200);
    const types = txRes.body.transactions.map((t) => t.tx_type);
    assert.ok(types.includes("welcome_bonus"));
    assert.ok(types.includes("referral_bonus"));
  });

  it("regression: Telegram login returns non-empty accessToken and /me accepts Authorization Bearer token", async () => {
    const fs = await import("node:fs");
    const authRes = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9001002, username: "bob_miner" }) },
    });
    assert.equal(authRes.status, 200);
    assert.equal(typeof authRes.body.accessToken, "string");
    assert.ok(authRes.body.accessToken.trim().length > 20);

    // Calling /me without Authorization header must fail with 401 Missing Bearer token
    const missingAuth = await req("/me");
    assert.equal(missingAuth.status, 401);
    assert.match(String(missingAuth.body.error || ""), /Missing Bearer token/i);

    // Calling /me with Authorization: Bearer <accessToken> must succeed with matching user
    const meRes = await req("/me", { token: authRes.body.accessToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.user.telegram_id, 9001002);

    // Customer Mini App must extract accessToken (not bare authRes.token) before calling loadCore()
    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    const authSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/lib/auth.js"), "utf8");
    const apiSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/lib/api.js"), "utf8");
    assert.ok(appSrc.includes("authRes?.accessToken"), "App.jsx must read authRes?.accessToken");
    assert.ok(!appSrc.includes("setApiToken(authRes.token)"), "App.jsx must not pass authRes.token directly to setApiToken");
    assert.ok(
      appSrc.indexOf("setApiToken(token)") < appSrc.indexOf("loadCore()"),
      "App.jsx must call setApiToken(token) before loadCore()"
    );
    assert.ok(authSrc.includes("result?.accessToken"), "auth.js must validate result?.accessToken");
    assert.ok(apiSrc.includes("`Bearer ${accessToken}`"), "api.js must attach Authorization: Bearer <token>");
  });

  it("enforces mining session lifecycle including concurrent start race guard", async () => {
    const [startA, startB] = await Promise.all([
      req("/mining/start", { method: "POST", token: userToken }),
      req("/mining/start", { method: "POST", token: userToken }),
    ]);
    assert.deepEqual([startA.status, startB.status].sort(), [200, 409]);

    const winner = startA.status === 200 ? startA : startB;
    assert.ok(winner.body.sessionId);

    const earlyClaim = await req("/mining/claim", { method: "POST", token: userToken });
    assert.equal(earlyClaim.status, 425);
  });

  it("enforces task duplicate guard, streak day check, and concurrent daily dice limit", async () => {
    const tasksList = await req("/tasks", { token: userToken });
    assert.equal(tasksList.status, 200);
    assert.ok(tasksList.body.tasks.length > 0);
    const firstTaskId = tasksList.body.tasks[0].id;

    const claim1 = await req(`/tasks/${firstTaskId}/claim`, { method: "POST", token: userToken });
    assert.equal(claim1.status, 200);
    const claim2 = await req(`/tasks/${firstTaskId}/claim`, { method: "POST", token: userToken });
    assert.equal(claim2.status, 409);

    const wrongDay = new Date().getUTCDate() === 1 ? 2 : 1;
    const streakBad = await req(`/me/streak/${wrongDay}/claim`, { method: "POST", token: userToken });
    assert.equal(streakBad.status, 400);

    const today = new Date().getUTCDate();
    const streakOk = await req(`/me/streak/${today}/claim`, { method: "POST", token: userToken });
    assert.equal(streakOk.status, 200);
    const streakDup = await req(`/me/streak/${today}/claim`, { method: "POST", token: userToken });
    assert.equal(streakDup.status, 409);

    // Concurrent dice rolls must grant strictly one reward (200) and reject rivals (429)
    const diceResults = await Promise.all([
      req("/games/dice/roll", { method: "POST", token: userToken }),
      req("/games/dice/roll", { method: "POST", token: userToken }),
      req("/games/dice/roll", { method: "POST", token: userToken }),
    ]);
    assert.deepEqual(
      diceResults.map((r) => r.status).sort(),
      [200, 429, 429]
    );
  });

  it("retires manual POST /shop/buy (410) and enforces server-side wallet check on POST /shop/orders", async () => {
    const shop = await req("/shop");
    const tierId = shop.body.tiers[0].id;
    const txHash = "0xtest_unverified_tx_hash_1234567890abcdef";

    // Manual tx submission must be permanently disabled
    const legacyBuy = await req("/shop/buy", {
      method: "POST",
      token: userToken,
      body: { tierId, txHash },
    });
    assert.equal(legacyBuy.status, 410);

    // Purchase intent creation must refuse when TON_WALLET_ADDRESS is unconfigured
    const orderTry = await req("/shop/orders", {
      method: "POST",
      token: userToken,
      body: { tierId, priceTon: 0.0001 },
    });
    assert.equal(orderTry.status, 503);

    // GET /shop/orders returns authenticated user's order list cleanly
    const ordersList = await req("/shop/orders", { token: userToken });
    assert.equal(ordersList.status, 200);
    assert.ok(Array.isArray(ordersList.body.orders));
  });

  it("validates swap insufficient funds and withdrawal rules", async () => {
    const badSwap = await req("/swap", {
      method: "POST",
      token: userToken,
      body: { hashes: 999999 },
    });
    assert.equal(badSwap.status, 400);

    const badAddr = await req("/withdraw", {
      method: "POST",
      token: userToken,
      body: { amount: 2.0, walletAddress: "not-a-ton-wallet" },
    });
    assert.equal(badAddr.status, 400);

    const tooLow = await req("/withdraw", {
      method: "POST",
      token: userToken,
      body: { amount: 0.5, walletAddress: "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ" },
    });
    assert.equal(tooLow.status, 400);

    const noRefs = await req("/withdraw", {
      method: "POST",
      token: userToken,
      body: { amount: 2.0, walletAddress: "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ" },
    });
    assert.equal(noRefs.status, 403);
  });

  it("secures owner admin console: first-run setup, RBAC, owner protection, audited adjustments, concurrent refund guard", async () => {
    const statusBefore = await req("/api/admin/auth/status");
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.body.initialized, false);
    assert.equal(statusBefore.body.bootstrapRequired, true);
    assert.equal(statusBefore.body.bootstrapConfigured, false);

    // User JWT must NEVER access admin endpoints
    const userOnAdmin = await req("/api/admin/overview", { token: userToken });
    assert.equal(userOnAdmin.status, 401);

    // Concurrent first-run owner setup must allow strictly one winner (201) and reject the rival (409)
    const [setupA, setupB] = await Promise.all([
      req("/api/admin/auth/setup", {
        method: "POST",
        body: { email: "owner@nexmine.test", displayName: "NEXMINE Owner", password: "StrongPassword!1" },
      }),
      req("/api/admin/auth/setup", {
        method: "POST",
        body: { email: "owner@nexmine.test", displayName: "Rival Owner", password: "StrongPassword!9" },
      }),
    ]);
    assert.deepEqual([setupA.status, setupB.status].sort(), [201, 409]);
    const winner = setupA.status === 201 ? setupA : setupB;
    adminToken = winner.body.token;
    ownerAdminId = winner.body.admin.id;
    assert.ok(adminToken);

    // Second setup attempt must be locked out
    const setupAgain = await req("/api/admin/auth/setup", {
      method: "POST",
      body: { email: "attacker@nexmine.test", displayName: "Attacker", password: "StrongPassword!2" },
    });
    assert.equal(setupAgain.status, 409);

    // Owner cannot deactivate their own account
    const selfDisable = await req(`/api/admin/admins/${ownerAdminId}`, {
      method: "PATCH",
      token: adminToken,
      body: { active: false },
    });
    assert.equal(selfDisable.status, 400);

    // Restricted moderator without "settings" permission cannot read GET /api/admin/settings
    const createMod = await req("/api/admin/admins", {
      method: "POST",
      token: adminToken,
      body: {
        email: "mod@nexmine.test",
        displayName: "Limited Mod",
        password: "ModPassword!1",
        role: "moderator",
        permissions: ["overview"],
      },
    });
    assert.equal(createMod.status, 201);
    const modLogin = await req("/api/admin/auth/login", {
      method: "POST",
      body: { email: "mod@nexmine.test", password: "ModPassword!1" },
    });
    assert.equal(modLogin.status, 200);
    const modSettings = await req("/api/admin/settings", { token: modLogin.body.token });
    assert.equal(modSettings.status, 403);

    // Owner settings check exposes env status booleans without secret values
    const ownerSettings = await req("/api/admin/settings", { token: adminToken });
    assert.equal(ownerSettings.status, 200);
    assert.equal(typeof ownerSettings.body.env, "object");
    assert.equal(ownerSettings.body.env.adPostbackConfigured, true);
    assert.ok(!JSON.stringify(ownerSettings.body).includes(TEST_AD_SECRET));

    // Wrong password rejected
    const badLogin = await req("/api/admin/auth/login", {
      method: "POST",
      body: { email: "owner@nexmine.test", password: "WrongPassword" },
    });
    assert.equal(badLogin.status, 401);

    // Overview returns real counts
    const ov = await req("/api/admin/overview", { token: adminToken });
    assert.equal(ov.status, 200);
    assert.equal(ov.body.kpis.totalUsers, 2);

    // Audited balance adjustment: grant HASHES and TON to bob_miner
    const adjH = await req(`/api/admin/users/${userId}/adjust-balance`, {
      method: "POST",
      token: adminToken,
      body: { asset: "HASHES", amount: 50, reason: "Integration test hash credit" },
    });
    assert.equal(adjH.status, 200);

    const adjT = await req(`/api/admin/users/${userId}/adjust-balance`, {
      method: "POST",
      token: adminToken,
      body: { asset: "TON", amount: 5, reason: "Integration test TON credit" },
    });
    assert.equal(adjT.status, 200);

    // Swap now succeeds atomically + idempotency replay returns identical response without double debit
    const idemKey = "test-swap-idem-key-0001";
    const swap1 = await req("/swap", {
      method: "POST",
      token: userToken,
      headers: { "x-idempotency-key": idemKey },
      body: { hashes: 11.5054 },
    });
    assert.equal(swap1.status, 200);
    const swapReplay = await req("/swap", {
      method: "POST",
      token: userToken,
      headers: { "x-idempotency-key": idemKey },
      body: { hashes: 11.5054 },
    });
    assert.equal(swapReplay.status, 200);
    assert.equal(swapReplay.body.tonBalance, swap1.body.tonBalance);

    // Update live settings: lower withdraw_required_refs to 0 so we can test withdrawal + refund cycle
    const patchCfg = await req("/api/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { settings: { withdraw_required_refs: 0, swap_hash_to_ton_rate: 12.5 } },
    });
    assert.equal(patchCfg.status, 200);

    const meRes = await req("/me", { token: userToken });
    assert.equal(meRes.status, 200);
    assert.equal(meRes.body.config.swapHashToTonRate, 12.5);

    // Submit withdrawal and fire TWO concurrent admin reject/refund requests — only one refund may apply
    const wReq = await req("/withdraw", {
      method: "POST",
      token: userToken,
      body: { amount: 2.0, walletAddress: "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ" },
    });
    assert.equal(wReq.status, 200);
    withdrawalId = wReq.body.withdrawalId;
    const afterDebitTon = wReq.body.newTonBalance;

    const [rejA, rejB] = await Promise.all([
      req(`/api/admin/withdrawals/${withdrawalId}`, {
        method: "PATCH",
        token: adminToken,
        body: { action: "reject", notes: "Test rejection refund A" },
      }),
      req(`/api/admin/withdrawals/${withdrawalId}`, {
        method: "PATCH",
        token: adminToken,
        body: { action: "reject", notes: "Test rejection refund B" },
      }),
    ]);
    assert.deepEqual([rejA.status, rejB.status].sort(), [200, 409]);

    const afterRefundMe = await req("/me", { token: userToken });
    assert.equal(afterRefundMe.status, 200);
    assert.ok(Math.abs(Number(afterRefundMe.body.user.ton_balance) - (afterDebitTon + 2.0)) < 1e-6);

    // Suspending a user immediately blocks further authenticated API access
    const susp = await req(`/api/admin/users/${referrerId}/status`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "suspended", reason: "Abuse check" },
    });
    assert.equal(susp.status, 200);
    const blockedMe = await req("/me", { token: referrerToken });
    assert.equal(blockedMe.status, 403);

    // Audit log captured privileged actions
    const logs = await req("/api/admin/audit-logs", { token: adminToken });
    assert.equal(logs.status, 200);
    const actions = logs.body.logs.map((l) => l.action);
    assert.ok(actions.includes("owner_setup_completed"));
    assert.ok(actions.includes("balance_adjusted"));
    assert.ok(actions.includes("withdrawal_reject"));
    assert.ok(actions.includes("user_status_suspended"));
  });

  it("validates separated mining power math and preserves purchased power on base-tier updates", async () => {
    const shared = await import("@novamine/shared");
    const { MINING, SHOP } = shared;
    const tier875 = SHOP.TIERS.find((t) => t.id === "tier_8_75m");
    assert.ok(tier875);

    const baseOnly = MINING.dailyTon({ basePower: 50_000, purchasedPower: 0 });
    const withTier = MINING.dailyTon({ basePower: 50_000, purchasedPower: tier875.novaPower });
    // Shop boost must match its advertised dailyTon (~0.04861), NOT 43.75 TON/day
    const boostDelta = withTier - baseOnly;
    assert.ok(Math.abs(boostDelta - tier875.dailyTon) < 0.002, `expected boost ~${tier875.dailyTon}, got ${boostDelta}`);
    assert.ok(withTier < 0.5, `unexpected inflated dailyTon: ${withTier}`);

    // Routine manual admin confirm endpoint must be permanently retired (410 Gone)
    const manualAdminConfirm = await req("/api/admin/purchases/any-id", {
      method: "PATCH",
      token: adminToken,
      body: { action: "confirm" },
    });
    assert.equal(manualAdminConfirm.status, 410);

    // Admin TON monitor status endpoint must expose worker health & config cleanly
    const monitorRes = await req("/api/admin/ton-monitor/status", { token: adminToken });
    assert.equal(monitorRes.status, 200);
    assert.equal(typeof monitorRes.body.health.status, "string");
    assert.equal(typeof monitorRes.body.health.pendingOrdersCount, "number");

    // Updating base mining power via PATCH /me/mining-power must NOT wipe purchased_mining_power
    // and must ignore any untrusted client-supplied miningPower value.
    const beforePatch = await req("/me", { token: userToken });
    const purchasedPower = Number(beforePatch.body.user.purchased_mining_power);
    const patchPow = await req("/me/mining-power", {
      method: "PATCH",
      token: userToken,
      body: { miningPower: 999_999_999 },
    });
    assert.equal(patchPow.status, 200);
    const meAfterPatch = await req("/me", { token: userToken });
    const baseAfter = Number(meAfterPatch.body.user.base_mining_power);
    const bonusAfter = Number(meAfterPatch.body.user.bonus_mining_power);
    assert.equal(Number(meAfterPatch.body.user.purchased_mining_power), purchasedPower);
    assert.equal(Number(meAfterPatch.body.user.mining_power), baseAfter + purchasedPower + bonusAfter);
    assert.ok(Number(meAfterPatch.body.user.mining_power) < 999_999_999);
  });

  it("enforces concurrent slot spin safety without negative balance", async () => {
    const before = await req("/me", { token: userToken });
    const startNova = Number(before.body.user.nova);
    assert.ok(startNova > 0);

    const spins = await Promise.all([
      req("/games/slots/spin", { method: "POST", token: userToken, body: { bet: 100 } }),
      req("/games/slots/spin", { method: "POST", token: userToken, body: { bet: 100 } }),
      req("/games/slots/spin", { method: "POST", token: userToken, body: { bet: 100 } }),
    ]);
    for (const s of spins) {
      assert.ok([200, 400, 429].includes(s.status), `unexpected spin status ${s.status}`);
    }
    const after = await req("/me", { token: userToken });
    assert.ok(Number(after.body.user.nova) >= 0);
  });

  it("enforces maintenance_mode across customer write routes", async () => {
    const on = await req("/api/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { settings: { maintenance_mode: true, maintenance_message: "Scheduled test downtime" } },
    });
    assert.equal(on.status, 200);

    const streakTry = await req(`/me/streak/${new Date().getUTCDate()}/claim`, { method: "POST", token: userToken });
    assert.equal(streakTry.status, 503);
    const shopTry = await req("/shop/orders", { method: "POST", token: userToken, body: { tierId: "tier_8_75m" } });
    assert.equal(shopTry.status, 503);
    const legacyShopTry = await req("/shop/buy", { method: "POST", token: userToken, body: { tierId: "tier_8_75m", txHash: "0xmaint_test_123456" } });
    assert.equal(legacyShopTry.status, 503);
    const taskTry = await req("/tasks/any/claim", { method: "POST", token: userToken });
    assert.equal(taskTry.status, 503);
    const adTry = await req("/ads/session", { method: "POST", token: userToken, body: { placement: "reward_video" } });
    assert.equal(adTry.status, 503);

    const off = await req("/api/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { settings: { maintenance_mode: false } },
    });
    assert.equal(off.status, 200);
  });

  it("queues Telegram+in-app announcements asynchronously (202) when bot is unconfigured", async () => {
    const ann = await req("/api/admin/announcements", {
      method: "POST",
      token: adminToken,
      body: {
        title: "Welcome to NEXMINE",
        body: "Live announcement test message.",
        audience: "all",
        channel: "both",
        pinned: true,
        sendNow: true,
      },
    });
    assert.equal(ann.status, 202);
    assert.equal(ann.body.delivery.queued, true);
    assert.equal(ann.body.delivery.botActive, false);

    const meRes = await req("/me", { token: userToken });
    assert.ok(meRes.body.announcements.some((a) => a.title === "Welcome to NEXMINE"));
  });

  it("protects /ads/postback with header-only secret and blocks replay & daily cap excess", async () => {
    // Query-string secret must be rejected
    const qsTry = await req(`/ads/postback?secret=${TEST_AD_SECRET}`, {
      method: "POST",
      body: { nonce: "nonexistent" },
    });
    assert.equal(qsTry.status, 401);

    // Enable ad provider for test with dailyCap = 1
    await req("/api/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { settings: { ads_enabled: true, ad_provider: "test_network", ad_reward_nova: 25, ad_daily_cap: 1 } },
    });

    const sess1 = await req("/ads/session", {
      method: "POST",
      token: userToken,
      body: { placement: "reward_video" },
    });
    assert.equal(sess1.status, 200);
    assert.ok(sess1.body.nonce);

    const badSecret = await req("/ads/postback", {
      method: "POST",
      headers: { "x-ad-postback-secret": "wrong" },
      body: { nonce: sess1.body.nonce },
    });
    assert.equal(badSecret.status, 401);

    const okPost = await req("/ads/postback", {
      method: "POST",
      headers: { "x-ad-postback-secret": TEST_AD_SECRET },
      body: { nonce: sess1.body.nonce },
    });
    assert.equal(okPost.status, 200);

    // Replay same nonce must fail with 409
    const replay = await req("/ads/postback", {
      method: "POST",
      headers: { "x-ad-postback-secret": TEST_AD_SECRET },
      body: { nonce: sess1.body.nonce },
    });
    assert.equal(replay.status, 409);

    // Daily cap enforced on next session
    const sess2 = await req("/ads/session", {
      method: "POST",
      token: userToken,
      body: { placement: "reward_video" },
    });
    assert.equal(sess2.status, 429);
  });

  it("reports dbPermissions in /health and isolates user records across accounts", async () => {
    const health = await req("/health");
    assert.equal(health.status, 200);
    assert.equal(health.body.dbPermissions, "memory");

    // Returning user login succeeds without duplicating account or welcome bonus
    const returning = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9001002, username: "bob_miner" }) },
    });
    assert.equal(returning.status, 200);
    assert.equal(returning.body.isNewUser, false);
    assert.equal(returning.body.user.id, userId);

    // User A cannot see User B's referrals or transactions
    const bobRefs = await req("/referrals", { token: userToken });
    assert.equal(bobRefs.status, 200);
    assert.equal(bobRefs.body.total, 0);

    const bobTx = await req("/me/transactions", { token: userToken });
    assert.equal(bobTx.status, 200);
    assert.ok(bobTx.body.transactions.every((t) => !String(t.tx_type).includes("referral_bonus")));

    // Missing Bearer token rejected cleanly on protected endpoints
    const noAuth = await req("/me");
    assert.equal(noAuth.status, 401);
  });

  it("runs referral recalculation cron job and qualifies active referrals", async () => {
    // Lower active-days threshold to 1 (bob_miner already claimed today's streak)
    const cfgRes = await req("/api/admin/settings", {
      method: "PATCH",
      token: adminToken,
      body: { settings: { referral_active_days_required: 1 } },
    });
    assert.equal(cfgRes.status, 200);

    // Non-admin JWT must not trigger referral recalculation
    const userTry = await req("/api/admin/referrals/recalculate", { method: "POST", token: userToken });
    assert.equal(userTry.status, 401);

    // Owner triggers recalculation — verifies referrals + streak_claims access end-to-end
    const recalc = await req("/api/admin/referrals/recalculate", { method: "POST", token: adminToken });
    assert.equal(recalc.status, 200);
    assert.equal(recalc.body.ok, true);
    assert.equal(recalc.body.total, 1);
    assert.equal(recalc.body.updated, 1);

    // Unsuspend alice_ref so we can read her updated referral qualification count
    await req(`/api/admin/users/${referrerId}/status`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "active", reason: "Restore after test" },
    });
    const refList = await req("/referrals", { token: referrerToken });
    assert.equal(refList.status, 200);
    assert.equal(refList.body.qualified, 1);
  });

  it("enforces ADMIN_BOOTSTRAP_SECRET during first-run owner setup", async () => {
    const entry = path.resolve(__dirname, "../dist/index.js");
    const proc = spawn(process.execPath, [entry], {
      env: {
        ...process.env,
        PORT: String(BOOTSTRAP_PORT),
        NODE_ENV: "test",
        ALLOW_DEV_AUTH: "true",
        SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        ADMIN_SECRET: "",
        ADMIN_BOOTSTRAP_SECRET: TEST_BOOTSTRAP_SECRET,
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    try {
      await waitForHealth(BOOTSTRAP_BASE);
      const st = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/status");
      assert.equal(st.status, 200);
      assert.equal(st.body.initialized, false);
      assert.equal(st.body.bootstrapConfigured, true);

      const noSecret = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/setup", {
        method: "POST",
        body: { email: "o@nexmine.test", displayName: "Owner", password: "StrongPassword!1" },
      });
      assert.equal(noSecret.status, 403);

      const badSecret = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/setup", {
        method: "POST",
        body: { email: "o@nexmine.test", displayName: "Owner", password: "StrongPassword!1", bootstrapSecret: "wrong" },
      });
      assert.equal(badSecret.status, 403);

      const shortPass = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/setup", {
        method: "POST",
        body: {
          email: "owner@nexmine.com",
          displayName: "Platform Owner",
          password: "short",
          bootstrapSecret: TEST_BOOTSTRAP_SECRET,
        },
      });
      assert.equal(shortPass.status, 400);

      const okSetup = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/setup", {
        method: "POST",
        body: {
          email: "owner@nexmine.com",
          displayName: "Platform Owner",
          password: "StrongPassword!1",
          bootstrapSecret: TEST_BOOTSTRAP_SECRET,
        },
      });
      assert.equal(okSetup.status, 201);
      assert.ok(okSetup.body.token);
      assert.equal(okSetup.body.admin.email, "owner@nexmine.com");
      assert.equal(okSetup.body.admin.displayName, "Platform Owner");
      assert.equal(okSetup.body.admin.role, "owner");

      // Token returned by setup immediately grants access to protected admin routes
      const autoOverview = await reqAt(BOOTSTRAP_BASE, "/api/admin/overview", {
        token: okSetup.body.token,
      });
      assert.equal(autoOverview.status, 200);

      // Subsequent standard login works with default owner email and password
      const relogin = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/login", {
        method: "POST",
        body: { email: "owner@nexmine.com", password: "StrongPassword!1" },
      });
      assert.equal(relogin.status, 200);
      assert.ok(relogin.body.token);

      // Single-owner lock rejects any subsequent setup attempt
      const locked = await reqAt(BOOTSTRAP_BASE, "/api/admin/auth/setup", {
        method: "POST",
        body: {
          email: "owner2@nexmine.com",
          displayName: "Rival",
          password: "StrongPassword!2",
          bootstrapSecret: TEST_BOOTSTRAP_SECRET,
        },
      });
      assert.equal(locked.status, 409);

      // Verify AuthGate.jsx uses simplified setup payload without exposing bootstrap secrets
      const fs = await import("node:fs");
      const gateSrc = fs.readFileSync(path.resolve(__dirname, "../../admin/src/components/AuthGate.jsx"), "utf8");
      assert.ok(gateSrc.includes('const DEFAULT_OWNER_NAME = "Platform Owner";'));
      assert.ok(gateSrc.includes('const DEFAULT_OWNER_EMAIL = "owner@nexmine.com";'));
      assert.ok(gateSrc.includes("email: DEFAULT_OWNER_EMAIL"));
      assert.ok(gateSrc.includes("displayName: DEFAULT_OWNER_NAME"));
      assert.ok(gateSrc.includes("minLength={isSetup ? 8 : 1}"));
      assert.ok(!gateSrc.includes('id="adm-name"'), "Setup form must not show a display name input");
      assert.ok(!gateSrc.includes("process.env"), "AuthGate must never reference backend env vars");
      assert.ok(!gateSrc.includes("VITE_ADMIN_BOOTSTRAP"), "AuthGate must never read bootstrap secret from client env");
      assert.ok(gateSrc.indexOf("setAdminToken(token)") < gateSrc.indexOf("onAuthenticated(res.admin)"));
    } finally {
      if (!proc.killed) proc.kill("SIGTERM");
    }
  });

  it("verifies TON Center incoming payments strictly (canonical CRC16, rejects comment-only, bounced, wrong recipient, underpay; paginates)", async () => {
    const { inspectTonTransactionByHash, parseCanonicalTonAddress, crc16Ccitt } = await import("../dist/services/tonVerify.js");

    // Helper to encode valid CRC16-verified friendly TON addresses
    function encodeFriendly(tag, wc, hexHash) {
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

    const walletHex = "11".repeat(32);
    const walletUQ = encodeFriendly(0x51, 0, walletHex);
    const walletEQ = encodeFriendly(0x11, 0, walletHex);
    const otherDest = encodeFriendly(0x51, 0, "33".repeat(32));
    const sender = encodeFriendly(0x51, 0, "22".repeat(32));

    assert.equal(parseCanonicalTonAddress(walletUQ), `0:${walletHex}`);
    assert.equal(parseCanonicalTonAddress(walletEQ), `0:${walletHex}`);
    assert.equal(parseCanonicalTonAddress(`0:${walletHex}`), `0:${walletHex}`);

    const ref = "NXM-0123456789ABCDEF";
    const validHash = "a".repeat(64);
    const bouncedHash = "b".repeat(64);
    const underpayHash = "c".repeat(64);
    const wrongDestHash = "d".repeat(64);

    const mockTxPage1 = [
      {
        transaction_id: { hash: bouncedHash, lt: "100" },
        aborted: true,
        in_msg: { source: sender, destination: walletEQ, value: "2000000000", message: ref, bounced: true },
      },
      {
        transaction_id: { hash: underpayHash, lt: "99" },
        in_msg: { source: sender, destination: walletEQ, value: "500000000", message: ref },
      },
      {
        transaction_id: { hash: wrongDestHash, lt: "98" },
        in_msg: { source: sender, destination: otherDest, value: "2000000000", message: ref },
      },
      ...Array.from({ length: 47 }, (_, i) => ({
        transaction_id: { hash: String(i).padStart(64, "0"), lt: String(97 - i) },
        in_msg: { source: sender, destination: walletEQ, value: "100000", message: `filler:${i}` },
      })),
    ];
    const mockTxPage2 = [
      {
        transaction_id: { hash: validHash, lt: "10" },
        in_msg: { source: sender, destination: walletEQ, value: "1500000000", msg_data: { text: Buffer.from(ref, "utf8").toString("base64") } },
      },
    ];

    const fakeFetch = async (url) => {
      const u = String(url);
      const result = u.includes("&lt=51") ? mockTxPage2 : mockTxPage1;
      return { ok: true, json: async () => ({ ok: true, result }) };
    };

    const commentOnly = await inspectTonTransactionByHash({
      txHash: "bogus_client_supplied_hash_value",
      expectedAmountTon: 1.0,
      expectedReference: ref,
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
    });
    assert.notEqual(commentOnly.status, "verified");

    const bounced = await inspectTonTransactionByHash({
      txHash: bouncedHash,
      expectedAmountTon: 1.0,
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
    });
    assert.equal(bounced.status, "failed");

    const underpaid = await inspectTonTransactionByHash({
      txHash: underpayHash,
      expectedAmountTon: 1.0,
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
    });
    assert.equal(underpaid.status, "failed");

    const wrongDest = await inspectTonTransactionByHash({
      txHash: wrongDestHash,
      expectedAmountTon: 1.0,
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
    });
    assert.equal(wrongDest.status, "failed");

    // Found on page 2 via cursor pagination; EQ destination matches UQ config canonically
    const valid = await inspectTonTransactionByHash({
      txHash: validHash,
      expectedAmountTon: 1.5,
      expectedReference: ref,
      walletAddressOverride: walletUQ,
      fetchImpl: fakeFetch,
    });
    assert.equal(valid.status, "verified");
    assert.equal(valid.canonicalTxHash, validHash);
    assert.equal(valid.verifiedAmountTon, 1.5);
  });

  it("encodes valid single-cell TON BOC comment payload with magic header, opcode 0, and CRC32C LE", async () => {
    const { buildTextCommentPayload } = await import("../../../apps/web/src/lib/ton.js");
    const comment = "NEXMINE:test:tier_8_75m";
    const b64 = buildTextCommentPayload(comment);
    const bytes = Buffer.from(b64, "base64");

    // Magic b5ee9c72
    assert.equal(bytes.subarray(0, 4).toString("hex"), "b5ee9c72");
    // CRC32C LE verification
    const body = bytes.subarray(0, bytes.length - 4);
    const expectedCrc = crc32c(body);
    const actualCrc = bytes.readUInt32LE(bytes.length - 4);
    assert.equal(actualCrc, expectedCrc);
    // Contains opcode 0x00000000 followed by UTF-8 comment bytes
    assert.ok(body.includes(Buffer.concat([Buffer.alloc(4), Buffer.from(comment, "utf8")])));
  });

  it("validates real Telegram HMAC initData signatures and rejects tampered/non-hex/expired payloads", async () => {
    const { config } = await import("../dist/config.js");
    const { validateInitData } = await import("../dist/auth/telegram.js");
    const prevAllow = config.allowDevAuth;
    const prevToken = config.bot.token;
    const testBotToken = "123456:TEST_BOT_TOKEN_FOR_HMAC";

    try {
      config.allowDevAuth = false;
      config.bot.token = testBotToken;

      const good = makeSignedInitData({ id: 424242, username: "real_tg", botToken: testBotToken });
      const parsed = validateInitData(good);
      assert.equal(parsed.user.id, 424242);

      // Tampered hash rejected with 401
      const tampered = good.replace(/hash=[a-f0-9]+/, `hash=${"0".repeat(64)}`);
      assert.throws(() => validateInitData(tampered), (err) => err.status === 401);

      // Non-hex same-length hash rejected cleanly with 401 (no RangeError)
      const nonHex = good.replace(/hash=[a-f0-9]+/, `hash=${"z".repeat(64)}`);
      assert.throws(() => validateInitData(nonHex), (err) => err.status === 401);

      // Expired auth_date rejected with 401
      const expired = makeSignedInitData({
        id: 424242,
        username: "real_tg",
        botToken: testBotToken,
        authDate: Math.floor(Date.now() / 1000) - 90_000,
      });
      assert.throws(() => validateInitData(expired), (err) => err.status === 401);
    } finally {
      config.allowDevAuth = prevAllow;
      config.bot.token = prevToken;
    }
  });

  it("fails fast in production when Supabase credentials are missing, placeholders, or publishable keys", async () => {
    const entry = path.resolve(__dirname, "../dist/index.js");

    async function runWithEnv(extraEnv) {
      return await new Promise((resolve) => {
        let stderr = "";
        const proc = spawn(process.execPath, [entry], {
          env: {
            ...process.env,
            PORT: "3097",
            NODE_ENV: "production",
            ALLOW_MEMORY_DB_IN_PROD: "",
            ...extraEnv,
          },
          stdio: ["ignore", "pipe", "pipe"],
        });
        proc.stderr.on("data", (chunk) => { stderr += String(chunk); });
        const timer = setTimeout(() => { proc.kill("SIGKILL"); resolve({ code: null, stderr }); }, 4000);
        proc.on("exit", (code) => { clearTimeout(timer); resolve({ code, stderr }); });
      });
    }

    const missing = await runWithEnv({
      SUPABASE_URL: "",
      SUPABASE_SERVICE_ROLE_KEY: "",
      SUPABASE_JWT_SECRET: "",
    });
    assert.equal(missing.code, 1);
    assert.match(missing.stderr, /FATAL production configuration error/);

    const placeholder = await runWithEnv({
      SUPABASE_URL: "https://your-project.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "sb_secret_test_only",
      SUPABASE_JWT_SECRET: "test-prod-jwt-secret",
    });
    assert.equal(placeholder.code, 1);
    assert.match(placeholder.stderr, /SUPABASE_URL/);

    const wrongKey = await runWithEnv({
      SUPABASE_URL: "https://example-real-ref.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_wrong_key_type",
      SUPABASE_JWT_SECRET: "test-prod-jwt-secret",
    });
    assert.equal(wrongKey.code, 1);
    assert.match(wrongKey.stderr, /publishable/i);

    const anonJwt = `eyJhbGciOiJIUzI1NiJ9.${Buffer.from(JSON.stringify({ role: "anon" })).toString("base64url")}.sig`;
    const wrongJwt = await runWithEnv({
      SUPABASE_URL: "https://example-real-ref.supabase.co",
      SUPABASE_SERVICE_ROLE_KEY: anonJwt,
      SUPABASE_JWT_SECRET: "test-prod-jwt-secret",
    });
    assert.equal(wrongJwt.code, 1);
    assert.match(wrongJwt.stderr, /role "anon"/i);
  });

  it("regression: GET /me/streak returns canClaimToday/claimedDays/days and flips after claim, and signup sets hashes-unit daily_rate", async () => {
    const { MINING } = await import("@novamine/shared");
    const authRes = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9001099, username: "charlie_audit" }) },
    });
    assert.equal(authRes.status, 200);
    const charlieToken = authRes.body.accessToken;

    const meRes = await req("/me", { token: charlieToken });
    assert.equal(meRes.status, 200);
    const expectedRate = MINING.baseHashesPerSession(1000, 1);
    assert.ok(
      Math.abs(Number(meRes.body.user.daily_rate) - expectedRate) < 1e-8,
      `expected daily_rate ${expectedRate}, got ${meRes.body.user.daily_rate}`
    );

    const beforeStreak = await req("/me/streak", { token: charlieToken });
    assert.equal(beforeStreak.status, 200);
    assert.equal(beforeStreak.body.canClaimToday, true);
    assert.equal(beforeStreak.body.nextClaimableDay, beforeStreak.body.today);
    assert.ok(Array.isArray(beforeStreak.body.days) && beforeStreak.body.days.length === 30);
    assert.ok(Array.isArray(beforeStreak.body.claimedDays));

    const claimRes = await req(`/me/streak/${beforeStreak.body.today}/claim`, {
      method: "POST",
      token: charlieToken,
    });
    assert.equal(claimRes.status, 200);
    assert.ok("ton" in claimRes.body && "nova" in claimRes.body);

    const afterStreak = await req("/me/streak", { token: charlieToken });
    assert.equal(afterStreak.status, 200);
    assert.equal(afterStreak.body.canClaimToday, false);
    assert.ok(afterStreak.body.claimedDays.includes(beforeStreak.body.today));
  });

  it("regression: customer Mini App matches API response keys and backend uses hashesPerSession for daily_rate", async () => {
    const fs = await import("node:fs");
    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    const popupsSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/components/Popups.jsx"), "utf8");
    const miningSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/mining.ts"), "utf8");
    const shopSrc = fs.readFileSync(path.resolve(__dirname, "../src/routes/shop.ts"), "utf8");
    const rateLimitSrc = fs.readFileSync(path.resolve(__dirname, "../src/middleware/rateLimit.ts"), "utf8");

    // Shop wallet key
    assert.ok(appSrc.includes("shopData?.walletAddress"), "App.jsx must read shopData?.walletAddress");
    // Mining claim & swap keys
    assert.ok(appSrc.includes("res.hashesEarned"), "App.jsx must read res.hashesEarned");
    assert.ok(appSrc.includes("res.novaEarned"), "App.jsx must read res.novaEarned");
    assert.ok(appSrc.includes("res.tonReceived"), "App.jsx must read res.tonReceived");
    // Tasks completion key & removal of public activity feed
    assert.ok(appSrc.includes("t.done ?? t.completed"), "App.jsx must read t.done");
    assert.ok(!appSrc.includes("describeActivity"), "App.jsx must not expose public activity feed formatter");
    assert.ok(!appSrc.includes("Live Activity Feed"), "App.jsx must not render Live Activity Feed");
    // URL startapp fallback
    assert.ok(appSrc.includes('get("startapp")'), "App.jsx must fallback to ?startapp= URL param");
    // StreakPopup reads days and ton/nova
    assert.ok(popupsSrc.includes("streak?.days"), "Popups.jsx must read streak?.days");
    assert.ok(popupsSrc.includes("claimedResult.ton"), "Popups.jsx must read claimedResult.ton");
    assert.ok(popupsSrc.includes("claimedResult.nova"), "Popups.jsx must read claimedResult.nova");
    // Backend daily_rate consistency
    assert.ok(!miningSrc.includes("const dailyRate = MINING.dailyTon("), "mining.ts must store hashesPerSession in daily_rate");
    assert.ok(!shopSrc.includes("const dailyRate = MINING.dailyTon("), "shop.ts must store hashesPerSession in daily_rate");
    // Rate limiter must not fall back to raw x-forwarded-for
    assert.ok(!rateLimitSrc.includes('req.headers["x-forwarded-for"]'), "rateLimit.ts must not trust raw x-forwarded-for");
  });

  it("regression: deactivating a DB-backed admin immediately revokes an existing valid JWT and permission changes apply live", async () => {
    const createRes = await req("/api/admin/admins", {
      method: "POST",
      token: adminToken,
      body: {
        email: "revoke@nexmine.test",
        displayName: "Revoke Test Mod",
        password: "RevokePassword!1",
        role: "moderator",
        permissions: ["overview"],
      },
    });
    assert.equal(createRes.status, 201);
    const modId = createRes.body.admin.id;

    const loginRes = await req("/api/admin/auth/login", {
      method: "POST",
      body: { email: "revoke@nexmine.test", password: "RevokePassword!1" },
    });
    assert.equal(loginRes.status, 200);
    const modJwt = loginRes.body.token;

    // Works before revocation
    const okOverview = await req("/api/admin/overview", { token: modJwt });
    assert.equal(okOverview.status, 200);

    // Strip overview permission live — must take effect immediately on same JWT
    const permPatch = await req(`/api/admin/admins/${modId}`, {
      method: "PATCH",
      token: adminToken,
      body: { permissions: ["analytics"] },
    });
    assert.equal(permPatch.status, 200);
    const forbiddenOverview = await req("/api/admin/overview", { token: modJwt });
    assert.equal(forbiddenOverview.status, 403);

    // Deactivate account — same JWT must immediately fail with 401
    const deactivate = await req(`/api/admin/admins/${modId}`, {
      method: "PATCH",
      token: adminToken,
      body: { active: false },
    });
    assert.equal(deactivate.status, 200);
    const revokedRes = await req("/api/admin/overview", { token: modJwt });
    assert.equal(revokedRes.status, 401);
  });

  it("validates authoritative mining math across durations, power components, rounding, and progress boundaries", async () => {
    const { MINING } = await import("@novamine/shared");

    const m24 = MINING.calculateMiningMetrics({
      basePower: 10_000,
      purchasedPower: 50_000,
      bonusPower: 5_000,
      multiplier: 1,
      swapRate: 11.5054,
      sessionHours: 24,
    });
    const m12 = MINING.calculateMiningMetrics({
      basePower: 10_000,
      purchasedPower: 50_000,
      bonusPower: 5_000,
      multiplier: 1,
      swapRate: 11.5054,
      sessionHours: 12,
    });
    const m8 = MINING.calculateMiningMetrics({
      basePower: 10_000,
      purchasedPower: 50_000,
      bonusPower: 5_000,
      multiplier: 1,
      swapRate: 11.5054,
      sessionHours: 8,
    });

    // No double counting
    assert.equal(m24.power.totalPower, 65_000);
    assert.equal(m24.hashesPerDay, m12.hashesPerDay);
    assert.equal(m24.hashesPerDay, m8.hashesPerDay);

    // Session hashes scale cleanly with session duration
    assert.ok(Math.abs(m24.hashesPerSession - m24.hashesPerDay) < 1e-8);
    assert.ok(Math.abs(m12.hashesPerSession - m24.hashesPerDay / 2) < 1e-7);
    assert.ok(Math.abs(m8.hashesPerSession - m24.hashesPerDay / 3) < 1e-7);

    // Progress boundary checks
    const t0 = Date.parse("2026-01-01T00:00:00.000Z");
    const t1 = Date.parse("2026-01-01T12:00:00.000Z");
    const before = MINING.computeSessionProgress({ startedAt: t0, claimReadyAt: t1, targetHashes: 1.5, nowMs: t0 - 5000 });
    assert.equal(before.progress, 0);
    assert.equal(before.accruedHashes, 0);
    assert.equal(before.claimable, false);

    const mid = MINING.computeSessionProgress({ startedAt: t0, claimReadyAt: t1, targetHashes: 1.5, nowMs: (t0 + t1) / 2 });
    assert.ok(Math.abs(mid.progress - 0.5) < 1e-9);
    assert.ok(Math.abs(mid.accruedHashes - 0.75) < 1e-8);
    assert.equal(mid.claimable, false);

    const after = MINING.computeSessionProgress({ startedAt: t0, claimReadyAt: t1, targetHashes: 1.5, nowMs: t1 + 99_999 });
    assert.equal(after.progress, 1);
    assert.equal(after.accruedHashes, 1.5);
    assert.equal(after.claimable, true);
    assert.equal(after.remainingMs, 0);
  });

  it("exposes serverTime, miningMetrics, session snapshots, webhook diagnostics, and keeps leaderboard closed", async () => {
    const health = await req("/health");
    assert.equal(health.status, 200);
    assert.equal(typeof health.body.webhook, "object");
    assert.equal(typeof health.body.webhook.webhookMounted, "boolean");

    const meRes = await req("/me", { token: userToken });
    assert.equal(meRes.status, 200);
    assert.equal(typeof meRes.body.serverTime, "number");
    assert.equal(typeof meRes.body.unreadNotifications, "number");
    assert.ok(meRes.body.miningMetrics);
    assert.equal(typeof meRes.body.miningMetrics.hashesPerDay, "number");
    assert.equal(typeof meRes.body.miningMetrics.hashesPerSession, "number");
    assert.ok(meRes.body.mining);
    assert.equal(typeof meRes.body.mining.estimatedHashes, "number");

    const lb = await req("/leaderboard");
    assert.equal(lb.status, 410);
  });

  it("supports CSPRNG slot outcome injection, GET /games/history, and keeps public activity closed", async () => {
    const { SLOTS } = await import("@novamine/shared");
    const fs = await import("node:fs");
    const deterministic = SLOTS.rollOutcome(() => 0);
    assert.ok(Array.isArray(deterministic.reels) && deterministic.reels.length === 3);
    assert.equal(typeof deterministic.reward, "number");

    const hist = await req("/games/history", { token: userToken });
    assert.equal(hist.status, 200);
    assert.ok(Array.isArray(hist.body.history));
    assert.ok(hist.body.history.some((i) => i.game === "dice"));

    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    assert.ok(!appSrc.includes("api.activity("), "App.jsx must not call removed public activity endpoint");
  });

  it("blocks unverified Telegram-membership task claims with pending_verification status", async () => {
    const created = await req("/api/admin/tasks", {
      method: "POST",
      token: adminToken,
      body: {
        id: "test_verify_tg_chan",
        label: "Join Official Channel",
        description: "Requires Telegram membership verification",
        reward: 500,
        action: "Verify",
        url: "https://t.me/GetNexMineBot",
        category: "community",
        verify_chat_id: "@GetNexMineChannel",
        active: true,
      },
    });
    assert.equal(created.status, 200);

    const list = await req("/tasks", { token: userToken });
    assert.equal(list.status, 200);
    const tgTask = list.body.tasks.find((t) => t.id === "test_verify_tg_chan");
    assert.ok(tgTask);
    assert.equal(tgTask.requiresVerification, true);
    assert.equal(tgTask.status, "pending_verification");
    assert.ok(tgTask.statusReason);

    const claimTry = await req("/tasks/test_verify_tg_chan/claim", {
      method: "POST",
      token: userToken,
    });
    assert.ok([400, 503].includes(claimTry.status), `expected unverified claim rejection, got ${claimTry.status}`);
  });

  it("supports notification center CRUD, granular preferences, and safe error-only bot templates", async () => {
    const prefsPatch = await req("/me/preferences", {
      method: "PATCH",
      token: userToken,
      body: {
        notificationsMuted: false,
        notifyMiningReady: false,
        notifyReferrals: true,
        notifyTasks: true,
        notifyPayments: true,
        notifyAnnouncements: false,
      },
    });
    assert.equal(prefsPatch.status, 200);
    assert.equal(prefsPatch.body.preferences.notifyMiningReady, false);
    assert.equal(prefsPatch.body.preferences.notifyAnnouncements, false);

    // Wait briefly for any async announcement in-app inserts
    await new Promise((r) => setTimeout(r, 120));

    const notifs = await req("/notifications", { token: userToken });
    assert.equal(notifs.status, 200);
    assert.ok(Array.isArray(notifs.body.notifications));
    assert.ok(notifs.body.notifications.length >= 1, "expected at least one in-app notification created");

    const unreadRes = await req("/notifications/unread-count", { token: userToken });
    assert.equal(unreadRes.status, 200);
    assert.equal(typeof unreadRes.body.unreadCount, "number");

    const firstUnread = notifs.body.notifications.find((n) => !n.read_at);
    if (firstUnread) {
      const markOne = await req(`/notifications/${firstUnread.id}/read`, {
        method: "POST",
        token: userToken,
      });
      assert.equal(markOne.status, 200);
    }

    const markAll = await req("/notifications/read-all", {
      method: "POST",
      token: userToken,
    });
    assert.equal(markAll.status, 200);

    const unreadAfter = await req("/notifications/unread-count", { token: userToken });
    assert.equal(unreadAfter.body.unreadCount, 0);

    // Unit-check templates, escaping, permanent Telegram error classifier, and job queue worker
    const notifSvc = await import("../dist/services/notifications.js");
    const escaped = notifSvc.escapeTgHtml('<script>"x"&y</script>');
    assert.equal(escaped, "&lt;script&gt;&quot;x&quot;&amp;y&lt;/script&gt;");

    const welcome = notifSvc.MESSAGE_TEMPLATES.welcome("NEXMINE", "Mine. Earn. Grow.", "ref_123");
    assert.match(welcome.body, /NEXMINE/);
    assert.match(welcome.body, /ref_123/);

    const err403 = notifSvc.isTelegramPermanentError({ error_code: 403, description: "Forbidden: bot was blocked by the user" });
    assert.equal(err403.permanent, true);
    assert.equal(err403.blocked, true);

    const errDeact = notifSvc.isTelegramPermanentError({ error_code: 403, description: "Forbidden: user is deactivated" });
    assert.equal(errDeact.permanent, true);
    assert.equal(errDeact.deactivated, true);

    const err429 = notifSvc.isTelegramPermanentError({ error_code: 429, parameters: { retry_after: 5 } });
    assert.equal(err429.permanent, false);
    assert.equal(err429.retryAfterSec, 5);

    // Preference enforcement
    assert.equal(notifSvc.isCategoryAllowed({ notify_mining_ready: false }, "mining"), false);
    assert.equal(notifSvc.isCategoryAllowed({ notifications_muted: true }, "mining"), false);
    assert.equal(notifSvc.isCategoryAllowed({ notifications_muted: true }, "warning"), true);

    // Durable job queue dedupe + retry + blocked user handling
    const { supabaseAdmin } = await import("../dist/lib/supabase.js");
    const { data: uRow } = await supabaseAdmin.from("users").insert({
      telegram_id: 999888777,
      username: "job_test_user",
      first_name: "Job",
      status: "active",
      notify_payments: true,
    }).select("id").single();

    const q1 = await notifSvc.queueTelegramNotificationJob({
      userId: uRow.id,
      telegramId: 999888777,
      category: "payment",
      title: "Test Payment",
      body: "Body",
      dedupeKey: "unit_dedupe_key_1",
      maxAttempts: 2,
    });
    assert.equal(q1.queued, true);
    const qDup = await notifSvc.queueTelegramNotificationJob({
      userId: uRow.id,
      telegramId: 999888777,
      category: "payment",
      title: "Test Payment",
      body: "Body",
      dedupeKey: "unit_dedupe_key_1",
    });
    assert.equal(qDup.queued, false);
    assert.equal(qDup.reason, "duplicate");

    // First send throws 429 -> job retried
    const retryStats = await notifSvc.processPendingNotificationJobs({
      sendFn: async () => {
        const e = new Error("Too Many Requests");
        e.error_code = 429;
        e.parameters = { retry_after: 1 };
        throw e;
      },
      paceMs: 0,
    });
    assert.ok(retryStats.retried >= 1);

    // Fast-forward next_run_at and throw permanent 403 -> marks job & user blocked
    const { data: jobsAfter } = await supabaseAdmin
      .from("notification_jobs")
      .select("id")
      .eq("dedupe_key", "unit_dedupe_key_1");
    await supabaseAdmin
      .from("notification_jobs")
      .update({ next_run_at: new Date(Date.now() - 10_000).toISOString() })
      .eq("id", jobsAfter[0].id);

    const blockStats = await notifSvc.processPendingNotificationJobs({
      sendFn: async () => {
        const e = new Error("Forbidden: bot was blocked by the user");
        e.error_code = 403;
        throw e;
      },
      paceMs: 0,
    });
    assert.ok(blockStats.blocked >= 1);

    const { data: blockedUser } = await supabaseAdmin
      .from("users")
      .select("bot_blocked")
      .eq("id", uRow.id)
      .single();
    assert.equal(blockedUser.bot_blocked, true);

    // Subsequent queue for blocked user is skipped cleanly
    const qBlocked = await notifSvc.queueTelegramNotificationJob({
      userId: uRow.id,
      telegramId: 999888777,
      category: "payment",
      title: "Should skip",
      body: "Body",
      dedupeKey: "unit_dedupe_key_2",
    });
    assert.equal(qBlocked.queued, false);
    assert.equal(qBlocked.reason, "bot_blocked");
  });
});

