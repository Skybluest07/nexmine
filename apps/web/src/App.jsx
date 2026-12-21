import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { TonConnectButton, useTonAddress, useTonConnectUI } from "@tonconnect/ui-react";
import { DICE, MINING, SLOTS, tierFromNova } from "@novamine/shared";
import { api, setApiToken } from "./lib/api.js";
import { getInitData, getTelegramUser } from "./lib/telegram.js";
import { buildTextCommentPayload, isValidTonAddress } from "./lib/ton.js";
import { DiceFace, Icon } from "./components/Icons.jsx";
import { GiftPopup, StreakPopup, SwapModal, WithdrawModal } from "./components/Popups.jsx";

const EMBLEM = `${import.meta.env.BASE_URL}images/nexmine-emblem.jpg`;

function fmtNum(v, decimals = 0) {
  return Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, "0")).join(":");
}

function fmtShortDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function safeOpenUrl(url) {
  if (!url) return;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return;
    const tg = window.Telegram?.WebApp;
    if (parsed.hostname === "t.me" && tg?.openTelegramLink) {
      tg.openTelegramLink(parsed.toString());
    } else if (tg?.openLink) {
      tg.openLink(parsed.toString());
    } else {
      window.open(parsed.toString(), "_blank", "noopener,noreferrer");
    }
  } catch {
    // ignore malformed URL
  }
}

function copyText(text) {
  if (navigator.clipboard?.writeText) {
    return navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
  }
  return fallbackCopy(text);
}

function fallbackCopy(text) {
  return new Promise((resolve, reject) => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.style.position = "fixed";
      ta.style.left = "-9999px";
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(ta);
      ok ? resolve() : reject(new Error("Copy failed"));
    } catch (err) {
      reject(err);
    }
  });
}

function Avatar({ name, url }) {
  const [broken, setBroken] = useState(false);
  const initial = String(name || "M").trim().slice(0, 1).toUpperCase();
  if (url && !broken) {
    return (
      <img
        src={url}
        alt={name || "Miner"}
        className="nm-avatar"
        referrerPolicy="no-referrer"
        onError={() => setBroken(true)}
      />
    );
  }
  return <span className="nm-avatar">{initial}</span>;
}

function describeActivity(item) {
  const p = item?.payload || {};
  const label = p.label || p.username || "Miner";
  switch (item?.type) {
    case "mine":
    case "mine_claim":
      return `⛏️ ${label} claimed a mining session`;
    case "buy":
      return `⚡ ${label} upgraded (${Number(p.ton ?? 0)} TON)`;
    case "swap":
      return `🔄 ${label} swapped Hashes → TON`;
    case "invite":
      return `👥 New miner joined: ${label}`;
    case "slot":
      return `🎰 ${label} won ${Number(p.reward ?? 0)} NXP on Slots`;
    case "dice":
      return `🎲 ${label} rolled a ${p.value ?? "?"} (+${Number(p.reward ?? 0)} NXP)`;
    default:
      return `✨ ${label} earned rewards`;
  }
}

function getSlotEmoji(sym) {
  return SLOTS.SYMBOL_META?.[sym]?.emoji ?? sym ?? "⚡";
}

function powerBreakdownFromUser(user) {
  const basePower = Number(user?.base_mining_power ?? user?.mining_power ?? MINING.DEFAULT_POWER);
  const purchasedPower = Math.max(0, Number(user?.purchased_mining_power ?? 0));
  const bonusPower = Math.max(0, Number(user?.bonus_mining_power ?? 0));
  const total = Number(user?.mining_power ?? MINING.totalPower(basePower, purchasedPower, bonusPower));
  return { basePower, purchasedPower, bonusPower, total };
}

export default function App() {
  const [tonConnectUI] = useTonConnectUI();
  const connectedAddress = useTonAddress();

  const [bootState, setBootState] = useState("loading"); // loading | ready | error
  const [bootError, setBootError] = useState("");
  const [tab, setTab] = useState("home"); // shop | rank | home | team | tasks
  const [tasksSub, setTasksSub] = useState("games"); // games | tasks | milestones | history
  const [histSub, setHistSub] = useState("ledger"); // ledger | mining | withdrawals | purchases

  const [me, setMe] = useState(null);
  const [shopData, setShopData] = useState({ tiers: [], walletAddress: null });
  const [leaderboard, setLeaderboard] = useState([]);
  const [activity, setActivity] = useState([]);
  const [referrals, setReferrals] = useState(null);
  const [milestonesClaimed, setMilestonesClaimed] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [streak, setStreak] = useState(null);
  const [historyData, setHistoryData] = useState({
    ledger: [],
    mining: [],
    withdrawals: [],
    purchases: [],
  });

  const [showGift, setShowGift] = useState(false);
  const [showStreak, setShowStreak] = useState(false);
  const [showSwap, setShowSwap] = useState(false);
  const [showWithdraw, setShowWithdraw] = useState(false);

  const [busyAction, setBusyAction] = useState("");
  const [toastMsg, setToastMsg] = useState(null);
  const toastTimer = useRef(null);
  const [nowMs, setNowMs] = useState(Date.now());

  // Slots & Dice local UI animation states
  const [reels, setReels] = useState(["N", "X", "M"]);
  const [spinning, setSpinning] = useState(false);
  const [lastSlotWin, setLastSlotWin] = useState(null);
  const [diceVal, setDiceVal] = useState(6);
  const [rolling, setRolling] = useState(false);
  const [lastDiceWin, setLastDiceWin] = useState(null);

  // Manual tx hash entry fallback in Shop
  const [manualTxByTier, setManualTxByTier] = useState({});

  const toast = useCallback((message, kind = "ok") => {
    setToastMsg({ message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3600);
  }, []);

  const haptic = useCallback((type = "light") => {
    try {
      window.Telegram?.WebApp?.HapticFeedback?.impactOccurred?.(type);
    } catch {
      // optional haptic
    }
  }, []);

  const loadCore = useCallback(async () => {
    const [meRes, shopRes, lbRes, actRes] = await Promise.all([
      api.me(),
      api.listShopTiers().catch(() => ({ tiers: [], walletAddress: null })),
      api.leaderboard().catch(() => ({ top: [] })),
      api.activity().catch(() => ({ items: [] })),
    ]);
    setMe(meRes);
    setShopData(shopRes);
    setLeaderboard(lbRes?.top ?? []);
    setActivity(actRes?.items ?? []);
    if (meRes?.dice?.todayValue) setDiceVal(Number(meRes.dice.todayValue));
    return meRes;
  }, []);

  const loadReferrals = useCallback(async () => {
    try {
      const [refRes, msRes] = await Promise.all([api.referrals(), api.milestoneClaims()]);
      setReferrals(refRes);
      setMilestonesClaimed(msRes?.claimed ?? []);
    } catch {
      // silent
    }
  }, []);

  const loadTasks = useCallback(async () => {
    try {
      const res = await api.tasks();
      setTasks(res?.tasks ?? []);
    } catch {
      // silent
    }
  }, []);

  const loadHistory = useCallback(async () => {
    try {
      const [txRes, mRes, wRes, pRes] = await Promise.all([
        api.transactions(),
        api.miningHistory(),
        api.withdrawals(),
        api.purchases(),
      ]);
      setHistoryData({
        ledger: txRes?.transactions ?? [],
        mining: mRes?.sessions ?? [],
        withdrawals: wRes?.withdrawals ?? [],
        purchases: pRes?.purchases ?? [],
      });
    } catch {
      // silent
    }
  }, []);

  useEffect(() => {
    let alive = true;
    const autoPopupTimers = [];

    async function boot() {
      try {
        const initData = getInitData();
        const startParam =
          window.Telegram?.WebApp?.initDataUnsafe?.start_param ||
          new URLSearchParams(window.location.search).get("startapp") ||
          null;
        if (!initData) {
          throw new Error("Open NEXMINE from @GetNexMineBot inside Telegram.");
        }
        const authRes = await api.authTelegram(initData, startParam);
        const token =
          typeof authRes?.accessToken === "string" && authRes.accessToken.trim()
            ? authRes.accessToken.trim()
            : typeof authRes?.token === "string" && authRes.token.trim()
              ? authRes.token.trim()
              : "";
        if (!token) {
          throw new Error("Authentication failed: missing access token from server.");
        }
        setApiToken(token);
        if (!alive) return;

        const [meRes, streakRes] = await Promise.all([
          loadCore(),
          api.getStreak().catch(() => null),
        ]);
        if (!alive) return;
        setStreak(streakRes);
        setBootState("ready");

        // Auto-open daily streak popup (1.2s delay), then chain gift popup for new users
        const giftUnclaimed = !meRes?.user?.gift_claimed;
        const canClaimStreak = Boolean(
          streakRes?.canClaimToday ??
            (Array.isArray(streakRes?.days) && streakRes.days.some((d) => d.isToday && !d.claimed))
        );
        if (canClaimStreak) {
          autoPopupTimers.push(
            setTimeout(() => {
              if (alive) setShowStreak(true);
            }, 1200)
          );
        } else if (giftUnclaimed) {
          autoPopupTimers.push(
            setTimeout(() => {
              if (alive) setShowGift(true);
            }, 900)
          );
        }
      } catch (err) {
        if (!alive) return;
        setBootError(err?.message || "Failed to connect to NEXMINE.");
        setBootState("error");
      }
    }

    boot();
    return () => {
      alive = false;
      autoPopupTimers.forEach(clearTimeout);
      clearTimeout(toastTimer.current);
    };
  }, [loadCore]);

  // 1s live clock tick for countdowns & real-time hash counter
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  // Load tab data lazily on switch
  useEffect(() => {
    if (bootState !== "ready") return;
    if (tab === "team") loadReferrals();
    if (tab === "tasks") {
      loadTasks();
      loadReferrals();
      if (tasksSub === "history") loadHistory();
    }
    if (tab === "rank") {
      api.leaderboard().then((r) => setLeaderboard(r?.top ?? [])).catch(() => {});
    }
  }, [bootState, tab, tasksSub, loadReferrals, loadTasks, loadHistory]);

  const user = me?.user;
  const cfg = me?.config ?? {};
  const mining = me?.mining ?? null;
  const swapRate = Number(cfg.swapHashToTonRate ?? 11.5054);
  const multiplier = Number(cfg.miningRateMultiplier ?? 1);
  const sessionHours = Number(cfg.miningSessionHours ?? 24);
  const minWithdrawTon = Number(cfg.minWithdrawTon ?? 2.0);
  const requiredRefs = Number(cfg.withdrawRequiredRefs ?? me?.referrals?.requiredForWithdraw ?? 5);
  const qualifiedFriends = Number(me?.referrals?.qualified ?? 0);
  const botUsername = String(cfg.botUsername || "GetNexMineBot");
  const tgUser = getTelegramUser();

  const powerInfo = useMemo(() => powerBreakdownFromUser(user), [user]);
  const tier = useMemo(() => tierFromNova(user?.nova ?? 0), [user?.nova]);
  const hashesPerSession = useMemo(
    () =>
      MINING.hashesPerSession(
        {
          basePower: powerInfo.basePower,
          purchasedPower: powerInfo.purchasedPower,
          bonusPower: powerInfo.bonusPower,
        },
        multiplier,
        swapRate
      ),
    [powerInfo, multiplier, swapRate]
  );

  const tonPerDay = +(hashesPerSession * swapRate).toFixed(5);
  const tonPerHour = +(tonPerDay / 24).toFixed(6);
  const tonPerMonth = +(tonPerDay * 30).toFixed(4);
  const estTonBalance = +(Number(user?.ton_balance ?? 0) + Number(user?.hashes ?? 0) * swapRate).toFixed(5);

  // Live mining session progress & real-time ticking hash counter
  const miningTiming = useMemo(() => {
    if (!mining?.startedAt || !mining?.claimReadyAt) {
      return { active: false, claimable: false, progress: 0, remainingMs: 0, liveHashes: 0 };
    }
    const startMs = new Date(mining.startedAt).getTime();
    const endMs = new Date(mining.claimReadyAt).getTime();
    const durationMs = Math.max(1000, endMs - startMs);
    const elapsedMs = Math.min(durationMs, Math.max(0, nowMs - startMs));
    const remainingMs = Math.max(0, endMs - nowMs);
    const progress = elapsedMs / durationMs;
    const liveHashes = +(hashesPerSession * progress).toFixed(8);
    return {
      active: true,
      claimable: remainingMs === 0,
      progress,
      remainingMs,
      liveHashes,
    };
  }, [mining, nowMs, hashesPerSession]);

  const slotNextMs = me?.slots?.nextAvailableAt ? new Date(me.slots.nextAvailableAt).getTime() : 0;
  const slotCooldownMs = Math.max(0, slotNextMs - nowMs);

  const inviteLink = useMemo(() => {
    const tgId = user?.telegram_id ?? tgUser?.id ?? "";
    return `https://t.me/${botUsername}/app?startapp=ref_${tgId}`;
  }, [botUsername, user?.telegram_id, tgUser?.id]);

  // ── Actions ────────────────────────────────────────────────────────────────
  async function handleStartMining() {
    haptic("medium");
    setBusyAction("mine");
    try {
      await api.startMining();
      toast("Mining session started!", "ok");
      await loadCore();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleClaimMining() {
    haptic("heavy");
    setBusyAction("mine");
    try {
      const res = await api.claimMining();
      const earnedH = Number(res.hashesEarned ?? res.hashes_earned ?? 0);
      const earnedN = Number(res.novaEarned ?? res.nova_earned ?? 0);
      toast(`Claimed +${earnedH.toFixed(6)} H & +${earnedN} NXP!`, "gold");
      await loadCore();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleSwap(amountHashes) {
    const res = await api.swap(amountHashes);
    const tonOut = Number(res.tonReceived ?? res.ton_out ?? 0);
    toast(`Swapped for +${tonOut.toFixed(6)} TON!`, "ok");
    await loadCore();
  }

  async function handleWithdraw(amount, walletAddress) {
    await api.requestWithdraw(amount, walletAddress);
    toast("Withdrawal request submitted for admin review.", "gold");
    await Promise.all([loadCore(), loadHistory()]);
  }

  async function handleClaimGift() {
    await api.claimGift();
    await loadCore();
  }

  async function handleClaimStreak(day) {
    const res = await api.claimStreak(day);
    const updated = await api.getStreak().catch(() => streak);
    setStreak(updated);
    await loadCore();
    return res;
  }

  async function handleSpinSlots() {
    if (spinning || slotCooldownMs > 0) return;
    haptic("medium");
    setSpinning(true);
    setLastSlotWin(null);
    const ticker = setInterval(() => {
      const pool = SLOTS.SYMBOLS;
      setReels([
        pool[Math.floor(Math.random() * pool.length)],
        pool[Math.floor(Math.random() * pool.length)],
        pool[Math.floor(Math.random() * pool.length)],
      ]);
    }, 90);
    try {
      const res = await api.spinSlots();
      await new Promise((r) => setTimeout(r, 950));
      clearInterval(ticker);
      setReels(res.reels ?? ["N", "X", "M"]);
      setLastSlotWin(Number(res.reward ?? 0));
      if (Number(res.reward ?? 0) > 0) {
        toast(`Slots win: +${res.reward} NXP!`, "gold");
      } else {
        toast("No match this spin. Try again after cooldown!", "ok");
      }
      await loadCore();
    } catch (err) {
      clearInterval(ticker);
      toast(err.message, "err");
    } finally {
      setSpinning(false);
    }
  }

  async function handleRollDice() {
    if (rolling || me?.dice?.todayRolled) return;
    haptic("medium");
    setRolling(true);
    setLastDiceWin(null);
    try {
      const res = await api.rollDice();
      await new Promise((r) => setTimeout(r, 900));
      setDiceVal(Number(res.value ?? 6));
      setLastDiceWin(Number(res.reward ?? 0));
      toast(`Rolled ${res.value}! +${res.reward} NXP`, "gold");
      await loadCore();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setRolling(false);
    }
  }

  async function handleTaskClick(t) {
    if (t.url) safeOpenUrl(t.url);
    if (t.done ?? t.completed) return;
    setBusyAction(`task:${t.id}`);
    try {
      const res = await api.claimTask(t.id);
      toast(`Task completed: +${res.reward ?? t.reward} NXP!`, "gold");
      await Promise.all([loadTasks(), loadCore()]);
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleClaimMilestone(count) {
    setBusyAction(`ms:${count}`);
    try {
      const res = await api.claimMilestone(count);
      toast(`Milestone claimed: +${res.nova_awarded} NXP!`, "gold");
      await Promise.all([loadReferrals(), loadCore()]);
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleBuyTier(tierItem) {
    const dest = shopData?.walletAddress || shopData?.tonWalletAddress;
    if (!dest || !isValidTonAddress(dest)) {
      toast("Platform TON wallet is not configured yet.", "err");
      return;
    }
    if (!connectedAddress) {
      toast("Please connect your TON wallet first.", "gold");
      try {
        await tonConnectUI.openModal();
      } catch {
        // ignore modal close
      }
      return;
    }
    setBusyAction(`buy:${tierItem.id}`);
    try {
      const comment = `nexmine:${tierItem.id}:${user.id}`;
      const payload = buildTextCommentPayload(comment);
      const nanoton = String(Math.round(Number(tierItem.priceTon) * 1e9));
      const tx = await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 600,
        messages: [
          {
            address: dest,
            amount: nanoton,
            payload,
          },
        ],
      });
      const res = await api.buyShopTier(tierItem.id, tx.boc);
      toast(
        res.status === "confirmed"
          ? `Upgrade activated! +${fmtNum(tierItem.novaPower)} Power`
          : "Payment submitted for verification. You can also paste your explorer tx hash below to speed up review.",
        res.status === "confirmed" ? "gold" : "ok"
      );
      await loadCore();
    } catch (err) {
      toast(err?.message || "Transaction cancelled or failed.", "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleManualTxSubmit(tierItem) {
    const txHash = String(manualTxByTier[tierItem.id] || "").trim();
    if (txHash.length < 16) {
      toast("Paste a valid TON transaction hash.", "err");
      return;
    }
    setBusyAction(`manual:${tierItem.id}`);
    try {
      const res = await api.buyShopTier(tierItem.id, txHash);
      toast(
        res.status === "confirmed"
          ? `Verified! +${fmtNum(tierItem.novaPower)} Power`
          : "Submitted for verification review.",
        res.status === "confirmed" ? "gold" : "ok"
      );
      setManualTxByTier((prev) => ({ ...prev, [tierItem.id]: "" }));
      await loadCore();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyAction("");
    }
  }

  async function handleToggleMute() {
    const nextMuted = !user?.notifications_muted;
    try {
      await api.updatePreferences(nextMuted);
      setMe((prev) => (prev ? { ...prev, user: { ...prev.user, notifications_muted: nextMuted } } : prev));
      toast(nextMuted ? "Broadcast notifications muted." : "Broadcast notifications enabled.", "ok");
    } catch (err) {
      toast(err.message, "err");
    }
  }

  function handleCloseStreak() {
    setShowStreak(false);
    if (user && !user.gift_claimed) {
      setTimeout(() => setShowGift(true), 250);
    }
  }

  function handleShareInvite() {
    const msg = encodeURIComponent(`Join me on NEXMINE — Mine. Earn. Grow. Start your daily mining session now!`);
    const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(inviteLink)}&text=${msg}`;
    safeOpenUrl(shareUrl);
  }

  function handleCopyInvite() {
    copyText(inviteLink)
      .then(() => toast("Invite link copied!", "ok"))
      .catch(() => toast("Could not copy link.", "err"));
  }

  // ── Loading / Error splash ─────────────────────────────────────────────────
  if (bootState === "loading") {
    return (
      <div className="nm-outer">
        <div className="nm-shell">
          <div className="nm-grid-bg" />
          <div className="nm-splash">
            <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
            <div style={{ fontFamily: "var(--font-display)", fontSize: 22, fontWeight: 800, color: "var(--gold)", letterSpacing: "0.14em" }}>
              NEXMINE
            </div>
            <div className="nm-muted" style={{ fontSize: 13 }}>Initializing mining core...</div>
          </div>
        </div>
      </div>
    );
  }

  if (bootState === "error") {
    return (
      <div className="nm-outer">
        <div className="nm-shell">
          <div className="nm-grid-bg" />
          <div className="nm-splash">
            <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
            <div style={{ fontFamily: "var(--font-display)", fontSize: 18, color: "var(--red)" }}>
              Connection Error
            </div>
            <p className="nm-muted" style={{ fontSize: 13.5, maxWidth: 300, margin: 0 }}>{bootError}</p>
            <button type="button" className="nm-btn nm-btn-gold" onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        </div>
      </div>
    );
  }

  const pinnedAnnouncements = (me?.announcements ?? []).filter((a) => a.pinned);
  const tickerItems = leaderboard.slice(0, 12);

  return (
    <div className="nm-outer">
      <div className="nm-shell">
        <div className="nm-grid-bg" />
        <div className="nm-scanline" />

        {/* ── Sticky Top Header (No Admin link anywhere) ─────────────────── */}
        <header className="nm-header">
          <div className="nm-brand">
            <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
            <div className="nm-brand-text">
              <span className="nm-brand-name">{cfg.platformName || "NEXMINE"}</span>
              <span className="nm-brand-tag">{cfg.tagline || "Mine. Earn. Grow."}</span>
            </div>
          </div>
          <div className="nm-header-actions">
            <span className="nm-pill nm-pill-gold">⚡ {fmtNum(user?.nova ?? 0)} NXP</span>
            <button
              type="button"
              className="nm-pill-btn"
              onClick={() => setShowWithdraw(true)}
            >
              Withdraw
            </button>
            <button
              type="button"
              className={`nm-icon-btn ${tab === "tasks" && tasksSub === "history" ? "active" : ""}`}
              aria-label="Account & History"
              onClick={() => {
                setTab("tasks");
                setTasksSub("history");
              }}
            >
              <Icon name="history" size={16} />
            </button>
          </div>
        </header>

        {/* ── Toast ──────────────────────────────────────────────────────── */}
        {toastMsg && (
          <div className={`nm-toast ${toastMsg.kind}`} role="status">
            {toastMsg.message}
          </div>
        )}

        {/* ── Main Content ───────────────────────────────────────────────── */}
        <main className="nm-main">
          {cfg.maintenanceMode && (
            <div className="nm-banner warn">
              <strong>Maintenance:</strong> {cfg.maintenanceMessage || "Platform is undergoing scheduled maintenance."}
            </div>
          )}

          {pinnedAnnouncements.map((a) => (
            <div key={a.id} className="nm-banner">
              <strong className="nm-gold">{a.title}:</strong> {a.body}
            </div>
          ))}

          {/* ══════════════════ TAB: HOME (NEX) ══════════════════════════ */}
          {tab === "home" && (
            <>
              {user && !user.gift_claimed && (
                <div className="nm-banner gift" onClick={() => setShowGift(true)}>
                  <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                    <span style={{ fontSize: 28 }}>🎁</span>
                    <div>
                      <div style={{ fontFamily: "var(--font-display)", fontSize: 11.5, color: "var(--gold)" }}>
                        WELCOME GIFT READY
                      </div>
                      <div className="nm-muted" style={{ fontSize: 12.5 }}>
                        Tap to open your {Number(cfg.welcomeTon ?? 1.5).toFixed(2)} TON starter gift!
                      </div>
                    </div>
                  </div>
                  <span className="nm-btn nm-btn-gold nm-btn-sm">OPEN</span>
                </div>
              )}

              {/* 270px Rotating Circular NEX Mining Core */}
              <div className="nm-core-wrap">
                <div className="nm-core-outer">
                  <div
                    className={`nm-core-ring-conic ${
                      miningTiming.claimable ? "claimable" : miningTiming.active ? "" : "idle"
                    }`}
                  />
                  <div className="nm-core-ring-mask" />
                  <div className="nm-core-pulse-ring" />
                  <div className="nm-core-inner">
                    <div className="nm-tier-badge">
                      <span>{tier.emoji}</span>
                      <span>{tier.label}</span>
                    </div>
                    <div className="nm-dim" style={{ fontSize: 10, letterSpacing: "0.08em", textTransform: "uppercase" }}>
                      TON Balance
                    </div>
                    <div className="nm-core-ton">{Number(user?.ton_balance ?? 0).toFixed(5)}</div>
                    <div className="nm-core-rate">
                      +{hashesPerSession.toFixed(6)} H / {sessionHours}h
                    </div>
                    <div className="nm-core-meta">
                      <div>
                        <span>Power</span>
                        <strong className="nm-gold">{fmtNum(powerInfo.total)}</strong>
                      </div>
                      <div>
                        <span>Referrals</span>
                        <strong className="nm-green">{qualifiedFriends} / {requiredRefs}</strong>
                      </div>
                    </div>
                  </div>
                </div>
              </div>

              {/* NXP Balance + 1H / 1D / 30D Earning Rate Cards + Quick Actions */}
              <div className="nm-card nm-card-gold">
                <div className="nm-row" style={{ marginBottom: 10 }}>
                  <div>
                    <div className="nm-stat-label">NXP Balance</div>
                    <div className="nm-mono nm-gold" style={{ fontSize: 22, fontWeight: 700 }}>
                      {fmtNum(user?.nova ?? 0)} NXP
                    </div>
                  </div>
                  <div style={{ textAlign: "right" }}>
                    <div className="nm-stat-label">Est. Total Value</div>
                    <div className="nm-mono nm-green" style={{ fontSize: 13.5, fontWeight: 600 }}>
                      ≈ {estTonBalance.toFixed(4)} TON
                    </div>
                  </div>
                </div>

                <div className="nm-grid-3" style={{ marginBottom: 10 }}>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">1H Rate</div>
                    <div className="nm-stat-val nm-green">+{tonPerHour.toFixed(5)}</div>
                  </div>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">1D Rate</div>
                    <div className="nm-stat-val nm-gold">+{tonPerDay.toFixed(4)}</div>
                  </div>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">30D Est</div>
                    <div className="nm-stat-val">+{tonPerMonth.toFixed(3)}</div>
                  </div>
                </div>

                <div className="nm-grid-2">
                  <button type="button" className="nm-btn nm-btn-outline-gold nm-btn-sm" onClick={() => setTab("shop")}>
                    <Icon name="zap" size={14} /> Add Power
                  </button>
                  <button
                    type="button"
                    className="nm-btn nm-btn-sm"
                    onClick={() => {
                      setTab("tasks");
                      setTasksSub("tasks");
                    }}
                  >
                    <Icon name="tasks" size={14} /> Free NXP
                  </button>
                </div>
              </div>

              {/* HASHES MINED Card + Live Counter + Start/Claim + Swap */}
              <div className="nm-card nm-card-green">
                <div className="nm-row" style={{ marginBottom: 6 }}>
                  <span className="nm-card-title" style={{ margin: 0, color: "var(--green)" }}>
                    Hashes Mined
                  </span>
                  <span className="nm-mono nm-gold" style={{ fontSize: 11.5 }}>
                    {miningTiming.active
                      ? miningTiming.claimable
                        ? "READY TO CLAIM"
                        : fmtCountdown(miningTiming.remainingMs)
                      : "IDLE"}
                  </span>
                </div>

                <div className="nm-mono" style={{ fontSize: 22, fontWeight: 700, color: "var(--text)", marginBottom: 4 }}>
                  {(Number(user?.hashes ?? 0) + (miningTiming.active ? miningTiming.liveHashes : 0)).toFixed(8)}{" "}
                  <span className="nm-green" style={{ fontSize: 13 }}>H</span>
                </div>
                <div className="nm-muted" style={{ fontSize: 12, marginBottom: 10 }}>
                  Wallet: <span className="nm-mono">{Number(user?.hashes ?? 0).toFixed(8)} H</span>
                  {miningTiming.active && (
                    <>
                      {" · "}Session:{" "}
                      <span className="nm-mono nm-green">+{miningTiming.liveHashes.toFixed(8)} H</span>
                    </>
                  )}
                </div>

                <div className="nm-progress" style={{ marginBottom: 12 }}>
                  <div
                    className="nm-progress-fill"
                    style={{ width: `${Math.round((miningTiming.active ? miningTiming.progress : 0) * 100)}%` }}
                  />
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {!miningTiming.active ? (
                    <button
                      type="button"
                      className="nm-btn nm-btn-green nm-btn-full"
                      disabled={busyAction === "mine" || !cfg.miningEnabled || cfg.maintenanceMode}
                      onClick={handleStartMining}
                    >
                      {busyAction === "mine" ? "Starting..." : "Start Mining Session"}
                    </button>
                  ) : miningTiming.claimable ? (
                    <button
                      type="button"
                      className="nm-btn nm-btn-gold nm-btn-full"
                      disabled={busyAction === "mine" || cfg.maintenanceMode}
                      onClick={handleClaimMining}
                    >
                      {busyAction === "mine" ? "Claiming..." : `Claim +${hashesPerSession.toFixed(6)} H & +${cfg.miningNovaPerClaim ?? 1300} NXP`}
                    </button>
                  ) : (
                    <button type="button" className="nm-btn nm-btn-full" disabled>
                      Mining Active · {fmtCountdown(miningTiming.remainingMs)} Left
                    </button>
                  )}

                  <button
                    type="button"
                    className="nm-btn nm-btn-swap nm-btn-full"
                    onClick={() => setShowSwap(true)}
                  >
                    <Icon name="swap" size={16} /> Swap Hashes → TON
                  </button>
                </div>

                <div className="nm-row" style={{ marginTop: 10, fontSize: 12 }}>
                  <button
                    type="button"
                    style={{ border: "none", background: "none", color: "var(--gold)", padding: 0, fontWeight: 600 }}
                    onClick={() => setShowStreak(true)}
                  >
                    🔥 Daily Check-In {streak?.canClaimToday ? "(Ready!)" : ""}
                  </button>
                  <span className="nm-dim">
                    Base {fmtNum(powerInfo.basePower)} · Shop {fmtNum(powerInfo.purchasedPower)}
                  </span>
                </div>
              </div>

              {/* Scrolling Ticker (Real DB Data Only) */}
              {tickerItems.length > 0 ? (
                <div className="nm-ticker-wrap" aria-label="Top miners ticker">
                  <div className="nm-ticker-track">
                    {[...tickerItems, ...tickerItems].map((u, idx) => (
                      <span key={`${u.rank}-${idx}`} className="nm-ticker-item">
                        #{u.rank} <strong>{u.username}</strong> · {fmtNum(u.miningPower)} PWR
                      </span>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="nm-card" style={{ padding: "8px 12px", textAlign: "center", fontSize: 12 }}>
                  <span className="nm-muted">Live miner ticker will populate as verified miners climb the leaderboard.</span>
                </div>
              )}

              {/* Live Activity Feed (Real DB Data Only) */}
              <div className="nm-card">
                <div className="nm-card-title">Live Activity Feed</div>
                {activity.length === 0 ? (
                  <div className="nm-muted" style={{ fontSize: 12.5 }}>
                    No recent platform activity recorded yet. Start mining or complete a task to appear here!
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    {activity.slice(0, 6).map((item) => (
                      <div key={item.id} className="nm-activity-item">
                        <span>{describeActivity(item)}</span>
                        <span className="nm-dim nm-mono" style={{ fontSize: 10 }}>
                          {new Date(item.created_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ══════════════════ TAB: SHOP ════════════════════════════════ */}
          {tab === "shop" && (
            <>
              <div className="nm-card nm-card-gold" style={{ textAlign: "center" }}>
                <div className="nm-card-title" style={{ marginBottom: 4 }}>Mining Power Upgrades</div>
                <p className="nm-muted" style={{ fontSize: 13, margin: "0 0 12px" }}>
                  Boost your daily hash rate permanently with verified TON upgrades. Shop power stacks on top of your base NXP tier.
                </p>
                <div className="nm-ton-wrap">
                  <TonConnectButton />
                </div>
                {connectedAddress && (
                  <div className="nm-mono nm-green" style={{ fontSize: 11, marginTop: 8 }}>
                    Connected: {connectedAddress.slice(0, 8)}...{connectedAddress.slice(-6)}
                  </div>
                )}
              </div>

              {(shopData?.tiers ?? []).length === 0 ? (
                <div className="nm-card" style={{ textAlign: "center" }}>
                  <div className="nm-muted">No upgrade packs are currently available.</div>
                </div>
              ) : (
                (shopData.tiers ?? []).map((tierItem) => (
                  <div key={tierItem.id} className={`nm-shop-card ${tierItem.hot ? "hot" : ""}`}>
                    {tierItem.hot && <span className="nm-badge">BEST VALUE</span>}
                    <div className="nm-row" style={{ marginBottom: 8 }}>
                      <div>
                        <div style={{ fontFamily: "var(--font-display)", fontSize: 16, fontWeight: 800, color: "var(--text)" }}>
                          {tierItem.label}
                        </div>
                        <div className="nm-mono nm-gold" style={{ fontSize: 12 }}>
                          +{fmtNum(tierItem.novaPower)} Power & NXP
                        </div>
                      </div>
                      <div style={{ textAlign: "right", paddingRight: tierItem.hot ? 0 : 0 }}>
                        <div className="nm-mono nm-green" style={{ fontSize: 17, fontWeight: 700 }}>
                          {tierItem.priceTon} TON
                        </div>
                      </div>
                    </div>

                    <div className="nm-grid-2" style={{ marginBottom: 10 }}>
                      <div className="nm-stat-box">
                        <div className="nm-stat-label">Est. Daily</div>
                        <div className="nm-stat-val nm-green">+{Number(tierItem.dailyTon ?? 0).toFixed(5)} TON</div>
                      </div>
                      <div className="nm-stat-box">
                        <div className="nm-stat-label">Est. 30 Days</div>
                        <div className="nm-stat-val nm-gold">+{Number(tierItem.monthTon ?? 0).toFixed(4)} TON</div>
                      </div>
                    </div>

                    <button
                      type="button"
                      className={`nm-btn nm-btn-full ${tierItem.hot ? "nm-btn-gold" : "nm-btn-green"}`}
                      disabled={busyAction === `buy:${tierItem.id}` || cfg.maintenanceMode}
                      onClick={() => handleBuyTier(tierItem)}
                    >
                      <Icon name="wallet" size={15} />
                      {busyAction === `buy:${tierItem.id}` ? "Confirm in Wallet..." : `Buy for ${tierItem.priceTon} TON`}
                    </button>

                    <details style={{ marginTop: 8 }}>
                      <summary className="nm-dim" style={{ fontSize: 11.5, cursor: "pointer" }}>
                        Already paid? Submit tx hash manually
                      </summary>
                      <div style={{ display: "flex", gap: 6, marginTop: 6 }}>
                        <input
                          className="nm-input"
                          style={{ padding: "8px 10px", fontSize: 11.5 }}
                          placeholder="TON tx hash"
                          value={manualTxByTier[tierItem.id] || ""}
                          onChange={(e) =>
                            setManualTxByTier((prev) => ({ ...prev, [tierItem.id]: e.target.value }))
                          }
                        />
                        <button
                          type="button"
                          className="nm-btn nm-btn-sm nm-btn-outline-gold"
                          disabled={busyAction === `manual:${tierItem.id}`}
                          onClick={() => handleManualTxSubmit(tierItem)}
                        >
                          Verify
                        </button>
                      </div>
                    </details>
                  </div>
                ))
              )}
            </>
          )}

          {/* ══════════════════ TAB: RANK ════════════════════════════════ */}
          {tab === "rank" && (
            <>
              <div className="nm-card nm-card-gold">
                <div className="nm-card-title" style={{ marginBottom: 4 }}>Global Mining Leaderboard</div>
                <div className="nm-muted" style={{ fontSize: 12.5 }}>
                  Top 50 active miners ranked by total verified mining power.
                </div>
              </div>

              {leaderboard.length === 0 ? (
                <div className="nm-card" style={{ textAlign: "center" }}>
                  <div className="nm-muted">No active miners ranked yet. Start mining to take #1!</div>
                </div>
              ) : (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {leaderboard.map((row) => {
                    const isMe =
                      (user?.username && row.username === user.username) ||
                      (user?.first_name && row.username === user.first_name);
                    return (
                      <div key={`${row.rank}-${row.username}`} className={`nm-list-item ${isMe ? "me" : ""}`}>
                        <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0 }}>
                          <span
                            className="nm-mono"
                            style={{
                              width: 26,
                              textAlign: "center",
                              fontWeight: 700,
                              color: row.rank === 1 ? "var(--gold)" : row.rank <= 3 ? "var(--green)" : "var(--text-muted)",
                            }}
                          >
                            {row.rank === 1 ? "👑" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : `#${row.rank}`}
                          </span>
                          <Avatar name={row.username} url={row.photoUrl} />
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 14, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                              {row.username} {isMe ? <span className="nm-gold">(You)</span> : null}
                            </div>
                            <div className="nm-mono nm-dim" style={{ fontSize: 11 }}>
                              {Number(row.dailyRate ?? 0).toFixed(5)} H/day
                            </div>
                          </div>
                        </div>
                        <div className="nm-mono nm-gold" style={{ fontSize: 13, fontWeight: 700, flexShrink: 0 }}>
                          {fmtNum(row.miningPower)}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* ══════════════════ TAB: TEAM ════════════════════════════════ */}
          {tab === "team" && (
            <>
              <div className="nm-card nm-card-gold">
                <div className="nm-card-title">Invite Friends & Earn</div>
                <p className="nm-muted" style={{ fontSize: 13, margin: "0 0 10px" }}>
                  Earn{" "}
                  <strong className="nm-green">
                    {Number(referrals?.referralTonBonus ?? cfg.referralTon ?? 0.005)} TON
                  </strong>
                  {Number(referrals?.referralNovaBonus ?? 0) > 0
                    ? ` + ${fmtNum(referrals.referralNovaBonus)} NXP`
                    : ""}{" "}
                  per friend who joins with your link. Friends qualify as active after mining{" "}
                  <strong className="nm-gold">
                    {referrals?.activeDaysRequired ?? me?.referrals?.activeDaysRequired ?? 10} days
                  </strong>{" "}
                  this month.
                </p>

                <div className="nm-grid-4" style={{ marginBottom: 12 }}>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">Referred</div>
                    <div className="nm-stat-val">{referrals?.total ?? me?.referrals?.total ?? 0}</div>
                  </div>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">Valid</div>
                    <div className="nm-stat-val nm-green">{referrals?.qualified ?? qualifiedFriends}</div>
                  </div>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">Pending</div>
                    <div className="nm-stat-val nm-gold">{referrals?.pending ?? 0}</div>
                  </div>
                  <div className="nm-stat-box">
                    <div className="nm-stat-label">Earned</div>
                    <div className="nm-stat-val nm-green">{Number(referrals?.totalTonEarned ?? 0).toFixed(3)}</div>
                  </div>
                </div>

                <div className="nm-grid-2">
                  <button type="button" className="nm-btn nm-btn-gold nm-btn-sm" onClick={handleShareInvite}>
                    <Icon name="share" size={14} /> Share Link
                  </button>
                  <button type="button" className="nm-btn nm-btn-outline-gold nm-btn-sm" onClick={handleCopyInvite}>
                    <Icon name="copy" size={14} /> Copy Link
                  </button>
                </div>
              </div>

              <div className="nm-card">
                <div className="nm-card-title">Your Team ({referrals?.list?.length ?? 0})</div>
                {!referrals || (referrals.list ?? []).length === 0 ? (
                  <div className="nm-muted" style={{ fontSize: 13 }}>
                    No referrals yet. Share your link to grow your team and unlock TON withdrawals ({qualifiedFriends}/{requiredRefs}).
                  </div>
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    {referrals.list.map((r) => {
                      const name = r.referred?.first_name || r.referred?.username || "Miner";
                      return (
                        <div key={r.id} className="nm-list-item">
                          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                            <Avatar name={name} url={r.referred?.photo_url} />
                            <div>
                              <div style={{ fontWeight: 700 }}>{name}</div>
                              <div className="nm-dim nm-mono" style={{ fontSize: 11 }}>
                                {r.active_days_this_month ?? 0} / {referrals.activeDaysRequired} active days
                              </div>
                            </div>
                          </div>
                          <span
                            className="nm-pill"
                            style={{
                              borderColor: r.status === "active" ? "var(--border-green)" : "var(--border-gold)",
                              color: r.status === "active" ? "var(--green)" : "var(--gold)",
                            }}
                          >
                            {r.status}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </>
          )}

          {/* ══════════════════ TAB: TASKS (Games/Tasks/Milestones/History) */}
          {tab === "tasks" && (
            <>
              <div className="nm-subtabs">
                {[
                  { id: "games", label: "Games" },
                  { id: "tasks", label: "Tasks" },
                  { id: "milestones", label: "Goals" },
                  { id: "history", label: "History" },
                ].map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className={`nm-subtab ${tasksSub === s.id ? "active" : ""}`}
                    onClick={() => setTasksSub(s.id)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>

              {/* ── Sub-tab: Games ─────────────────────────────────────── */}
              {tasksSub === "games" && (
                <>
                  {/* Fruit Slots */}
                  <div className="nm-card nm-card-gold">
                    <div className="nm-row">
                      <span className="nm-card-title" style={{ margin: 0 }}>NEX Fruit Slots</span>
                      <span className="nm-mono nm-dim" style={{ fontSize: 11 }}>
                        {slotCooldownMs > 0 ? `Next: ${fmtCountdown(slotCooldownMs)}` : "READY"}
                      </span>
                    </div>

                    <div className="nm-reels">
                      {reels.map((sym, idx) => (
                        <div key={idx} className={`nm-reel ${spinning ? "spinning" : ""}`}>
                          <span className="nm-reel-sym">{getSlotEmoji(sym)}</span>
                        </div>
                      ))}
                    </div>

                    {lastSlotWin !== null && (
                      <div className="nm-banner" style={{ textAlign: "center", marginBottom: 10 }}>
                        {lastSlotWin > 0 ? (
                          <strong className="nm-green">You won +{lastSlotWin} NXP!</strong>
                        ) : (
                          <span className="nm-muted">No match this round.</span>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      className="nm-btn nm-btn-gold nm-btn-full"
                      disabled={spinning || slotCooldownMs > 0 || !cfg.slotsEnabled || cfg.maintenanceMode}
                      onClick={handleSpinSlots}
                    >
                      {!cfg.slotsEnabled
                        ? "Slots Paused"
                        : spinning
                        ? "Spinning..."
                        : slotCooldownMs > 0
                        ? `Cooldown ${fmtCountdown(slotCooldownMs)}`
                        : "Spin Slots"}
                    </button>

                    <div className="nm-payout-grid">
                      {Object.entries(SLOTS.SYMBOL_META).map(([k, meta]) => (
                        <div key={k} className="nm-payout-row">
                          <span>{meta.emoji}{meta.emoji}{meta.emoji}</span>
                          <span className="nm-gold">+{meta.triple} NXP</span>
                        </div>
                      ))}
                      <div className="nm-payout-row" style={{ gridColumn: "1 / -1" }}>
                        <span>Any 2 Matching</span>
                        <span className="nm-green">+{SLOTS.TWO_MATCH_REWARD} NXP</span>
                      </div>
                    </div>
                  </div>

                  {/* Daily Roll Dice */}
                  <div className="nm-card nm-card-green">
                    <div className="nm-row">
                      <span className="nm-card-title" style={{ margin: 0, color: "var(--green)" }}>
                        Daily Roll Dice
                      </span>
                      <span className="nm-mono nm-dim" style={{ fontSize: 11 }}>
                        {me?.dice?.todayRolled ? "CLAIMED TODAY" : "1 ROLL / DAY"}
                      </span>
                    </div>

                    <div className="nm-dice-stage">
                      <div className={rolling ? "nm-dice-rolling" : ""}>
                        <DiceFace value={diceVal} size={86} />
                      </div>
                    </div>

                    {(lastDiceWin !== null || me?.dice?.todayRolled) && (
                      <div className="nm-banner" style={{ textAlign: "center", marginBottom: 10 }}>
                        Today’s Roll:{" "}
                        <strong className="nm-gold">{me?.dice?.todayValue ?? diceVal}</strong> · Reward:{" "}
                        <strong className="nm-green">+{lastDiceWin ?? me?.dice?.todayReward ?? 0} NXP</strong>
                      </div>
                    )}

                    <button
                      type="button"
                      className="nm-btn nm-btn-green nm-btn-full"
                      disabled={rolling || Boolean(me?.dice?.todayRolled) || !cfg.diceEnabled || cfg.maintenanceMode}
                      onClick={handleRollDice}
                    >
                      {!cfg.diceEnabled
                        ? "Dice Paused"
                        : rolling
                        ? "Rolling..."
                        : me?.dice?.todayRolled
                        ? "Come Back Tomorrow"
                        : "Roll Daily Die"}
                    </button>

                    <div className="nm-payout-grid">
                      {[1, 2, 3, 4, 5, 6].map((v) => (
                        <div key={v} className="nm-payout-row">
                          <span>Roll {v}</span>
                          <span className="nm-gold">+{DICE.rewardFor(v)} NXP</span>
                        </div>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* ── Sub-tab: Tasks ─────────────────────────────────────── */}
              {tasksSub === "tasks" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {tasks.length === 0 ? (
                    <div className="nm-card" style={{ textAlign: "center" }}>
                      <div className="nm-muted">No active tasks available right now.</div>
                    </div>
                  ) : (
                    tasks.map((t) => (
                      <div key={t.id} className="nm-card" style={{ padding: 12 }}>
                        <div className="nm-row">
                          <div style={{ minWidth: 0 }}>
                            <div style={{ fontWeight: 700, fontSize: 14.5 }}>{t.label}</div>
                            {t.description && (
                              <div className="nm-muted" style={{ fontSize: 12 }}>{t.description}</div>
                            )}
                            <div className="nm-mono nm-gold" style={{ fontSize: 12, marginTop: 3 }}>
                              +{fmtNum(t.reward)} NXP
                            </div>
                          </div>
                          {(() => {
                            const isDone = Boolean(t.done ?? t.completed);
                            return (
                              <button
                                type="button"
                                className={`nm-btn nm-btn-sm ${isDone ? "" : "nm-btn-green"}`}
                                disabled={isDone || busyAction === `task:${t.id}`}
                                onClick={() => handleTaskClick(t)}
                              >
                                {isDone ? "Done ✓" : busyAction === `task:${t.id}` ? "..." : t.action || "Claim"}
                              </button>
                            );
                          })()}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              )}

              {/* ── Sub-tab: Milestones ────────────────────────────────── */}
              {tasksSub === "milestones" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {(referrals?.milestones ?? []).map((m) => {
                    const claimed = milestonesClaimed.includes(m.count);
                    const validRefs = referrals?.qualified ?? qualifiedFriends;
                    const unlocked = validRefs >= m.count;
                    const pct = Math.min(100, (validRefs / Math.max(1, m.count)) * 100);
                    return (
                      <div key={m.count} className={`nm-card ${unlocked && !claimed ? "nm-card-gold" : ""}`}>
                        <div className="nm-row" style={{ marginBottom: 6 }}>
                          <div>
                            <div style={{ fontFamily: "var(--font-display)", fontSize: 13 }}>
                              {m.count} Active Friend{m.count === 1 ? "" : "s"}
                            </div>
                            <div className="nm-mono nm-gold" style={{ fontSize: 12 }}>
                              Reward: +{fmtNum(m.reward)} NXP
                            </div>
                          </div>
                          <button
                            type="button"
                            className={`nm-btn nm-btn-sm ${claimed ? "" : unlocked ? "nm-btn-gold" : ""}`}
                            disabled={claimed || !unlocked || busyAction === `ms:${m.count}`}
                            onClick={() => handleClaimMilestone(m.count)}
                          >
                            {claimed ? "Claimed ✓" : unlocked ? "Claim" : <><Icon name="lock" size={12} /> {validRefs}/{m.count}</>}
                          </button>
                        </div>
                        <div className="nm-progress">
                          <div className="nm-progress-fill" style={{ width: `${pct}%` }} />
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* ── Sub-tab: History & Account ─────────────────────────── */}
              {tasksSub === "history" && (
                <>
                  <div className="nm-card">
                    <div className="nm-row">
                      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                        <Avatar name={user?.first_name || user?.username} url={user?.photo_url} />
                        <div>
                          <div style={{ fontWeight: 700 }}>{user?.first_name || user?.username || "Miner"}</div>
                          <div className="nm-mono nm-dim" style={{ fontSize: 11 }}>
                            TG #{user?.telegram_id} · @{user?.username || "no_username"}
                          </div>
                        </div>
                      </div>
                      <button
                        type="button"
                        className={`nm-btn nm-btn-sm ${user?.notifications_muted ? "" : "nm-btn-outline-gold"}`}
                        onClick={handleToggleMute}
                      >
                        <Icon name="bell" size={13} /> {user?.notifications_muted ? "Muted" : "Alerts On"}
                      </button>
                    </div>
                  </div>

                  <div className="nm-subtabs">
                    {[
                      { id: "ledger", label: "Ledger" },
                      { id: "mining", label: "Mining" },
                      { id: "withdrawals", label: "Payouts" },
                      { id: "purchases", label: "Orders" },
                    ].map((h) => (
                      <button
                        key={h.id}
                        type="button"
                        className={`nm-subtab ${histSub === h.id ? "active" : ""}`}
                        onClick={() => setHistSub(h.id)}
                      >
                        {h.label}
                      </button>
                    ))}
                  </div>

                  <div style={{ display: "flex", flexDirection: "column", gap: 7 }}>
                    {histSub === "ledger" &&
                      (historyData.ledger.length === 0 ? (
                        <div className="nm-card nm-muted" style={{ textAlign: "center" }}>No ledger entries yet.</div>
                      ) : (
                        historyData.ledger.map((l) => (
                          <div key={l.id} className="nm-list-item">
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 13 }}>{l.description || l.tx_type}</div>
                              <div className="nm-dim nm-mono" style={{ fontSize: 10.5 }}>{fmtShortDate(l.created_at)}</div>
                            </div>
                            <div className={`nm-mono ${Number(l.amount) >= 0 ? "nm-green" : "nm-red"}`} style={{ fontSize: 12.5, fontWeight: 700 }}>
                              {Number(l.amount) >= 0 ? "+" : ""}
                              {fmtNum(l.amount, l.asset === "NOVA" ? 0 : 4)} {l.asset === "NOVA" ? "NXP" : l.asset}
                            </div>
                          </div>
                        ))
                      ))}

                    {histSub === "mining" &&
                      (historyData.mining.length === 0 ? (
                        <div className="nm-card nm-muted" style={{ textAlign: "center" }}>No mining sessions yet.</div>
                      ) : (
                        historyData.mining.map((s) => (
                          <div key={s.id} className="nm-list-item">
                            <div>
                              <div style={{ fontWeight: 600, fontSize: 13 }}>
                                {s.claimed_at ? "Claimed Session" : "Active Session"}
                              </div>
                              <div className="nm-dim nm-mono" style={{ fontSize: 10.5 }}>{fmtShortDate(s.started_at)}</div>
                            </div>
                            <div className="nm-mono nm-green" style={{ fontSize: 12.5, fontWeight: 700 }}>
                              {s.claimed_at ? `+${Number(s.hashes_earned ?? 0).toFixed(6)} H` : "Running"}
                            </div>
                          </div>
                        ))
                      ))}

                    {histSub === "withdrawals" &&
                      (historyData.withdrawals.length === 0 ? (
                        <div className="nm-card nm-muted" style={{ textAlign: "center" }}>No withdrawal requests yet.</div>
                      ) : (
                        historyData.withdrawals.map((w) => (
                          <div key={w.id} className="nm-list-item">
                            <div>
                              <div className="nm-mono" style={{ fontWeight: 700, fontSize: 13 }}>
                                {Number(w.amount_ton).toFixed(4)} TON
                              </div>
                              <div className="nm-dim nm-mono" style={{ fontSize: 10.5 }}>
                                {String(w.wallet_address).slice(0, 12)}... · {fmtShortDate(w.requested_at)}
                              </div>
                            </div>
                            <span className="nm-pill">{w.status}</span>
                          </div>
                        ))
                      ))}

                    {histSub === "purchases" &&
                      (historyData.purchases.length === 0 ? (
                        <div className="nm-card nm-muted" style={{ textAlign: "center" }}>No shop orders yet.</div>
                      ) : (
                        historyData.purchases.map((p) => (
                          <div key={p.id} className="nm-list-item">
                            <div>
                              <div style={{ fontWeight: 700, fontSize: 13 }}>{p.tier_id}</div>
                              <div className="nm-dim nm-mono" style={{ fontSize: 10.5 }}>
                                {p.ton_paid} TON · {fmtShortDate(p.created_at)}
                              </div>
                            </div>
                            <span className="nm-pill">{p.status}</span>
                          </div>
                        ))
                      ))}
                  </div>
                </>
              )}
            </>
          )}
        </main>

        {/* ── 5-Item Bottom Nav with Elevated Center NEX Button ──────────── */}
        <nav className="nm-nav-wrap" aria-label="Primary navigation">
          <div className="nm-nav">
            <button type="button" className={`nm-nav-item ${tab === "shop" ? "active" : ""}`} onClick={() => setTab("shop")}>
              <Icon name="shop" size={19} />
              <span>Shop</span>
            </button>
            <button type="button" className={`nm-nav-item ${tab === "rank" ? "active" : ""}`} onClick={() => setTab("rank")}>
              <Icon name="rank" size={19} />
              <span>Rank</span>
            </button>
            <button type="button" className={`nm-nav-center ${tab === "home" ? "active" : ""}`} onClick={() => setTab("home")}>
              <span className="nm-nav-orb">NEX</span>
            </button>
            <button type="button" className={`nm-nav-item ${tab === "team" ? "active" : ""}`} onClick={() => setTab("team")}>
              <Icon name="team" size={19} />
              <span>Team</span>
            </button>
            <button type="button" className={`nm-nav-item ${tab === "tasks" ? "active" : ""}`} onClick={() => setTab("tasks")}>
              <Icon name="tasks" size={19} />
              <span>Tasks</span>
            </button>
          </div>
        </nav>

        {/* ── Modals & Popups ────────────────────────────────────────────── */}
        {showGift && (
          <GiftPopup
            welcomeTon={cfg.welcomeTon ?? 1.5}
            onClaim={handleClaimGift}
            onClose={() => setShowGift(false)}
          />
        )}

        {showStreak && streak && (
          <StreakPopup
            streak={streak}
            onClaim={handleClaimStreak}
            onClose={handleCloseStreak}
          />
        )}

        {showSwap && (
          <SwapModal
            hashes={user?.hashes ?? 0}
            swapRate={swapRate}
            enabled={cfg.swapEnabled !== false && !cfg.maintenanceMode}
            onSwap={handleSwap}
            onClose={() => setShowSwap(false)}
          />
        )}

        {showWithdraw && (
          <WithdrawModal
            tonBalance={user?.ton_balance ?? 0}
            minWithdrawTon={minWithdrawTon}
            qualifiedFriends={qualifiedFriends}
            requiredRefs={requiredRefs}
            connectedAddress={connectedAddress}
            enabled={cfg.withdrawalsEnabled !== false && !cfg.maintenanceMode}
            onWithdraw={handleWithdraw}
            onGoSwap={() => setShowSwap(true)}
            onInvite={() => setTab("team")}
            onClose={() => setShowWithdraw(false)}
          />
        )}
      </div>
    </div>
  );
}
