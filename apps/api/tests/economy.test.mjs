import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3098;
const BASE = `http://127.0.0.1:${PORT}`;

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

async function req(urlPath, { method = "GET", token, body, headers = {} } = {}) {
  const finalHeaders = { "Content-Type": "application/json", ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, headers: res.headers, body: json };
}

async function waitForHealth(timeoutMs = 10000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/health`);
      if (res.ok) return;
    } catch {
      // retry
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("API server did not become healthy in time");
}

describe("NEXMINE API & Owner Console integration tests", () => {
  let referrerToken;
  let referrerId;
  let userToken;
  let userId;
  let adminToken;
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
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHealth();
  });

  after(() => {
    if (serverProc && !serverProc.killed) serverProc.kill("SIGTERM");
  });

  it("health, shop catalog, leaderboard, and activity endpoints respond cleanly", async () => {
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
    assert.equal(lb.status, 200);
    assert.ok(Array.isArray(lb.body.top));

    const act = await req("/leaderboard/activity");
    assert.equal(act.status, 200);
    assert.ok(Array.isArray(act.body.items));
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

  it("enforces mining session lifecycle: start, duplicate 409, premature claim 425", async () => {
    const start1 = await req("/mining/start", { method: "POST", token: userToken });
    assert.equal(start1.status, 200);
    assert.ok(start1.body.sessionId);

    const start2 = await req("/mining/start", { method: "POST", token: userToken });
    assert.equal(start2.status, 409);

    const earlyClaim = await req("/mining/claim", { method: "POST", token: userToken });
    assert.equal(earlyClaim.status, 425);
  });

  it("enforces task duplicate guard, streak day check, and daily dice limit", async () => {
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

    const dice1 = await req("/games/dice/roll", { method: "POST", token: userToken });
    assert.equal(dice1.status, 200);
    const dice2 = await req("/games/dice/roll", { method: "POST", token: userToken });
    assert.equal(dice2.status, 429);
  });

  it("does not auto-credit unverified shop purchases and rejects duplicate txHash replay", async () => {
    const shop = await req("/shop");
    const tierId = shop.body.tiers[0].id;
    const txHash = "0xtest_unverified_tx_hash_1234567890abcdef";

    const buy1 = await req("/shop/buy", {
      method: "POST",
      token: userToken,
      body: { tierId, txHash },
    });
    assert.equal(buy1.status, 200);
    assert.equal(buy1.body.status, "pending");
    assert.equal(buy1.body.verificationStatus, "unconfigured");

    const buyDup = await req("/shop/buy", {
      method: "POST",
      token: userToken,
      body: { tierId, txHash },
    });
    assert.equal(buyDup.status, 409);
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

  it("secures owner admin console: first-run setup, blocks re-init, rejects user JWT, runs audited adjustments", async () => {
    const statusBefore = await req("/api/admin/auth/status");
    assert.equal(statusBefore.status, 200);
    assert.equal(statusBefore.body.initialized, false);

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
    const setupCodes = [setupA.status, setupB.status].sort();
    assert.deepEqual(setupCodes, [201, 409]);
    const winner = setupA.status === 201 ? setupA : setupB;
    adminToken = winner.body.token;
    assert.ok(adminToken);

    // Second setup attempt must be locked out
    const setupAgain = await req("/api/admin/auth/setup", {
      method: "POST",
      body: { email: "attacker@nexmine.test", displayName: "Attacker", password: "StrongPassword!2" },
    });
    assert.equal(setupAgain.status, 409);

    // Wrong password rejected
    const badLogin = await req("/api/admin/auth/login", {
      method: "POST",
      body: { email: "owner@nexmine.test", password: "WrongPassword" },
    });
    assert.equal(badLogin.status, 401);

    // Valid login succeeds
    const goodLogin = await req("/api/admin/auth/login", {
      method: "POST",
      body: { email: "owner@nexmine.test", password: "StrongPassword!1" },
    });
    assert.equal(goodLogin.status, 200);
    assert.ok(goodLogin.body.token);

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

    // Submit withdrawal and reject it via admin to confirm atomic TON refund + ledger entry
    const wReq = await req("/withdraw", {
      method: "POST",
      token: userToken,
      body: { amount: 2.0, walletAddress: "UQAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAJKZ" },
    });
    assert.equal(wReq.status, 200);
    withdrawalId = wReq.body.withdrawalId;
    const afterDebitTon = wReq.body.newTonBalance;

    const wReject = await req(`/api/admin/withdrawals/${withdrawalId}`, {
      method: "PATCH",
      token: adminToken,
      body: { action: "reject", notes: "Test rejection refund" },
    });
    assert.equal(wReject.status, 200);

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

  it("publishes in-app announcements cleanly when bot is unconfigured", async () => {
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
    assert.equal(ann.status, 200);
    assert.equal(ann.body.delivery.sentCount, 0);

    const meRes = await req("/me", { token: userToken });
    assert.ok(meRes.body.announcements.some((a) => a.title === "Welcome to NEXMINE"));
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
});
