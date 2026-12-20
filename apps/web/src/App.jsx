import { useState, useEffect, useCallback, useRef } from "react";
import { useTonConnectUI, useTonAddress } from "@tonconnect/ui-react";
import {
  BRAND,
  MINING,
  NOVA_POWER_TIERS,
  REFERRAL_MILESTONES,
  SWAP,
  miningPowerFromNova,
  tierFromNova,
} from "@novamine/shared";
import { api } from "./lib/api.js";
import { authenticate } from "./lib/auth.js";
import { getTelegramUser } from "./lib/telegram.js";
import { supabase } from "./lib/supabase.js";
import { Icon, DiceSvg } from "./components/Icons.jsx";

function fmtDuration(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

function fmtDate(iso) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return String(iso).slice(0, 16);
  }
}

function shortAddr(addr) {
  if (!addr) return "";
  return addr.length > 14 ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : addr;
}

const TX_LABELS = {
  welcome_bonus: "Welcome bonus",
  mining_claim: "Mining claim",
  referral_bonus: "Referral bonus",
  referral_milestone: "Invite milestone",
  streak_reward: "Daily check-in",
  slot_win: "Slot reward",
  dice_roll: "Daily dice",
  task_reward: "Task reward",
  swap_debit: "Swap sent",
  swap_credit: "Swap received",
  shop_purchase: "Power upgrade",
  deposit_ton: "TON deposit",
  withdraw_debit: "Withdrawal request",
  withdraw_refund: "Withdrawal refund",
  ad_reward: "Rewarded ad",
  admin_adjustment: "Admin adjustment",
};

export default function App() {
  const [tab, setTab] = useState("home");
  const [accountSubTab, setAccountSubTab] = useState("ledger");
  const [loading, setLoading] = useState(true);
  const [authError, setAuthError] = useState(null);
  const [toast, setToast] = useState(null);
  const toastTimer = useRef(null);

  const [user, setUser] = useState(null);
  const [platformCfg, setPlatformCfg] = useState({
    platformName: BRAND.NAME,
    tagline: BRAND.TAGLINE,
    botUsername: BRAND.BOT_USERNAME,
    maintenanceMode: false,
    maintenanceMessage: "",
    miningEnabled: true,
    miningSessionHours: 24,
    miningNovaPerClaim: MINING.NOVA_PER_CLAIM,
    miningRateMultiplier: 1,
    slotsEnabled: true,
    diceEnabled: true,
    swapEnabled: true,
    swapHashToTonRate: SWAP.HASH_TO_TON_RATE,
    withdrawalsEnabled: true,
    minWithdrawTon: 2.0,
    withdrawRequiredRefs: 5,
    welcomeTon: 1.5,
  });

  const [miningSession, setMiningSession] = useState(null);
  const [nowMs, setNowMs] = useState(Date.now());
  const [miningBusy, setMiningBusy] = useState(false);

  const [announcements, setAnnouncements] = useState([]);
  const [activity, setActivity] = useState([]);
  const [leaderboard, setLeaderboard] = useState([]);
  const [shopTiers, setShopTiers] = useState([]);
  const [shopWallet, setShopWallet] = useState("");
  const [tonVerifyConfigured, setTonVerifyConfigured] = useState(false);
  const [buyingTierId, setBuyingTierId] = useState(null);

  const [refData, setRefData] = useState({
    total: 0,
    qualified: 0,
    pending: 0,
    requiredForWithdraw: 5,
    activeDaysRequired: 10,
    referralTonBonus: 0.005,
    list: [],
  });
  const [claimedMilestones, setClaimedMilestones] = useState([]);

  const [streakDays, setStreakDays] = useState([]);
  const [tasks, setTasks] = useState([]);
  const [slotsNextAt, setSlotsNextAt] = useState(null);
  const [reels, setReels] = useState(["N", "X", "M"]);
  const [spinning, setSpinning] = useState(false);
  const [diceState, setDiceState] = useState({ todayRolled: false, todayValue: 6, todayReward: null });
  const [rolling, setRolling] = useState(false);

  const [swapInput, setSwapInput] = useState("");
  const [swapBusy, setSwapBusy] = useState(false);

  const [withdrawAmount, setWithdrawAmount] = useState("");
  const [withdrawWallet, setWithdrawWallet] = useState("");
  const [withdrawBusy, setWithdrawBusy] = useState(false);

  const [transactions, setTransactions] = useState([]);
  const [withdrawals, setWithdrawals] = useState([]);
  const [purchases, setPurchases] = useState([]);
  const [showGiftModal, setShowGiftModal] = useState(false);

  const [tonConnectUI] = useTonConnectUI();
  const tonAddress = useTonAddress();

  const notify = useCallback((message, kind = "info") => {
    setToast({ message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(null), 4000);
  }, []);

  const refreshAccountLists = useCallback(async () => {
    try {
      const [txRes, wRes, pRes] = await Promise.all([
        api.transactions(),
        api.withdrawals(),
        api.purchases(),
      ]);
      setTransactions(txRes?.transactions ?? []);
      setWithdrawals(wRes?.withdrawals ?? []);
      setPurchases(pRes?.purchases ?? []);
    } catch {
      // ignore background refresh error
    }
  }, []);

  const realtimeRef = useRef(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setAuthError(null);
    if (realtimeRef.current && supabase?.removeChannel) {
      supabase.removeChannel(realtimeRef.current);
      realtimeRef.current = null;
    }
    try {
      await authenticate();
      const [meRes, shopRes, refRes, msRes, streakRes, tasksRes, lbRes, actRes] = await Promise.all([
        api.me(),
        api.listShopTiers().catch(() => ({ tiers: [], walletAddress: "" })),
        api.referrals().catch(() => null),
        api.milestoneClaims().catch(() => ({ claimed: [] })),
        api.getStreak().catch(() => ({ days: [] })),
        api.tasks().catch(() => ({ tasks: [] })),
        api.leaderboard().catch(() => ({ top: [] })),
        api.activity().catch(() => ({ items: [] })),
      ]);

      if (meRes?.user) {
        setUser(meRes.user);
        if (supabase?.channel) {
          realtimeRef.current = supabase
            .channel(`user-updates:${meRes.user.id}`)
            .on("postgres_changes", { event: "UPDATE", schema: "public", table: "users", filter: `id=eq.${meRes.user.id}` }, (payload) => {
              if (payload?.new) setUser((prev) => ({ ...prev, ...payload.new }));
            })
            .subscribe();
        }
      }
      if (meRes?.config) setPlatformCfg((prev) => ({ ...prev, ...meRes.config }));
      setMiningSession(meRes?.mining ?? null);
      setSlotsNextAt(meRes?.slots?.nextAvailableAt ?? null);
      if (meRes?.dice) {
        setDiceState({
          todayRolled: Boolean(meRes.dice.todayRolled),
          todayValue: meRes.dice.todayValue ?? 6,
          todayReward: meRes.dice.todayReward ?? null,
        });
      }
      setAnnouncements(meRes?.announcements ?? []);
      setShopTiers(shopRes?.tiers ?? []);
      setShopWallet(shopRes?.walletAddress ?? "");
      setTonVerifyConfigured(Boolean(shopRes?.tonVerificationConfigured));
      if (refRes) setRefData(refRes);
      setClaimedMilestones(msRes?.claimed ?? []);
      setStreakDays(streakRes?.days ?? []);
      setTasks(tasksRes?.tasks ?? []);
      setLeaderboard(lbRes?.top ?? []);
      setActivity(actRes?.items ?? []);
      refreshAccountLists();
    } catch (err) {
      setAuthError(err?.message || "Unable to connect to NEXMINE server.");
    } finally {
      setLoading(false);
    }
  }, [refreshAccountLists]);

  useEffect(() => {
    loadAll();
    return () => {
      if (realtimeRef.current && supabase?.removeChannel) {
        supabase.removeChannel(realtimeRef.current);
        realtimeRef.current = null;
      }
    };
  }, [loadAll]);

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (tonAddress && !withdrawWallet) setWithdrawWallet(tonAddress);
  }, [tonAddress, withdrawWallet]);

  const tgUser = getTelegramUser();
  const telegramId = user?.telegram_id ?? tgUser?.id ?? null;
  const referralLink = telegramId
    ? `https://t.me/${platformCfg.botUsername || BRAND.BOT_USERNAME}/app?startapp=ref_${telegramId}`
    : "";

  const nova = Number(user?.nova ?? 0);
  const hashes = Number(user?.hashes ?? 0);
  const tonBalance = Number(user?.ton_balance ?? 0);
  const miningPower = Number(user?.mining_power ?? miningPowerFromNova(nova));
  const currentTier = tierFromNova(nova);
  const sessionDurationMs = Number(platformCfg.miningSessionHours ?? 24) * 3600 * 1000;

  const claimReadyMs = miningSession?.claimReadyAt ? new Date(miningSession.claimReadyAt).getTime() : 0;
  const startedMs = miningSession?.startedAt ? new Date(miningSession.startedAt).getTime() : 0;
  const remainingSec = miningSession ? Math.max(0, Math.ceil((claimReadyMs - nowMs) / 1000)) : 0;
  const isClaimable = Boolean(miningSession && remainingSec <= 0);
  const miningProgress = miningSession
    ? Math.min(1, Math.max(0, (nowMs - startedMs) / Math.max(1, claimReadyMs - startedMs || sessionDurationMs)))
    : 0;

  const slotsRemainingSec = slotsNextAt
    ? Math.max(0, Math.ceil((new Date(slotsNextAt).getTime() - nowMs) / 1000))
    : 0;

  async function handleStartMining() {
    setMiningBusy(true);
    try {
      const res = await api.startMining();
      setMiningSession({
        sessionId: res.sessionId,
        startedAt: res.startedAt,
        claimReadyAt: res.claimReadyAt,
        claimable: false,
      });
      notify("Mining session started.", "success");
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setMiningBusy(false);
    }
  }

  async function handleClaimMining() {
    setMiningBusy(true);
    try {
      const res = await api.claimMining();
      setMiningSession(null);
      setUser((prev) => ({
        ...prev,
        hashes: res.hashes,
        nova: res.nova,
        mining_power: res.miningPower ?? prev?.mining_power,
      }));
      notify(`Claimed +${Number(res.hashesEarned).toFixed(6)} hashes and +${res.novaEarned} NXP.`, "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setMiningBusy(false);
    }
  }

  async function handleSwap(e) {
    e.preventDefault();
    const val = parseFloat(swapInput);
    if (!(val > 0)) return notify("Enter a valid hash amount.", "error");
    setSwapBusy(true);
    try {
      const res = await api.swap(val);
      setUser((prev) => ({ ...prev, hashes: res.hashes, ton_balance: res.tonBalance }));
      setSwapInput("");
      notify(`Swapped ${val.toFixed(6)} hashes for ${Number(res.tonReceived).toFixed(6)} TON.`, "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSwapBusy(false);
    }
  }

  async function handleBuyTier(tier) {
    if (buyingTierId) return;
    if (!tonAddress) {
      try {
        await tonConnectUI.connectWallet();
      } catch {
        notify("Wallet connection cancelled.", "info");
      }
      return;
    }
    if (!shopWallet) {
      notify("Platform TON receiving wallet is not configured yet.", "error");
      return;
    }
    setBuyingTierId(tier.id);
    try {
      const nanotons = BigInt(Math.round(Number(tier.priceTon) * 1_000_000_000)).toString();
      const tx = await tonConnectUI.sendTransaction({
        validUntil: Math.floor(Date.now() / 1000) + 300,
        messages: [
          {
            address: shopWallet,
            amount: nanotons,
            payload: btoa(`nexmine:${tier.id}:${user?.id ?? ""}`),
          },
        ],
      });
      const res = await api.buyShopTier(tier.id, tx.boc);
      notify(
        res.verificationStatus === "verified"
          ? `Purchase verified and ${tier.label} applied.`
          : "Payment recorded and queued for verification.",
        res.verificationStatus === "verified" ? "success" : "info"
      );
      refreshAccountLists();
    } catch (err) {
      if (!String(err?.message).toLowerCase().includes("cancel")) {
        notify(err?.message || "Payment submission failed.", "error");
      }
    } finally {
      setBuyingTierId(null);
    }
  }

  async function handleSpin() {
    if (spinning || slotsRemainingSec > 0) return;
    setSpinning(true);
    try {
      const res = await api.spinSlots();
      setReels(res.reels ?? ["N", "X", "M"]);
      setSlotsNextAt(res.nextAvailableAt ?? null);
      if (res.nova != null) setUser((prev) => ({ ...prev, nova: res.nova }));
      notify(res.reward > 0 ? `Won +${res.reward} NXP.` : "No match this spin. Try again after cooldown.", res.reward > 0 ? "success" : "info");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setSpinning(false);
    }
  }

  async function handleRollDice() {
    if (rolling || diceState.todayRolled) return;
    setRolling(true);
    try {
      const res = await api.rollDice();
      setDiceState({ todayRolled: true, todayValue: res.value, todayReward: res.reward });
      if (res.nova != null) setUser((prev) => ({ ...prev, nova: res.nova }));
      notify(`Rolled ${res.value} and earned +${res.reward} NXP.`, "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setRolling(false);
    }
  }

  async function handleClaimStreak(day) {
    try {
      const res = await api.claimStreak(day);
      setStreakDays((prev) => prev.map((d) => (d.day === day ? { ...d, claimed: true } : d)));
      setUser((prev) => ({ ...prev, nova: res.new_nova, ton_balance: res.new_ton_balance }));
      notify(
        res.ton > 0 ? `Day ${day} claimed: +${res.ton} TON.` : `Day ${day} claimed: +${res.nova} NXP.`,
        "success"
      );
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    }
  }

  async function handleClaimTask(task) {
    if (task.done) return;
    if (task.url && task.action !== "Claim" && typeof window !== "undefined") {
      try {
        window.Telegram?.WebApp?.openLink?.(task.url);
      } catch {
        // ignore outside Telegram
      }
    }
    try {
      const res = await api.claimTask(task.id);
      setTasks((prev) => prev.map((t) => (t.id === task.id ? { ...t, done: true } : t)));
      if (res.nova != null) setUser((prev) => ({ ...prev, nova: res.nova }));
      notify(`Task completed: +${res.reward} NXP.`, "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    }
  }

  async function handleClaimMilestone(count) {
    try {
      const res = await api.claimMilestone(count);
      setClaimedMilestones((prev) => [...prev, count]);
      setUser((prev) => ({ ...prev, nova: res.new_nova }));
      notify(`Milestone claimed: +${res.nova_awarded} NXP.`, "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    }
  }

  async function handleWithdraw(e) {
    e.preventDefault();
    const amount = parseFloat(withdrawAmount);
    if (!(amount > 0)) return notify("Enter a valid withdrawal amount.", "error");
    if (!withdrawWallet.trim()) return notify("Enter your TON wallet address.", "error");
    setWithdrawBusy(true);
    try {
      const res = await api.requestWithdraw(amount, withdrawWallet.trim());
      setUser((prev) => ({ ...prev, ton_balance: res.newTonBalance }));
      setWithdrawAmount("");
      notify("Withdrawal request submitted for manual review.", "success");
      refreshAccountLists();
    } catch (err) {
      notify(err.message, "error");
    } finally {
      setWithdrawBusy(false);
    }
  }

  async function handleClaimWelcomeGift() {
    try {
      await api.claimGift();
      setUser((prev) => ({ ...prev, gift_claimed: true }));
      setShowGiftModal(false);
      notify("Welcome bonus acknowledged.", "success");
    } catch (err) {
      notify(err.message, "error");
    }
  }

  async function handleToggleMute() {
    const nextMuted = !user?.notifications_muted;
    try {
      await api.updatePreferences(nextMuted);
      setUser((prev) => ({ ...prev, notifications_muted: nextMuted }));
      notify(nextMuted ? "Telegram broadcasts muted." : "Telegram broadcasts enabled.", "info");
    } catch (err) {
      notify(err.message, "error");
    }
  }

  function copyLink() {
    if (!referralLink) return;
    navigator.clipboard?.writeText(referralLink).then(
      () => notify("Referral link copied.", "success"),
      () => notify("Select and copy the link manually.", "info")
    );
  }

  const navTabs = [
    { id: "home", label: "Home", icon: "home" },
    { id: "mine", label: "Mine", icon: "mine" },
    { id: "friends", label: "Friends", icon: "friends" },
    { id: "rewards", label: "Rewards", icon: "rewards" },
    { id: "account", label: "Account", icon: "account" },
  ];

  const swapPreviewTon =
    parseFloat(swapInput) > 0
      ? (parseFloat(swapInput) * Number(platformCfg.swapHashToTonRate)).toFixed(6)
      : "0.000000";

  if (loading) {
    return (
      <div className="nm-shell" style={{ alignItems: "center", justifyContent: "center", padding: 24 }}>
        <img
          src="/images/nexmine-emblem.jpg"
          alt="NEXMINE"
          referrerPolicy="no-referrer"
          style={{ width: 52, height: 52, borderRadius: 12, marginBottom: 16, border: "1px solid #232B3A" }}
        />
        <div className="nm-h2">Loading NEXMINE</div>
        <div className="nm-muted" style={{ marginTop: 6 }}>Verifying session and economy state</div>
      </div>
    );
  }

  if (authError) {
    return (
      <div className="nm-shell" style={{ alignItems: "center", justifyContent: "center", padding: 24, textAlign: "center" }}>
        <div className="nm-surface" style={{ maxWidth: 420, width: "100%" }}>
          <div className="nm-h2" style={{ marginBottom: 8 }}>Unable to sign in</div>
          <p className="nm-muted" style={{ marginBottom: 16 }}>{authError}</p>
          <button className="nm-btn-primary" style={{ width: "100%" }} onClick={loadAll}>
            Retry Connection
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="nm-shell">
      {toast && (
        <div className={`nm-toast ${toast.kind}`} role="status" aria-live="polite">
          {toast.message}
        </div>
      )}

      {/* Top Bar Contract: Brand Wordmark | 5 concise nav links | 1 primary action */}
      <header className="nm-topbar">
        <a href="#home" onClick={(e) => { e.preventDefault(); setTab("home"); }} className="nm-brand">
          <img src="/images/nexmine-emblem.jpg" alt="" referrerPolicy="no-referrer" />
          <span>{platformCfg.platformName || BRAND.NAME}</span>
        </a>

        <nav className="nm-desktop-nav" aria-label="Primary">
          {navTabs.map((n) => (
            <button
              key={n.id}
              className={tab === n.id ? "active" : ""}
              onClick={() => setTab(n.id)}
            >
              {n.label}
            </button>
          ))}
        </nav>

        <button
          className="nm-btn-secondary"
          onClick={() => (tonAddress ? setTab("account") : tonConnectUI.connectWallet().catch(() => {}))}
        >
          <Icon name="wallet" size={15} />
          <span>{tonAddress ? shortAddr(tonAddress) : "Connect Wallet"}</span>
        </button>
      </header>

      <main className="nm-main">
        {platformCfg.maintenanceMode && (
          <div className="nm-surface" style={{ marginBottom: 16, borderColor: "var(--amber)" }}>
            <div style={{ fontWeight: 600, color: "var(--amber)", marginBottom: 4 }}>Scheduled Maintenance</div>
            <div className="nm-muted">{platformCfg.maintenanceMessage || "Actions are temporarily paused."}</div>
          </div>
        )}

        {/* ── TAB 1: HOME ──────────────────────────────────────────────── */}
        {tab === "home" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <section className="nm-hero">
              <img
                className="nm-hero-img"
                src="/images/nexmine-hero.jpg"
                alt="NEXMINE brushed obsidian and gold mineral core"
                referrerPolicy="no-referrer"
              />
              <div className="nm-hero-scrim" />
              <div className="nm-hero-content">
                <div className="nm-muted" style={{ color: "var(--text)", opacity: 0.8 }}>
                  {currentTier.label} tier · {miningPower.toLocaleString()} mining power
                </div>
                <h1 className="nm-h1">{platformCfg.tagline || BRAND.TAGLINE}</h1>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 4 }}>
                  <button className="nm-btn-primary" onClick={() => setTab("mine")}>
                    <Icon name="mine" size={16} />
                    <span>{!miningSession ? "Start Mining" : isClaimable ? "Claim Rewards" : "View Session"}</span>
                  </button>
                  <button className="nm-btn-secondary" onClick={() => setTab("rewards")}>
                    Daily Rewards
                  </button>
                </div>
              </div>
            </section>

            {/* Balance Strip (Tabular Numerals) */}
            <section className="nm-kpi-strip">
              <div className="nm-surface">
                <div className="nm-muted">TON Balance</div>
                <div className="nm-kpi-val">{tonBalance.toFixed(5)} TON</div>
              </div>
              <div className="nm-surface">
                <div className="nm-muted">NXP Points</div>
                <div className="nm-kpi-val">{nova.toLocaleString()} NXP</div>
              </div>
              <div className="nm-surface">
                <div className="nm-muted">Mined Hashes</div>
                <div className="nm-kpi-val">{hashes.toFixed(6)}</div>
              </div>
            </section>

            {user?.gift_claimed === false && (
              <section className="nm-surface" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, borderColor: "rgba(212,168,83,0.45)" }}>
                <div>
                  <div style={{ fontWeight: 600 }}>Welcome Bonus Ready</div>
                  <div className="nm-muted">+{platformCfg.welcomeTon} TON credited on signup</div>
                </div>
                <button className="nm-btn-primary" onClick={() => setShowGiftModal(true)}>View Bonus</button>
              </section>
            )}

            <div className="nm-grid-2">
              <section className="nm-surface">
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
                  <h2 className="nm-h2">Mining Status</h2>
                  <span className="nm-muted nm-mono">
                    {!miningSession ? "Idle" : isClaimable ? "Ready" : fmtDuration(remainingSec)}
                  </span>
                </div>
                <div style={{ height: 6, background: "var(--bg)", borderRadius: 4, overflow: "hidden", marginBottom: 12 }}>
                  <div style={{ width: `${Math.round(miningProgress * 100)}%`, height: "100%", background: isClaimable ? "var(--green)" : "var(--accent)", transition: "width 0.3s" }} />
                </div>
                <div className="nm-muted" style={{ marginBottom: 14 }}>
                  Session duration: {platformCfg.miningSessionHours}h · Estimated yield: {MINING.hashesPerSession(miningPower, platformCfg.miningRateMultiplier).toFixed(6)} hashes + {platformCfg.miningNovaPerClaim} NXP
                </div>
                <button
                  className="nm-btn-primary"
                  style={{ width: "100%" }}
                  disabled={miningBusy || (miningSession && !isClaimable) || !platformCfg.miningEnabled}
                  onClick={!miningSession ? handleStartMining : handleClaimMining}
                >
                  {miningBusy ? "Processing…" : !miningSession ? "Start Session" : isClaimable ? "Claim Rewards" : `Next claim in ${fmtDuration(remainingSec)}`}
                </button>
              </section>

              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Recent Activity</h2>
                {activity.length === 0 ? (
                  <div className="nm-muted">Platform activity will appear here as miners claim rewards and invite friends.</div>
                ) : (
                  activity.slice(0, 5).map((a) => (
                    <div className="nm-row" key={a.id}>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 500, textTransform: "capitalize" }}>{a.type}</div>
                        <div className="nm-muted">{fmtDate(a.created_at)}</div>
                      </div>
                      <div className="nm-mono" style={{ fontSize: 12, color: "var(--accent)" }}>
                        {a.payload?.hashes ? `+${Number(a.payload.hashes).toFixed(5)} Hz` : a.payload?.reward ? `+${a.payload.reward} NXP` : a.payload?.ton ? `${Number(a.payload.ton).toFixed(4)} TON` : a.payload?.label || ""}
                      </div>
                    </div>
                  ))
                )}
              </section>
            </div>

            {announcements.length > 0 && (
              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Announcements</h2>
                {announcements.map((ann) => (
                  <div className="nm-row" key={ann.id} style={{ alignItems: "flex-start" }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{ann.title}</div>
                      <div className="nm-muted" style={{ marginTop: 2 }}>{ann.body}</div>
                      <div className="nm-muted" style={{ fontSize: 11, marginTop: 4 }}>{fmtDate(ann.sent_at || ann.created_at)}</div>
                    </div>
                  </div>
                ))}
              </section>
            )}
          </div>
        )}

        {/* ── TAB 2: MINE ──────────────────────────────────────────────── */}
        {tab === "mine" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="nm-grid-2">
              <section className="nm-surface" style={{ textAlign: "center" }}>
                <div className="nm-muted" style={{ marginBottom: 16 }}>
                  {currentTier.label} · {miningPower.toLocaleString()} power
                </div>
                <div style={{ position: "relative", width: 184, height: 184, margin: "0 auto 18px" }}>
                  <svg width="184" height="184" viewBox="0 0 184 184">
                    <circle cx="92" cy="92" r="80" fill="none" stroke="#232B3A" strokeWidth="8" />
                    <circle
                      cx="92"
                      cy="92"
                      r="80"
                      fill="none"
                      stroke={isClaimable ? "#2FA86E" : "#D4A853"}
                      strokeWidth="8"
                      strokeLinecap="round"
                      strokeDasharray={2 * Math.PI * 80}
                      strokeDashoffset={2 * Math.PI * 80 * (1 - miningProgress)}
                      transform="rotate(-90 92 92)"
                    />
                  </svg>
                  <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
                    <div className="nm-mono" style={{ fontSize: 22, fontWeight: 600 }}>
                      {!miningSession ? "Ready" : isClaimable ? "Claimable" : fmtDuration(remainingSec)}
                    </div>
                    <div className="nm-muted">{Math.round(miningProgress * 100)}% complete</div>
                  </div>
                </div>
                <button
                  className="nm-btn-primary"
                  style={{ width: "100%", maxWidth: 280 }}
                  disabled={miningBusy || (miningSession && !isClaimable) || !platformCfg.miningEnabled}
                  onClick={!miningSession ? handleStartMining : handleClaimMining}
                >
                  {miningBusy ? "Processing…" : !miningSession ? "Start Mining Session" : isClaimable ? "Claim Rewards" : "Mining in Progress"}
                </button>
              </section>

              {/* Hash -> TON Swap */}
              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 4 }}>Swap Hashes to TON</h2>
                <div className="nm-muted" style={{ marginBottom: 14 }}>
                  Rate: 1 Hash = <span className="nm-mono">{platformCfg.swapHashToTonRate}</span> TON
                </div>
                <form onSubmit={handleSwap} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
                  <div>
                    <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, marginBottom: 6 }} className="nm-muted">
                      <span>Hashes to convert</span>
                      <button
                        type="button"
                        onClick={() => setSwapInput(hashes.toFixed(8))}
                        style={{ background: "none", border: "none", color: "var(--accent)", cursor: "pointer", fontWeight: 600 }}
                      >
                        Use max ({hashes.toFixed(6)})
                      </button>
                    </div>
                    <input
                      className="nm-input nm-mono"
                      type="number"
                      step="any"
                      min="0"
                      placeholder="0.000000"
                      value={swapInput}
                      onChange={(e) => setSwapInput(e.target.value)}
                    />
                  </div>
                  <div className="nm-row" style={{ padding: "8px 0" }}>
                    <span className="nm-muted">Estimated TON</span>
                    <span className="nm-mono" style={{ color: "var(--green)", fontWeight: 600 }}>{swapPreviewTon} TON</span>
                  </div>
                  <button
                    className="nm-btn-primary"
                    type="submit"
                    disabled={swapBusy || !platformCfg.swapEnabled || !(parseFloat(swapInput) > 0)}
                  >
                    <Icon name="swap" size={16} />
                    <span>{swapBusy ? "Swapping…" : platformCfg.swapEnabled ? "Confirm Swap" : "Swap Paused"}</span>
                  </button>
                </form>

                <div style={{ marginTop: 20, paddingTop: 14, borderTop: "1px solid var(--border)" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Power Tiers</div>
                  {NOVA_POWER_TIERS.slice().reverse().map((t) => {
                    const active = t.label === currentTier.label;
                    return (
                      <div key={t.label} className="nm-row" style={{ padding: "7px 0", fontSize: 13 }}>
                        <span style={{ color: active ? "var(--accent)" : "var(--text)", fontWeight: active ? 600 : 400 }}>
                          {t.label}{active ? " (current)" : ""}
                        </span>
                        <span className="nm-muted nm-mono">{t.power.toLocaleString()} pwr · {t.minNova.toLocaleString()}+ NXP</span>
                      </div>
                    );
                  })}
                </div>
              </section>
            </div>

            {/* Power Upgrade Shop */}
            <section className="nm-surface">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
                <div>
                  <h2 className="nm-h2">Power Upgrades</h2>
                  <div className="nm-muted">
                    {tonVerifyConfigured
                      ? "Payments are verified server-side via TON Center before crediting."
                      : "TON receiving wallet is not configured yet. Admin configuration required before live checkout."}
                  </div>
                </div>
              </div>
              <div className="nm-shop-grid">
                {shopTiers.map((tier) => (
                  <div key={tier.id} className="nm-surface" style={{ background: "var(--bg)", borderColor: tier.hot ? "var(--accent)" : "var(--border)" }}>
                    <div style={{ fontSize: 12, color: tier.hot ? "var(--accent)" : "var(--muted)", marginBottom: 4 }}>
                      {tier.hot ? "Popular · " : ""}{Number(tier.novaPower).toLocaleString()} NXP boost
                    </div>
                    <div className="nm-h2" style={{ marginBottom: 10 }}>{tier.label}</div>
                    <div className="nm-mono" style={{ fontSize: 18, fontWeight: 600, marginBottom: 6 }}>{tier.priceTon} TON</div>
                    <div className="nm-muted nm-mono" style={{ fontSize: 12, marginBottom: 14 }}>
                      ~{Number(tier.dailyTon).toFixed(5)} TON/day
                    </div>
                    <button
                      className={tier.hot ? "nm-btn-primary" : "nm-btn-secondary"}
                      style={{ width: "100%" }}
                      disabled={buyingTierId === tier.id}
                      onClick={() => handleBuyTier(tier)}
                    >
                      {buyingTierId === tier.id ? "Opening wallet…" : tonAddress ? `Buy for ${tier.priceTon} TON` : "Connect Wallet"}
                    </button>
                  </div>
                ))}
              </div>
            </section>
          </div>
        )}

        {/* ── TAB 3: FRIENDS ───────────────────────────────────────────── */}
        {tab === "friends" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <section className="nm-surface">
              <h2 className="nm-h2" style={{ marginBottom: 6 }}>Invite Friends</h2>
              <div className="nm-muted" style={{ marginBottom: 14 }}>
                Earn +{refData.referralTonBonus} TON when a friend joins via your link. Friends qualify as active after {refData.activeDaysRequired} check-in days this month.
              </div>
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
                <input className="nm-input nm-mono" readOnly value={referralLink} style={{ flex: "1 1 260px" }} />
                <button className="nm-btn-primary" onClick={copyLink}>
                  <Icon name="copy" size={16} /> Copy Link
                </button>
                <a
                  className="nm-btn-secondary"
                  style={{ textDecoration: "none" }}
                  href={`https://t.me/share/url?url=${encodeURIComponent(referralLink)}&text=${encodeURIComponent("Join me on NEXMINE — Mine. Earn. Grow.")}`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <Icon name="share" size={16} /> Share
                </a>
              </div>
            </section>

            <section className="nm-kpi-strip">
              <div className="nm-surface">
                <div className="nm-muted">Total Invited</div>
                <div className="nm-kpi-val">{refData.total}</div>
              </div>
              <div className="nm-surface">
                <div className="nm-muted">Active Friends</div>
                <div className="nm-kpi-val" style={{ color: "var(--green)" }}>{refData.qualified}</div>
              </div>
              <div className="nm-surface">
                <div className="nm-muted">Withdrawal Target</div>
                <div className="nm-kpi-val">{refData.qualified}/{refData.requiredForWithdraw}</div>
              </div>
            </section>

            <div className="nm-grid-2">
              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Invite Milestones</h2>
                {REFERRAL_MILESTONES.map((m) => {
                  const claimed = claimedMilestones.includes(m.count);
                  const eligible = refData.qualified >= m.count && !claimed;
                  return (
                    <div key={m.count} className="nm-row">
                      <div>
                        <div style={{ fontWeight: 500 }}>{m.count} active friend{m.count > 1 ? "s" : ""}</div>
                        <div className="nm-muted nm-mono">+{m.reward.toLocaleString()} NXP</div>
                      </div>
                      <button
                        className={eligible ? "nm-btn-primary" : "nm-btn-secondary"}
                        disabled={!eligible}
                        onClick={() => handleClaimMilestone(m.count)}
                      >
                        {claimed ? "Claimed" : eligible ? "Claim" : `${refData.qualified}/${m.count}`}
                      </button>
                    </div>
                  );
                })}
              </section>

              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Your Network</h2>
                {refData.list.length === 0 ? (
                  <div className="nm-muted">No referrals yet. Share your link to start building your team.</div>
                ) : (
                  refData.list.map((r) => (
                    <div key={r.id} className="nm-row">
                      <div>
                        <div style={{ fontWeight: 500 }}>{r.referred?.username || r.referred?.first_name || "Miner"}</div>
                        <div className="nm-muted nm-mono">{r.active_days_this_month}/{refData.activeDaysRequired} active days</div>
                      </div>
                      <span style={{ fontSize: 12, fontWeight: 600, color: r.status === "active" ? "var(--green)" : "var(--amber)", textTransform: "capitalize" }}>
                        {r.status}
                      </span>
                    </div>
                  ))
                )}
              </section>
            </div>
          </div>
        )}

        {/* ── TAB 4: REWARDS ───────────────────────────────────────────── */}
        {tab === "rewards" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <section className="nm-surface">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "baseline", marginBottom: 12 }}>
                <h2 className="nm-h2">Daily Check-In</h2>
                <span className="nm-muted">30-day monthly cycle</span>
              </div>
              <div className="nm-streak-grid">
                {streakDays.map((d) => (
                  <button
                    key={d.day}
                    type="button"
                    className={`nm-streak-cell ${d.claimed ? "claimed" : d.isToday ? "today" : ""}`}
                    disabled={!d.isToday || d.claimed}
                    onClick={() => handleClaimStreak(d.day)}
                  >
                    <div className="nm-muted" style={{ fontSize: 11 }}>D{d.day}</div>
                    <div className="nm-mono" style={{ fontSize: 12, fontWeight: 600, marginTop: 3, color: d.claimed ? "var(--green)" : d.ton > 0 ? "var(--accent)" : "var(--text)" }}>
                      {d.claimed ? "Done" : d.ton > 0 ? `${d.ton}T` : d.nova >= 1000 ? `${d.nova / 1000}K` : d.nova}
                    </div>
                  </button>
                ))}
              </div>
            </section>

            <div className="nm-grid-2">
              <section className="nm-surface" style={{ textAlign: "center" }}>
                <h2 className="nm-h2" style={{ marginBottom: 4 }}>Daily Dice</h2>
                <div className="nm-muted" style={{ marginBottom: 16 }}>One roll per UTC day · 5 to 50 NXP</div>
                <div style={{ display: "flex", justifyContent: "center", marginBottom: 16 }}>
                  <DiceSvg value={diceState.todayValue || 6} size={72} />
                </div>
                <button
                  className="nm-btn-primary"
                  disabled={rolling || diceState.todayRolled || !platformCfg.diceEnabled}
                  onClick={handleRollDice}
                >
                  {diceState.todayRolled ? `Rolled ${diceState.todayValue} (+${diceState.todayReward ?? 0} NXP)` : rolling ? "Rolling…" : !platformCfg.diceEnabled ? "Disabled" : "Roll Dice"}
                </button>
              </section>

              <section className="nm-surface" style={{ textAlign: "center" }}>
                <h2 className="nm-h2" style={{ marginBottom: 4 }}>Slot Spin</h2>
                <div className="nm-muted" style={{ marginBottom: 16 }}>Match 2 for +3 NXP · Match 3 for up to +25 NXP</div>
                <div className="nm-reels" style={{ marginBottom: 16 }}>
                  {reels.map((sym, i) => (
                    <div key={i} className="nm-reel">{sym}</div>
                  ))}
                </div>
                <button
                  className="nm-btn-primary"
                  disabled={spinning || slotsRemainingSec > 0 || !platformCfg.slotsEnabled}
                  onClick={handleSpin}
                >
                  {!platformCfg.slotsEnabled
                    ? "Disabled"
                    : slotsRemainingSec > 0
                    ? `Cooldown ${fmtDuration(slotsRemainingSec)}`
                    : spinning
                    ? "Spinning…"
                    : "Spin Reels"}
                </button>
              </section>
            </div>

            <div className="nm-grid-2">
              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Tasks</h2>
                {tasks.length === 0 ? (
                  <div className="nm-muted">No active tasks available right now.</div>
                ) : (
                  tasks.map((task) => (
                    <div key={task.id} className="nm-row">
                      <div>
                        <div style={{ fontWeight: 500, fontSize: 14 }}>{task.label}</div>
                        <div className="nm-muted nm-mono">+{Number(task.reward).toLocaleString()} NXP</div>
                      </div>
                      <button
                        className={task.done ? "nm-btn-secondary" : "nm-btn-primary"}
                        disabled={task.done}
                        onClick={() => handleClaimTask(task)}
                      >
                        {task.done ? "Completed" : task.action || "Claim"}
                      </button>
                    </div>
                  ))
                )}
              </section>

              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 8 }}>Leaderboard</h2>
                {leaderboard.length === 0 ? (
                  <div className="nm-muted">No active miners ranked yet.</div>
                ) : (
                  leaderboard.slice(0, 10).map((row) => (
                    <div key={`${row.rank}-${row.username}`} className="nm-row">
                      <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                        <span className="nm-mono nm-muted" style={{ width: 24 }}>#{row.rank}</span>
                        <span style={{ fontWeight: 500 }}>{row.username}</span>
                      </div>
                      <span className="nm-mono" style={{ fontSize: 13, color: "var(--accent)" }}>
                        {Number(row.miningPower).toLocaleString()} pwr
                      </span>
                    </div>
                  ))
                )}
              </section>
            </div>
          </div>
        )}

        {/* ── TAB 5: ACCOUNT ───────────────────────────────────────────── */}
        {tab === "account" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
            <div className="nm-grid-2">
              <section className="nm-surface">
                <div style={{ display: "flex", alignItems: "center", gap: 14, marginBottom: 18 }}>
                  <img
                    src="/images/nexmine-emblem.jpg"
                    alt="Profile"
                    referrerPolicy="no-referrer"
                    style={{ width: 48, height: 48, borderRadius: 12, border: "1px solid var(--border)" }}
                  />
                  <div>
                    <div className="nm-h2">{user?.first_name || user?.username || "Miner"}</div>
                    <div className="nm-muted nm-mono">
                      ID {user?.telegram_id} · {currentTier.label}
                    </div>
                  </div>
                </div>

                <div className="nm-row">
                  <span className="nm-muted">TON Wallet</span>
                  <button
                    className="nm-btn-secondary"
                    onClick={() => (tonAddress ? tonConnectUI.disconnect() : tonConnectUI.connectWallet().catch(() => {}))}
                  >
                    {tonAddress ? `${shortAddr(tonAddress)} (Disconnect)` : "Connect Wallet"}
                  </button>
                </div>
                <div className="nm-row">
                  <span className="nm-muted">Telegram Broadcasts</span>
                  <button className="nm-btn-secondary" onClick={handleToggleMute}>
                    {user?.notifications_muted ? "Muted" : "Enabled"}
                  </button>
                </div>
                <div className="nm-row">
                  <span className="nm-muted">Owner Console</span>
                  <a href="/admin" className="nm-btn-secondary" style={{ textDecoration: "none" }}>
                    <Icon name="shield" size={15} /> Open Admin
                  </a>
                </div>
              </section>

              <section className="nm-surface">
                <h2 className="nm-h2" style={{ marginBottom: 4 }}>Request Withdrawal</h2>
                <div className="nm-muted" style={{ marginBottom: 14 }}>
                  Minimum {platformCfg.minWithdrawTon} TON · Requires {platformCfg.withdrawRequiredRefs} active referrals ({refData.qualified} completed). Payouts are reviewed manually by an administrator.
                </div>
                <form onSubmit={handleWithdraw} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                  <div style={{ display: "flex", gap: 8 }}>
                    <input
                      className="nm-input nm-mono"
                      type="number"
                      step="any"
                      min="0"
                      placeholder={`Min ${platformCfg.minWithdrawTon} TON`}
                      value={withdrawAmount}
                      onChange={(e) => setWithdrawAmount(e.target.value)}
                    />
                    <button type="button" className="nm-btn-secondary" onClick={() => setWithdrawAmount(String(tonBalance))}>
                      Max
                    </button>
                  </div>
                  <input
                    className="nm-input nm-mono"
                    type="text"
                    placeholder="TON address (UQ... or EQ...)"
                    value={withdrawWallet}
                    onChange={(e) => setWithdrawWallet(e.target.value)}
                  />
                  <button
                    className="nm-btn-primary"
                    type="submit"
                    disabled={
                      withdrawBusy ||
                      !platformCfg.withdrawalsEnabled ||
                      tonBalance < Number(platformCfg.minWithdrawTon) ||
                      refData.qualified < Number(platformCfg.withdrawRequiredRefs)
                    }
                  >
                    {withdrawBusy
                      ? "Submitting…"
                      : !platformCfg.withdrawalsEnabled
                      ? "Withdrawals Paused"
                      : tonBalance < Number(platformCfg.minWithdrawTon)
                      ? `Need ${platformCfg.minWithdrawTon} TON`
                      : refData.qualified < Number(platformCfg.withdrawRequiredRefs)
                      ? `Need ${platformCfg.withdrawRequiredRefs - refData.qualified} more active friends`
                      : "Submit Withdrawal Request"}
                  </button>
                </form>
              </section>
            </div>

            <section className="nm-surface">
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, marginBottom: 14, flexWrap: "wrap" }}>
                <h2 className="nm-h2">History</h2>
                <div className="nm-seg">
                  <button className={accountSubTab === "ledger" ? "active" : ""} onClick={() => setAccountSubTab("ledger")}>Ledger</button>
                  <button className={accountSubTab === "withdrawals" ? "active" : ""} onClick={() => setAccountSubTab("withdrawals")}>Withdrawals</button>
                  <button className={accountSubTab === "purchases" ? "active" : ""} onClick={() => setAccountSubTab("purchases")}>Purchases</button>
                </div>
              </div>

              {accountSubTab === "ledger" && (
                transactions.length === 0 ? (
                  <div className="nm-muted">No ledger entries recorded yet.</div>
                ) : (
                  transactions.map((tx) => {
                    const positive = Number(tx.amount) >= 0;
                    return (
                      <div className="nm-row" key={tx.id}>
                        <div>
                          <div style={{ fontWeight: 500, fontSize: 14 }}>{TX_LABELS[tx.tx_type] || tx.tx_type}</div>
                          <div className="nm-muted">{tx.description || fmtDate(tx.created_at)}</div>
                        </div>
                        <div style={{ textAlign: "right" }}>
                          <div className="nm-mono" style={{ fontWeight: 600, color: positive ? "var(--green)" : "var(--red)" }}>
                            {positive ? "+" : ""}{tx.asset === "NOVA" ? Number(tx.amount).toLocaleString() : Number(tx.amount).toFixed(6)} {tx.asset === "NOVA" ? "NXP" : tx.asset}
                          </div>
                          <div className="nm-muted" style={{ fontSize: 11 }}>{fmtDate(tx.created_at)}</div>
                        </div>
                      </div>
                    );
                  })
                )
              )}

              {accountSubTab === "withdrawals" && (
                withdrawals.length === 0 ? (
                  <div className="nm-muted">No withdrawal requests submitted yet.</div>
                ) : (
                  withdrawals.map((w) => (
                    <div className="nm-row" key={w.id}>
                      <div>
                        <div className="nm-mono" style={{ fontWeight: 600 }}>{Number(w.amount_ton).toFixed(4)} TON</div>
                        <div className="nm-muted nm-mono">{shortAddr(w.wallet_address)} · {fmtDate(w.requested_at)}</div>
                      </div>
                      <span style={{ fontSize: 12, fontWeight: 600, textTransform: "capitalize", color: w.status === "sent" ? "var(--green)" : w.status === "rejected" ? "var(--red)" : "var(--amber)" }}>
                        {w.status}
                      </span>
                    </div>
                  ))
                )
              )}

              {accountSubTab === "purchases" && (
                purchases.length === 0 ? (
                  <div className="nm-muted">No shop purchases recorded yet.</div>
                ) : (
                  purchases.map((p) => (
                    <div className="nm-row" key={p.id}>
                      <div>
                        <div style={{ fontWeight: 500 }}>{p.tier_id} · {Number(p.ton_paid)} TON</div>
                        <div className="nm-muted">{p.verification_note || fmtDate(p.created_at)}</div>
                      </div>
                      <span style={{ fontSize: 12, fontWeight: 600, textTransform: "capitalize", color: p.status === "confirmed" ? "var(--green)" : p.status === "rejected" ? "var(--red)" : "var(--amber)" }}>
                        {p.status}
                      </span>
                    </div>
                  ))
                )
              )}
            </section>
          </div>
        )}
      </main>

      {/* Mobile Thumb-Zone Bottom Navigation */}
      <nav className="nm-bottom-nav" aria-label="Mobile navigation">
        {navTabs.map((n) => (
          <button key={n.id} className={tab === n.id ? "active" : ""} onClick={() => setTab(n.id)}>
            <Icon name={n.icon} size={20} />
            <span>{n.label}</span>
          </button>
        ))}
      </nav>

      {/* Welcome Bonus Modal (user-initiated, never auto-popup) */}
      {showGiftModal && (
        <div className="nm-modal-backdrop" onClick={() => setShowGiftModal(false)}>
          <div className="nm-modal" onClick={(e) => e.stopPropagation()} style={{ textAlign: "center" }}>
            <img
              src="/images/nexmine-emblem.jpg"
              alt="NEXMINE Bonus"
              referrerPolicy="no-referrer"
              style={{ width: 64, height: 64, borderRadius: 14, marginBottom: 14, border: "1px solid var(--border)" }}
            />
            <h2 className="nm-h2" style={{ marginBottom: 6 }}>Welcome Bonus</h2>
            <div className="nm-mono" style={{ fontSize: 28, fontWeight: 700, color: "var(--accent)", marginBottom: 8 }}>
              +{platformCfg.welcomeTon} TON
            </div>
            <p className="nm-muted" style={{ marginBottom: 20 }}>
              This bonus has been credited to your account ledger and is available toward your balance.
            </p>
            <button className="nm-btn-primary" style={{ width: "100%" }} onClick={handleClaimWelcomeGift}>
              Got It
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
