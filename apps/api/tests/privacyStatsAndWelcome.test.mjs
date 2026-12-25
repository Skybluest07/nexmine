import assert from "node:assert/strict";
import { describe, it, before, after } from "node:test";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 4098;
const BASE = `http://127.0.0.1:${PORT}`;

function makeDevInitData({ id, username, first_name = "Test", last_name = "Miner" }) {
  const params = new URLSearchParams({
    user: JSON.stringify({ id, username, first_name, last_name, language_code: "en", is_premium: false }),
    auth_date: String(Math.floor(Date.now() / 1000)),
    query_id: "TEST_QUERY",
    hash: "DEV_NO_HMAC",
  });
  return params.toString();
}

async function req(urlPath, { method = "GET", body, token } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  const res = await fetch(`${BASE}${urlPath}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  let payload = null;
  try {
    payload = await res.json();
  } catch {
    // non-JSON
  }
  return { status: res.status, body: payload };
}

async function waitForHealth(timeoutMs = 12000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await req("/health");
      if (r.status === 200) return;
    } catch {
      // booting
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error("Timed out waiting for privacy test API server");
}

describe("NEXMINE Privacy, Private Stats, Navigation & Welcome GIF", () => {
  let serverProc;
  let userAToken = "";
  let userAId = "";
  let userBToken = "";
  let userBId = "";

  before(async () => {
    const apiCwd = path.resolve(__dirname, "..");
    serverProc = spawn(process.execPath, ["dist/index.js"], {
      cwd: apiCwd,
      env: {
        ...process.env,
        PORT: String(PORT),
        NODE_ENV: "development",
        ALLOW_DEV_AUTH: "true",
        BOT_TOKEN: "",
        SUPABASE_URL: "",
        SUPABASE_SERVICE_ROLE_KEY: "",
        TON_MONITOR_ENABLED: "false",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    await waitForHealth();
  });

  after(() => {
    if (serverProc && !serverProc.killed) serverProc.kill("SIGTERM");
  });

  it("removes Rank tab, ticker, and Live Activity Feed from customer UI and keeps exactly 5 nav tabs", () => {
    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    const apiSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/lib/api.js"), "utf8");
    const cssSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/styles/nexmine.css"), "utf8");
    const iconsSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/components/Icons.jsx"), "utf8");

    // Extract <nav ...>...</nav> block
    const navMatch = appSrc.match(/<nav[\s\S]*?<\/nav>/);
    assert.ok(navMatch, "Customer app must render bottom <nav>");
    const navBlock = navMatch[0];
    const buttons = navBlock.match(/<button\b/g) ?? [];
    assert.equal(buttons.length, 5, "Bottom nav must have exactly 5 positions");

    for (const label of ["Shop", "Stats", "NEX", "Team", "Tasks"]) {
      assert.ok(navBlock.includes(label), `Bottom nav must include ${label}`);
    }
    assert.ok(!navBlock.includes("Rank"), "Bottom nav must NOT include Rank");
    assert.ok(!navBlock.includes('tab === "rank"'), "Bottom nav must NOT reference rank tab");

    // No Global Mining Leaderboard, Top 50, Ticker, or Live Activity Feed
    assert.ok(!appSrc.includes("Global Mining Leaderboard"));
    assert.ok(!appSrc.includes("Top 50 active miners"));
    assert.ok(!appSrc.includes("Live Activity Feed"));
    assert.ok(!appSrc.includes("nm-ticker-wrap"));
    assert.ok(!appSrc.includes("nm-activity-item"));
    assert.ok(!appSrc.includes("describeActivity"));
    assert.ok(!appSrc.includes("api.leaderboard"));
    assert.ok(!appSrc.includes("api.activity"));
    assert.ok(!apiSrc.includes("/leaderboard"));
    assert.ok(apiSrc.includes("/me/stats"));
    assert.ok(!cssSrc.includes(".nm-ticker-wrap"));
    assert.ok(!cssSrc.includes("@keyframes tickerScroll"));
    assert.ok(!iconsSrc.includes('case "rank":'));
    assert.ok(iconsSrc.includes('case "stats":'));
  });

  it("closes public /leaderboard and /leaderboard/activity with 410 Gone", async () => {
    const lb = await req("/leaderboard");
    assert.equal(lb.status, 410);
    assert.equal(lb.body.code, "LEADERBOARD_REMOVED");

    const act = await req("/leaderboard/activity");
    assert.equal(act.status, 410);
    assert.equal(act.body.code, "PUBLIC_ACTIVITY_REMOVED");
  });

  it("protects GET /me/stats behind auth and isolates User A from User B strictly", async () => {
    const unauth = await req("/me/stats");
    assert.equal(unauth.status, 401);

    const a = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9200001, username: "alice_priv", first_name: "Alice" }) },
    });
    assert.equal(a.status, 200);
    userAToken = a.body.accessToken;
    userAId = a.body.user.id;

    const b = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9200002, username: "bob_priv", first_name: "Bob" }) },
    });
    assert.equal(b.status, 200);
    userBToken = b.body.accessToken;
    userBId = b.body.user.id;

    // Give User A unique activity (start mining + roll dice + spin slot)
    await req("/mining/start", { method: "POST", token: userAToken });
    await req("/games/dice/roll", { method: "POST", token: userAToken });

    const statsA = await req("/me/stats?range=30d&category=all&limit=50&offset=0", { token: userAToken });
    assert.equal(statsA.status, 200);
    assert.ok(statsA.body.overview);
    assert.ok(statsA.body.analytics);
    assert.ok(statsA.body.history);
    assert.equal(typeof statsA.body.overview.totalPower, "number");
    assert.equal(statsA.body.overview.activeSessionStatus, "mining");
    assert.ok(statsA.body.analytics.dataAvailable === false || Array.isArray(statsA.body.analytics.chartSeries));
    assert.ok(statsA.body.history.items.some((i) => i.txType === "dice_roll"));

    // User B must NEVER see User A's mining session or dice roll
    const statsB = await req("/me/stats?range=30d&category=all&limit=50&offset=0", { token: userBToken });
    assert.equal(statsB.status, 200);
    assert.equal(statsB.body.overview.activeSessionStatus, "idle");
    assert.ok(!statsB.body.history.items.some((i) => i.txType === "dice_roll"));

    // Category filter & pagination work cleanly
    const rewardsA = await req("/me/stats?category=rewards&limit=1&offset=0", { token: userAToken });
    assert.equal(rewardsA.status, 200);
    assert.equal(rewardsA.body.history.items.length, 1);
    assert.ok(rewardsA.body.history.items.every((i) => ["welcome_bonus", "dice_roll", "slot_win", "referral_bonus", "referral_milestone", "streak_reward", "ad_reward", "admin_adjustment"].includes(i.txType)));

    // Future date filter returns honest empty result
    const emptyDate = await req("/me/stats?from=2099-01-01&to=2099-01-02", { token: userAToken });
    assert.equal(emptyDate.status, 200);
    assert.equal(emptyDate.body.history.items.length, 0);
    assert.equal(emptyDate.body.history.total, 0);

    // Notifications remain strictly owner-scoped
    const notifsA = await req("/notifications", { token: userAToken });
    const notifsB = await req("/notifications", { token: userBToken });
    assert.equal(notifsA.status, 200);
    assert.equal(notifsB.status, 200);
    for (const n of notifsB.body.notifications ?? notifsB.body.items ?? []) {
      assert.notEqual(n.user_id, userAId);
    }
    assert.notEqual(userAId, userBId);
  });

  it("ships a valid real animated 16:9 GIF for Telegram welcome", () => {
    const gifPath = path.resolve(__dirname, "../../web/public/images/nexmine-welcome.gif");
    assert.ok(fs.existsSync(gifPath), "nexmine-welcome.gif must exist in apps/web/public/images");
    const buf = fs.readFileSync(gifPath);
    assert.ok(buf.length > 50_000, "Animated GIF must be substantial and non-empty");
    assert.ok(buf.length < 3_145_728, "Animated GIF should stay optimized (<3MB) for Telegram");
    const sig = buf.subarray(0, 6).toString("ascii");
    assert.ok(sig === "GIF89a" || sig === "GIF87a", `Expected real GIF magic header, got ${sig}`);

    // Logical screen descriptor width/height (little-endian uint16 at bytes 6..9)
    const width = buf.readUInt16LE(6);
    const height = buf.readUInt16LE(8);
    assert.equal(width, 960);
    assert.equal(height, 540);
    // Verify multiple graphic control extensions (0x21 0xF9) => animated multi-frame GIF
    let frameHeaders = 0;
    for (let i = 0; i < buf.length - 2; i++) {
      if (buf[i] === 0x21 && buf[i + 1] === 0xf9 && buf[i + 2] === 0x04) frameHeaders++;
    }
    assert.ok(frameHeaders >= 60, `Expected smooth multi-frame animated GIF, found ${frameHeaders} frame control blocks`);
  });

  it("delivers welcome GIF with exact caption, inline buttons, referral escaping, and photo/text fallback", async () => {
    const { deliverWelcomeMessage, resolveWelcomeAnimationSource } = await import("../dist/bot/index.js");
    const { MESSAGE_TEMPLATES } = await import("../dist/services/notifications.js");

    const source = resolveWelcomeAnimationSource("", "http://localhost:3000");
    assert.ok(source, "Should resolve local bundled nexmine-welcome.gif when BOT_WELCOME_GIF_URL is unset");

    const calls = [];
    const okCtx = {
      replyWithAnimation: async (media, extra) => calls.push({ kind: "animation", media, extra }),
      replyWithPhoto: async (media, extra) => calls.push({ kind: "photo", media, extra }),
      reply: async (text, extra) => calls.push({ kind: "text", text, extra }),
    };

    const resAnim = await deliverWelcomeMessage(okCtx, {
      brand: "NEXMINE",
      tagline: "Mine. Earn. Grow.",
      botUsername: "GetNexMineBot",
      startParam: "ref_<b>123</b>",
    });
    assert.equal(resAnim.channel, "animation");
    assert.equal(calls.length, 1);
    assert.equal(calls[0].kind, "animation");
    assert.equal(calls[0].extra.parse_mode, "HTML");
    assert.ok(calls[0].extra.caption.includes("WELCOME TO NEXMINE"));
    assert.ok(calls[0].extra.caption.includes("MINE. EARN. GROW."));
    assert.ok(calls[0].extra.caption.includes("ref_&lt;b&gt;123&lt;/b&gt;"), "Must HTML-escape startParam");
    assert.ok(calls[0].extra.reply_markup.inline_keyboard[0][0].text.includes("NEXMINE"));

    // Verify welcome template omits public leaderboard mention
    const tpl = MESSAGE_TEMPLATES.welcome("NEXMINE", "Mine. Earn. Grow.", "ref_42");
    assert.ok(!/leaderboard/i.test(tpl.body), "Welcome caption must not mention leaderboard");

    // Fallback to photo when animation fails
    const photoCalls = [];
    const animFailCtx = {
      replyWithAnimation: async () => { throw new Error("Simulated animation timeout"); },
      replyWithPhoto: async (media, extra) => photoCalls.push({ kind: "photo", media, extra }),
      reply: async (text, extra) => photoCalls.push({ kind: "text", text, extra }),
    };
    const resPhoto = await deliverWelcomeMessage(animFailCtx, {
      brand: "NEXMINE",
      tagline: "Mine. Earn. Grow.",
      botUsername: "GetNexMineBot",
      startParam: null,
      animationSource: "https://example.com/bad.gif",
      photoSource: "https://example.com/hero.jpg",
    });
    assert.equal(resPhoto.channel, "photo");
    assert.equal(photoCalls.length, 1);

    // Fallback to text when both animation and photo fail
    const textCalls = [];
    const bothFailCtx = {
      replyWithAnimation: async () => { throw new Error("fail anim"); },
      replyWithPhoto: async () => { throw new Error("fail photo"); },
      reply: async (text, extra) => textCalls.push({ kind: "text", text, extra }),
    };
    const resText = await deliverWelcomeMessage(bothFailCtx, {
      brand: "NEXMINE",
      tagline: "Mine. Earn. Grow.",
      botUsername: "GetNexMineBot",
      startParam: null,
      animationSource: "https://example.com/bad.gif",
      photoSource: "https://example.com/bad.jpg",
    });
    assert.equal(resText.channel, "text");
    assert.equal(textCalls.length, 1);

    // Ensure both /start and /restart call sendWelcome
    const botSrc = fs.readFileSync(path.resolve(__dirname, "../src/bot/index.ts"), "utf8");
    assert.match(botSrc, /bot\.command\("start"[\s\S]*?sendWelcome\(ctx,\s*startParam\)/);
    assert.match(botSrc, /bot\.command\("restart"[\s\S]*?sendWelcome\(ctx,\s*null\)/);
  });

  it("prevents duplicate registration on repeated /start auth sync for same Telegram user", async () => {
    const first = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9200099, username: "dedup_miner" }) },
    });
    const second = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9200099, username: "dedup_miner" }) },
    });
    assert.equal(first.status, 200);
    assert.equal(second.status, 200);
    assert.equal(first.body.isNewUser, true);
    assert.equal(second.body.isNewUser, false);
    assert.equal(first.body.user.id, second.body.user.id);
  });

  it("returns server-confirmed reward and blocks duplicate welcome gift claims", async () => {
    const signup = await req("/auth/telegram", {
      method: "POST",
      body: { initData: makeDevInitData({ id: 9200123, username: "gift_tester" }) },
    });
    assert.equal(signup.status, 200);
    const token = signup.body.accessToken;

    const first = await req("/auth/claim-gift", { method: "POST", token });
    assert.equal(first.status, 200);
    assert.equal(first.body.ok, true);
    assert.equal(first.body.alreadyClaimed, false);
    assert.equal(typeof first.body.welcomeTon, "number");
    assert.equal(typeof first.body.tonBalance, "number");

    const second = await req("/auth/claim-gift", { method: "POST", token });
    assert.equal(second.status, 200);
    assert.equal(second.body.ok, true);
    assert.equal(second.body.alreadyClaimed, true);
    assert.equal(second.body.tonBalance, first.body.tonBalance);
  });

  it("preserves NovaMine parity upgrades across Home, Shop, Team, Games, Popups, and Bot", () => {
    const appSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/App.jsx"), "utf8");
    const popupsSrc = fs.readFileSync(path.resolve(__dirname, "../../web/src/components/Popups.jsx"), "utf8");
    const botSrc = fs.readFileSync(path.resolve(__dirname, "../src/bot/index.ts"), "utf8");

    // Home tier progression, gift glow/chevron, withdrawal unlock counter, and Free NXP shortcut
    assert.ok(appSrc.includes("NOVA_POWER_TIERS"));
    assert.ok(appSrc.includes("nm-tier-prog"));
    assert.ok(appSrc.includes("nm-gift-banner-glow") && appSrc.includes("nm-gift-chevron"));
    assert.ok(appSrc.includes("Withdrawal Unlock Referrals"));
    assert.ok(appSrc.includes("Free NXP"));
    // Shop power-after-purchase preview, projected daily rate & auto verification trust badge (no manual tx hash UI)
    assert.ok(appSrc.includes("nm-shop-delta"));
    assert.ok(appSrc.includes("New Daily Rate"));
    assert.ok(appSrc.includes("Automatic on-chain TON verification"));
    assert.ok(!/Submit tx hash manually/i.test(appSrc));
    // Team visible referral link, inline copy feedback, withdrawal unlock progress bar, checklist, per-member progress, empty state & inline milestones
    assert.ok(appSrc.includes("nm-link-preview"));
    assert.ok(appSrc.includes("copiedLink") && appSrc.includes("Link Copied!"));
    assert.ok(appSrc.includes("Withdrawal Unlock Progress"));
    assert.ok(appSrc.includes("ACTIVE FRIEND MEANS:"));
    assert.ok(appSrc.includes("nm-ref-prog"));
    assert.ok(appSrc.includes("No team members yet"));
    assert.ok(appSrc.includes("Invite Milestones"));
    // Games & Tasks polish
    assert.ok(appSrc.includes("nm-dice-grid"));
    assert.ok(appSrc.includes("nm-payout-row") && appSrc.includes("jackpot"));
    assert.ok(appSrc.includes("NXP left"));
    // Popups: Gift shake + server-confirmed amount, Streak TON/NXP + progress, Swap vertical stack & inline done, Withdraw checklist/shortfall/done + history
    assert.ok(popupsSrc.includes("claimedInfo?.welcomeTon"));
    assert.ok(popupsSrc.includes("nm-gift-box") && popupsSrc.includes("shaking"));
    assert.ok(popupsSrc.includes("is-ton") && popupsSrc.includes("is-nxp"));
    assert.ok(popupsSrc.includes("Next TON:"));
    assert.ok(popupsSrc.includes("nm-quick-pcts"));
    assert.ok(popupsSrc.includes("FROM (Wallet Hashes)") && popupsSrc.includes("YOU RECEIVE (TON)"));
    assert.ok(popupsSrc.includes("Swapped +") && popupsSrc.includes("Swap Hashes → TON before withdrawing"));
    assert.ok(popupsSrc.includes("ACTIVE FRIEND MEANS:") && popupsSrc.includes("activeDaysRequired"));
    assert.ok(popupsSrc.includes("Request Submitted!") && popupsSrc.includes("nm-shortfall"));
    assert.ok(popupsSrc.includes("View Payout History"));
    // Bot share invite button
    assert.ok(botSrc.includes("Share Invite Link"));
  });
});
