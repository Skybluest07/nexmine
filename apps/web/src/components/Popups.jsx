import React, { useMemo, useState } from "react";
import { Icon } from "./Icons.jsx";
import { isValidTonAddress } from "../lib/ton.js";

const CONFETTI_COLORS = ["#f5c842", "#39ff8a", "#38bdf8", "#f97316", "#a855f7", "#ffffff"];

export function GiftPopup({ welcomeTon = 1.5, onClaim, onClose }) {
  const [stage, setStage] = useState("box"); // box -> opening -> opened
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [claimedInfo, setClaimedInfo] = useState(null);

  const particles = useMemo(
    () =>
      Array.from({ length: 30 }, (_, i) => {
        const angle = (Math.PI * 2 * i) / 30;
        const dist = 62 + ((i * 31) % 82);
        return {
          id: i,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          dx: `${Math.round(Math.cos(angle) * dist)}px`,
          dy: `${Math.round(Math.sin(angle) * dist - 22)}px`,
          delay: `${(i % 6) * 0.035}s`,
        };
      }),
    []
  );

  async function handleOpen() {
    if (busy || stage !== "box") return;
    setBusy(true);
    setStage("opening");
    setError("");
    try {
      const [res] = await Promise.all([
        onClaim(),
        new Promise((resolve) => setTimeout(resolve, 420)),
      ]);
      setClaimedInfo(res ?? null);
      setStage("opened");
    } catch (err) {
      setStage("box");
      setError(err?.message || "Could not open welcome gift.");
    } finally {
      setBusy(false);
    }
  }

  const displayTon = Number(claimedInfo?.welcomeTon ?? welcomeTon);
  const alreadyClaimed = Boolean(claimedInfo?.alreadyClaimed);

  return (
    <div className="nm-backdrop center" onClick={stage === "opened" ? onClose : undefined}>
      <div className="nm-modal-card" style={{ textAlign: "center" }} onClick={(e) => e.stopPropagation()}>
        <button
          type="button"
          className="nm-icon-btn"
          style={{ position: "absolute", top: 12, right: 12 }}
          onClick={onClose}
          aria-label="Close gift popup"
        >
          <Icon name="close" size={16} />
        </button>

        {stage !== "opened" ? (
          <>
            <div className="nm-badge" style={{ position: "static", display: "inline-block", marginBottom: 12 }}>
              WELCOME GIFT
            </div>
            <div style={{ padding: "12px 0 8px" }}>
              <span
                className={`nm-gift-box ${stage === "opening" ? "shaking" : ""}`}
                role="img"
                aria-label="Gift box"
                style={{ cursor: busy ? "default" : "pointer" }}
                onClick={handleOpen}
              >
                🎁
              </span>
            </div>
            <h2 style={{ fontFamily: "var(--font-display)", fontSize: 19, color: "var(--gold)", margin: "6px 0" }}>
              {stage === "opening" ? "Opening Gift..." : "Welcome to NEXMINE"}
            </h2>
            <p className="nm-muted" style={{ fontSize: 14, margin: "0 0 16px" }}>
              Tap to open your starter gift box and reveal your{" "}
              <strong className="nm-green">{Number(welcomeTon).toFixed(2)} TON</strong> welcome bonus.
            </p>
            {error && <div className="nm-banner warn" style={{ marginBottom: 12 }}>{error}</div>}
            <button type="button" className="nm-btn nm-btn-gold nm-btn-full" onClick={handleOpen} disabled={busy}>
              {busy ? "Opening..." : "Open Welcome Gift"}
            </button>
          </>
        ) : (
          <div className="nm-gift-reveal" style={{ position: "relative" }}>
            <div
              style={{
                position: "absolute",
                left: "50%",
                top: "28%",
                width: 0,
                height: 0,
                pointerEvents: "none",
              }}
            >
              {particles.map((p) => (
                <span
                  key={p.id}
                  className="nm-confetti"
                  style={{
                    background: p.color,
                    animationDelay: p.delay,
                    "--dx": p.dx,
                    "--dy": p.dy,
                  }}
                />
              ))}
            </div>
            <div style={{ fontSize: 64, lineHeight: 1.1, marginBottom: 8 }}>🎉</div>
            <h2 style={{ fontFamily: "var(--font-display)", fontSize: 20, color: "var(--green)", margin: "4px 0" }}>
              {alreadyClaimed ? "Welcome Back!" : "Congratulations!"}
            </h2>
            <div
              className="nm-mono nm-gold"
              style={{ fontSize: 30, fontWeight: 700, margin: "8px 0 8px", textShadow: "0 0 22px rgba(245,200,66,0.45)" }}
            >
              +{displayTon.toFixed(2)} TON
            </div>
            <div className="nm-muted" style={{ fontSize: 12, marginBottom: 6 }}>
              {alreadyClaimed ? "Starter gift was already unlocked on your account." : "Confirmed on your NEXMINE account"}
            </div>
            <p className="nm-muted" style={{ fontSize: 13.5, margin: "0 0 18px" }}>
              Start your daily mining sessions and invite friends to grow your earnings.
            </p>
            <button type="button" className="nm-btn nm-btn-green nm-btn-full" onClick={onClose}>
              Start Mining
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

export function StreakPopup({ streak, onClaim, onClose }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [claimedResult, setClaimedResult] = useState(null);

  const schedule = streak?.days ?? streak?.schedule ?? [];
  const claimedSet = new Set([
    ...(streak?.claimedDays ?? []),
    ...schedule.filter((item) => item?.claimed).map((item) => Number(item.day)),
  ]);
  const todayDay = Number(streak?.nextClaimableDay ?? streak?.today ?? 1);
  const claimedCount = claimedSet.size + (claimedResult && !claimedSet.has(todayDay) ? 1 : 0);
  const totalDays = schedule.length || 30;
  const pctClaimed = Math.min(100, Math.round((claimedCount / Math.max(1, totalDays)) * 100));
  const nextTonDay = schedule.find(
    (item) => Number(item.ton ?? 0) > 0 && Number(item.day) >= todayDay && !claimedSet.has(Number(item.day)) && !(claimedResult && Number(item.day) === todayDay)
  );
  const todayItem = schedule.find((item) => Number(item.day) === todayDay);
  const canClaimFromData =
    streak?.canClaimToday ??
    schedule.some((item) => Number(item.day) === todayDay && !claimedSet.has(Number(item.day)));
  const canClaim = Boolean(canClaimFromData && !claimedResult);

  async function handleClaim() {
    if (busy || !canClaim) return;
    setBusy(true);
    setError("");
    try {
      const res = await onClaim(todayDay);
      setClaimedResult(res);
    } catch (err) {
      setError(err?.message || "Could not claim streak reward.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nm-backdrop center" onClick={onClose}>
      <div className="nm-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="nm-row" style={{ marginBottom: 6 }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 2 }}>Daily Check-In Streak</div>
            <div className="nm-muted" style={{ fontSize: 12.5 }}>
              Month: <span className="nm-mono">{streak?.month || "Current"}</span> · Day {todayDay}
            </div>
          </div>
          <button type="button" className="nm-icon-btn" onClick={onClose} aria-label="Close streak popup">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="nm-streak-meta">
          <span className="nm-muted">
            Claimed: <strong className="nm-green nm-mono">{claimedCount}/{totalDays}</strong>
          </span>
          {nextTonDay ? (
            <span className="nm-mono" style={{ color: "#7dd3fc", fontSize: 11 }}>
              Next TON: D{nextTonDay.day} (+{nextTonDay.ton})
            </span>
          ) : (
            <span className="nm-gold nm-mono" style={{ fontSize: 11 }}>{pctClaimed}% Complete</span>
          )}
        </div>
        <div className="nm-progress" style={{ height: 6, margin: "8px 0 10px" }}>
          <div className="nm-progress-fill" style={{ width: `${pctClaimed}%` }} />
        </div>

        <div className="nm-streak-legend">
          <span><span className="nm-legend-dot" style={{ background: "#38bdf8" }} />TON</span>
          <span><span className="nm-legend-dot" style={{ background: "var(--gold)" }} />NXP</span>
          <span><span className="nm-legend-dot" style={{ background: "var(--green)" }} />Claimed</span>
        </div>

        <div className="nm-streak-grid">
          {schedule.map((item) => {
            const isClaimed = claimedSet.has(Number(item.day)) || (claimedResult && Number(item.day) === todayDay);
            const isToday = !isClaimed && Number(item.day) === todayDay && canClaim;
            const isTon = Number(item.ton ?? 0) > 0;
            const isMissed = !isClaimed && !isToday && Boolean(item.isPast || Number(item.day) < todayDay);
            const rewardLabel = isTon
              ? `${item.ton} TON`
              : item.nova >= 1000
                ? `${Number((item.nova / 1000).toFixed(1))}K NXP`
                : `${item.nova} NXP`;
            return (
              <div
                key={item.day}
                role={isToday ? "button" : undefined}
                tabIndex={isToday ? 0 : undefined}
                onClick={isToday ? handleClaim : undefined}
                onKeyDown={isToday ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); handleClaim(); } } : undefined}
                className={`nm-streak-cell ${isClaimed ? "claimed" : isToday ? "today today-btn" : ""} ${isTon ? "is-ton" : "is-nxp"} ${isMissed ? "missed" : ""}`}
              >
                <div className="nm-mono" style={{ fontWeight: 700 }}>D{item.day}</div>
                <div style={{ fontSize: 8.8, marginTop: 2, fontWeight: isTon ? 700 : 600 }}>
                  {isClaimed ? "✓" : rewardLabel}
                </div>
                {isToday && <div style={{ fontSize: 8, marginTop: 1, fontWeight: 700 }}>TAP</div>}
              </div>
            );
          })}
        </div>

        {claimedResult && (() => {
          const tonWon = Number(claimedResult.ton ?? claimedResult.ton_awarded ?? 0);
          const novaWon = Number(claimedResult.nova ?? claimedResult.nova_awarded ?? 0);
          return (
            <div className="nm-banner nm-gift-reveal" style={{ marginBottom: 10, textAlign: "center" }}>
              Claimed Day {todayDay}:{" "}
              <strong className="nm-green">
                {tonWon > 0 ? `+${tonWon} TON` : `+${Number(novaWon).toLocaleString()} NXP`}
              </strong>
            </div>
          );
        })()}
        {error && <div className="nm-banner warn" style={{ marginBottom: 10 }}>{error}</div>}

        {canClaim ? (
          <button type="button" className="nm-btn nm-btn-gold nm-btn-full" onClick={handleClaim} disabled={busy}>
            {busy
              ? "Claiming..."
              : `Claim Day ${todayDay}${todayItem ? ` (${Number(todayItem.ton) > 0 ? `+${todayItem.ton} TON` : `+${Number(todayItem.nova).toLocaleString()} NXP`})` : ""}`}
          </button>
        ) : (
          <button type="button" className="nm-btn nm-btn-full" onClick={onClose}>
            {claimedResult ? "Awesome!" : "Come Back Tomorrow"}
          </button>
        )}
      </div>
    </div>
  );
}

export function SwapModal({ hashes = 0, swapRate = 11.5054, enabled = true, onSwap, onClose }) {
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [swapResult, setSwapResult] = useState(null);

  const numeric = Number(amount);
  const valid = Number.isFinite(numeric) && numeric > 0 && numeric <= Number(hashes);
  const tonPreview = valid ? +(numeric * Number(swapRate)).toFixed(8) : 0;

  async function submit(e) {
    e.preventDefault();
    if (!valid) {
      setError("Enter a valid hash amount within your balance.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const res = await onSwap(numeric);
      const tonReceived = Number(res?.tonReceived ?? res?.ton_out ?? tonPreview);
      setSwapResult({
        hashesSwapped: numeric,
        tonReceived,
      });
    } catch (err) {
      setError(err.message || "Swap failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nm-backdrop" onClick={onClose}>
      <div className="nm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="nm-sheet-handle" />
        <div className="nm-row" style={{ marginBottom: 12 }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 2 }}>Swap Hashes to TON</div>
            <div className="nm-muted" style={{ fontSize: 12.5 }}>
              Available: <span className="nm-mono nm-green">{Number(hashes).toFixed(8)} H</span>
            </div>
          </div>
          <button type="button" className="nm-icon-btn" onClick={onClose} aria-label="Close swap modal">
            <Icon name="close" size={16} />
          </button>
        </div>

        {swapResult ? (
          <div className="nm-done-box nm-gift-reveal">
            <div style={{ fontSize: 34, marginBottom: 8 }}>✅</div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 16, fontWeight: 800, color: "var(--green)", marginBottom: 6 }}>
              Swapped +{swapResult.tonReceived.toFixed(6)} TON!
            </div>
            <div className="nm-muted" style={{ fontSize: 12.5, marginBottom: 16 }}>
              Converted {swapResult.hashesSwapped.toFixed(6)} H into your TON wallet balance.
            </div>
            <button type="button" className="nm-btn nm-btn-green nm-btn-full" onClick={onClose}>
              Done
            </button>
          </div>
        ) : (
          <>
            <div className="nm-card" style={{ marginBottom: 12, padding: 11 }}>
              <div className="nm-row" style={{ fontSize: 12.5 }}>
                <span className="nm-muted">Server Conversion Rate</span>
                <span className="nm-mono nm-gold">1 H = {Number(swapRate).toFixed(4)} TON</span>
              </div>
            </div>

            {!enabled && (
              <div className="nm-banner warn" style={{ marginBottom: 12 }}>
                Swapping is temporarily paused by the administrator.
              </div>
            )}

            <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div className="nm-swap-box">
                <div className="nm-swap-label">FROM (Wallet Hashes)</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="nm-swap-input"
                    placeholder="0.000000"
                    value={amount}
                    onChange={(e) => {
                      setAmount(e.target.value);
                      setError("");
                    }}
                  />
                  <button
                    type="button"
                    className="nm-btn nm-btn-outline-gold nm-btn-sm"
                    onClick={() => setAmount(String(Number(hashes || 0)))}
                  >
                    MAX
                  </button>
                </div>
                <div className="nm-dim nm-mono" style={{ fontSize: 11, marginTop: 4 }}>
                  Available: {Number(hashes).toFixed(8)} H
                </div>
              </div>

              <div className="nm-quick-pcts">
                {[0.25, 0.5, 0.75, 1].map((pct) => {
                  const val = +(Number(hashes || 0) * pct).toFixed(8);
                  const label = pct === 1 ? "MAX" : `${pct * 100}%`;
                  return (
                    <button
                      key={label}
                      type="button"
                      className={`nm-pct-btn ${Number(amount) > 0 && Math.abs(Number(amount) - val) < 1e-8 ? "active" : ""}`}
                      onClick={() => {
                        setAmount(val > 0 ? String(val) : "");
                        setError("");
                      }}
                    >
                      {label}
                    </button>
                  );
                })}
              </div>

              <div className="nm-swap-arrow" aria-hidden="true">↕</div>

              <div className="nm-swap-box receive">
                <div className="nm-swap-label">YOU RECEIVE (TON)</div>
                <div className="nm-mono nm-green" style={{ fontSize: 21, fontWeight: 700 }}>
                  {tonPreview.toFixed(6)} TON
                </div>
                <div className="nm-dim" style={{ fontSize: 11, marginTop: 3 }}>
                  Instant internal wallet credit
                </div>
              </div>

              {error && <div className="nm-banner warn">{error}</div>}

              <button
                type="submit"
                className="nm-btn nm-btn-green nm-btn-full"
                disabled={busy || !enabled || !valid}
              >
                {busy ? "Swapping..." : "Confirm Swap to TON"}
              </button>

              <div className="nm-dim" style={{ textAlign: "center", fontSize: 11 }}>
                Swap Hashes → TON before withdrawing
              </div>
            </form>
          </>
        )}
      </div>
    </div>
  );
}

export function WithdrawModal({
  tonBalance = 0,
  minWithdrawTon = 2,
  qualifiedFriends = 0,
  requiredRefs = 5,
  activeDaysRequired = 10,
  connectedAddress = "",
  enabled = true,
  onWithdraw,
  onGoSwap,
  onInvite,
  onViewHistory,
  onClose,
}) {
  const [amount, setAmount] = useState(String(Math.max(0, Number(tonBalance || 0)).toFixed(4)));
  const [wallet, setWallet] = useState(connectedAddress || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [submittedAmount, setSubmittedAmount] = useState(null);

  const minMet = Number(tonBalance) >= Number(minWithdrawTon);
  const refsMet = Number(qualifiedFriends) >= Number(requiredRefs);
  const tonShortfall = Math.max(0, Number(minWithdrawTon) - Number(tonBalance));
  const refsShortfall = Math.max(0, Number(requiredRefs) - Number(qualifiedFriends));
  const progressPct = Math.min(100, (Number(tonBalance) / Math.max(0.01, Number(minWithdrawTon))) * 100);
  const refsProgressPct = Math.min(100, (Number(qualifiedFriends) / Math.max(1, Number(requiredRefs))) * 100);
  const numericAmount = Number(amount);

  async function submit(e) {
    e.preventDefault();
    setError("");
    if (!Number.isFinite(numericAmount) || numericAmount < Number(minWithdrawTon)) {
      setError(`Minimum withdrawal is ${minWithdrawTon} TON.`);
      return;
    }
    if (numericAmount > Number(tonBalance)) {
      setError("Amount exceeds your TON balance.");
      return;
    }
    if (!isValidTonAddress(wallet)) {
      setError("Enter a valid TON wallet address (UQ..., EQ..., or raw 0:...).");
      return;
    }
    setBusy(true);
    try {
      await onWithdraw(numericAmount, wallet.trim());
      setSubmittedAmount(numericAmount);
    } catch (err) {
      setError(err.message || "Withdrawal request failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nm-backdrop" onClick={onClose}>
      <div className="nm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="nm-sheet-handle" />
        <div className="nm-row" style={{ marginBottom: 12 }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 2 }}>Withdraw TON</div>
            <div className="nm-muted" style={{ fontSize: 12.5 }}>
              Balance: <span className="nm-mono nm-gold">{Number(tonBalance).toFixed(5)} TON</span>
            </div>
          </div>
          <button type="button" className="nm-icon-btn" onClick={onClose} aria-label="Close withdraw modal">
            <Icon name="close" size={16} />
          </button>
        </div>

        {submittedAmount !== null ? (
          <div className="nm-done-box nm-gift-reveal">
            <div style={{ fontSize: 34, marginBottom: 8 }}>✅</div>
            <div style={{ fontFamily: "var(--font-display)", fontSize: 16, fontWeight: 800, color: "var(--green)", marginBottom: 6 }}>
              Request Submitted!
            </div>
            <div className="nm-muted" style={{ fontSize: 12.5, lineHeight: 1.45, marginBottom: 16 }}>
              Your payout request for <strong className="nm-gold nm-mono">{submittedAmount.toFixed(4)} TON</strong> is queued for admin review before on-chain settlement.
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              {onViewHistory && (
                <button
                  type="button"
                  className="nm-btn nm-btn-gold nm-btn-full"
                  onClick={() => {
                    onClose();
                    onViewHistory();
                  }}
                >
                  View Payout History →
                </button>
              )}
              <button type="button" className="nm-btn nm-btn-full" onClick={onClose}>
                Done
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="nm-card" style={{ marginBottom: 10 }}>
              <div className="nm-row" style={{ fontSize: 12.5, marginBottom: 6 }}>
                <span className="nm-muted">Minimum balance ({minWithdrawTon} TON)</span>
                <span className={minMet ? "nm-green nm-mono" : "nm-gold nm-mono"}>
                  {minMet ? "✓ Met" : `${Number(tonBalance).toFixed(3)} / ${minWithdrawTon}`}
                </span>
              </div>
              <div className="nm-progress">
                <div className="nm-progress-fill" style={{ width: `${progressPct}%` }} />
              </div>
              {!minMet && (
                <div className="nm-shortfall nm-gold">
                  Need {tonShortfall.toFixed(4)} more TON to reach minimum withdrawal.
                </div>
              )}
            </div>

            <div className="nm-card" style={{ marginBottom: 12 }}>
              <div className="nm-row" style={{ fontSize: 12.5, marginBottom: 6 }}>
                <span className="nm-muted">Active referrals ({requiredRefs} required)</span>
                <span className={refsMet ? "nm-green nm-mono" : "nm-red nm-mono"}>
                  {refsMet ? "✓ Met" : `${qualifiedFriends} / ${requiredRefs}`}
                </span>
              </div>
              <div className="nm-progress">
                <div className="nm-progress-fill" style={{ width: `${refsProgressPct}%` }} />
              </div>
              {!refsMet && (
                <div className="nm-shortfall nm-muted">
                  Need <strong className="nm-gold">{refsShortfall}</strong> more active {refsShortfall === 1 ? "friend" : "friends"} to unlock payouts.
                </div>
              )}
              <div className="nm-qual-checklist">
                <div className="nm-qual-checklist-title">ACTIVE FRIEND MEANS:</div>
                <div className="nm-qual-checklist-items">
                  <span>✅ Joined via your referral link</span>
                  <span>✅ Has logged in at least once</span>
                  <span>
                    ✅ Mined for <strong className="nm-gold">{activeDaysRequired}+ days</strong> this month
                  </span>
                </div>
              </div>
              {!refsMet && (
                <button
                  type="button"
                  className="nm-btn nm-btn-outline-gold nm-btn-sm nm-btn-full"
                  style={{ marginTop: 10 }}
                  onClick={() => {
                    onClose();
                    onInvite?.();
                  }}
                >
                  Invite Friends to Unlock
                </button>
              )}
            </div>

            {!enabled && (
              <div className="nm-banner warn" style={{ marginBottom: 12 }}>
                Withdrawals are temporarily paused by the administrator.
              </div>
            )}

            <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div>
                <div className="nm-muted" style={{ fontSize: 12, marginBottom: 4 }}>Amount (TON)</div>
                <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    className="nm-input"
                    value={amount}
                    onChange={(e) => setAmount(e.target.value)}
                    placeholder={String(minWithdrawTon)}
                  />
                  <button
                    type="button"
                    className="nm-btn nm-btn-outline-gold nm-btn-sm"
                    onClick={() => setAmount(String(Number(tonBalance || 0)))}
                  >
                    MAX
                  </button>
                </div>
                <div className="nm-quick-pcts">
                  {[0.25, 0.5, 0.75, 1].map((pct) => {
                    const val = +(Number(tonBalance || 0) * pct).toFixed(5);
                    const label = pct === 1 ? "MAX" : `${pct * 100}%`;
                    return (
                      <button
                        key={label}
                        type="button"
                        className={`nm-pct-btn ${Number(amount) > 0 && Math.abs(Number(amount) - val) < 1e-5 ? "active" : ""}`}
                        onClick={() => setAmount(val > 0 ? String(val) : "")}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div className="nm-row" style={{ marginBottom: 4 }}>
                  <span className="nm-muted" style={{ fontSize: 12 }}>TON Wallet Address</span>
                  {connectedAddress && wallet !== connectedAddress && (
                    <button
                      type="button"
                      style={{ border: "none", background: "none", color: "var(--green)", fontSize: 11, padding: 0 }}
                      onClick={() => setWallet(connectedAddress)}
                    >
                      Use Connected
                    </button>
                  )}
                </div>
                <input
                  type="text"
                  className="nm-input"
                  value={wallet}
                  onChange={(e) => setWallet(e.target.value)}
                  placeholder="UQ... or EQ... TON address"
                />
              </div>

              <div className="nm-muted" style={{ fontSize: 11.5 }}>
                Requests are reviewed manually by an administrator before on-chain settlement.
              </div>

              {error && <div className="nm-banner warn">{error}</div>}

              <div className="nm-grid-2">
                <button
                  type="button"
                  className="nm-btn"
                  onClick={() => {
                    onClose();
                    onGoSwap?.();
                  }}
                >
                  Swap Hashes
                </button>
                <button
                  type="submit"
                  className="nm-btn nm-btn-gold"
                  disabled={busy || !enabled || !minMet || !refsMet}
                >
                  {busy ? "Submitting..." : "Request Payout"}
                </button>
              </div>
              {onViewHistory && (
                <button
                  type="button"
                  className="nm-stats-inline-link"
                  style={{ alignSelf: "center", marginTop: 4 }}
                  onClick={() => {
                    onClose();
                    onViewHistory();
                  }}
                >
                  View Payout History →
                </button>
              )}
            </form>
          </>
        )}
      </div>
    </div>
  );
}

const NOTIF_META = {
  mining: { label: "Mining", cls: "ok" },
  referral: { label: "Team", cls: "info" },
  task: { label: "Task", cls: "ok" },
  rank: { label: "Tier", cls: "warn" },
  payment: { label: "Payment", cls: "warn" },
  announcement: { label: "News", cls: "info" },
  warning: { label: "Alert", cls: "err" },
  system: { label: "System", cls: "pending" },
};

function fmtNotifTime(iso) {
  if (!iso) return "";
  try {
    return new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
  } catch {
    return "";
  }
}

export function NotificationsSheet({
  items = [],
  unreadCount = 0,
  loading = false,
  onMarkRead,
  onMarkAllRead,
  onOpenSettings,
  onClose,
}) {
  return (
    <div className="nm-backdrop" onClick={onClose}>
      <div className="nm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="nm-sheet-handle" />
        <div className="nm-row" style={{ marginBottom: 12 }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 2 }}>
              Notifications {unreadCount > 0 ? `(${unreadCount})` : ""}
            </div>
            <div className="nm-muted" style={{ fontSize: 12 }}>
              Mining updates, rewards, referrals, and payout alerts.
            </div>
          </div>
          <div style={{ display: "flex", gap: 6 }}>
            {onOpenSettings && (
              <button
                type="button"
                className="nm-icon-btn"
                aria-label="Notification settings"
                onClick={onOpenSettings}
              >
                <Icon name="settings" size={15} />
              </button>
            )}
            <button type="button" className="nm-icon-btn" onClick={onClose} aria-label="Close notifications">
              <Icon name="close" size={16} />
            </button>
          </div>
        </div>

        {unreadCount > 0 && (
          <div style={{ marginBottom: 10 }}>
            <button type="button" className="nm-btn nm-btn-outline-gold nm-btn-sm nm-btn-full" onClick={onMarkAllRead}>
              <Icon name="check" size={13} /> Mark All as Read
            </button>
          </div>
        )}

        {loading ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div className="nm-skeleton" style={{ height: 64 }} />
            <div className="nm-skeleton" style={{ height: 64 }} />
            <div className="nm-skeleton" style={{ height: 64 }} />
          </div>
        ) : items.length === 0 ? (
          <div className="nm-card" style={{ textAlign: "center", padding: 24 }}>
            <div className="nm-muted" style={{ fontSize: 13 }}>
              You’re all caught up! New alerts will appear here.
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            {items.map((n) => {
              const meta = NOTIF_META[n.category] ?? NOTIF_META.system;
              const isUnread = !n.read_at;
              return (
                <button
                  key={n.id}
                  type="button"
                  className={`nm-notif-row ${isUnread ? "unread" : ""}`}
                  onClick={() => isUnread && onMarkRead?.(n.id)}
                >
                  <div className="nm-row" style={{ marginBottom: 4 }}>
                    <span className={`nm-status-pill ${meta.cls}`}>{meta.label}</span>
                    <span className="nm-dim nm-mono" style={{ fontSize: 10 }}>
                      {isUnread ? "● " : ""}
                      {fmtNotifTime(n.created_at)}
                    </span>
                  </div>
                  <div style={{ fontWeight: 700, fontSize: 13.5, color: "var(--text)", textAlign: "left" }}>
                    {n.title}
                  </div>
                  <div className="nm-muted" style={{ fontSize: 12.2, textAlign: "left", marginTop: 2 }}>
                    {n.body}
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}

function ToggleRow({ label, hint, checked, disabled = false, onChange }) {
  return (
    <div className="nm-toggle-row">
      <div style={{ minWidth: 0 }}>
        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{label}</div>
        {hint && <div className="nm-muted" style={{ fontSize: 11.5 }}>{hint}</div>}
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        className={`nm-switch ${checked ? "on" : ""}`}
        onClick={() => onChange?.(!checked)}
      >
        <span className="nm-switch-knob" />
      </button>
    </div>
  );
}

export function SettingsSheet({
  user,
  soundEnabled = false,
  hapticsEnabled = true,
  savingPref = false,
  onToggleSound,
  onTestSound,
  onToggleHaptics,
  onUpdatePrefs,
  onClose,
}) {
  const masterMuted = Boolean(user?.notifications_muted);

  return (
    <div className="nm-backdrop" onClick={onClose}>
      <div className="nm-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="nm-sheet-handle" />
        <div className="nm-row" style={{ marginBottom: 12 }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 2 }}>Settings & Preferences</div>
            <div className="nm-muted" style={{ fontSize: 12 }}>
              Control sound, vibration, and alert categories.
            </div>
          </div>
          <button type="button" className="nm-icon-btn" onClick={onClose} aria-label="Close settings">
            <Icon name="close" size={16} />
          </button>
        </div>

        <div className="nm-card" style={{ marginBottom: 10 }}>
          <div className="nm-card-title" style={{ marginBottom: 8 }}>Audio & Feedback</div>
          <ToggleRow
            label="Sound Effects"
            hint="Optional subtle sounds (off by default)"
            checked={soundEnabled}
            onChange={onToggleSound}
          />
          <ToggleRow
            label="Vibration / Haptics"
            hint="Tactile feedback on taps and rewards"
            checked={hapticsEnabled}
            onChange={onToggleHaptics}
          />
          <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
            <button
              type="button"
              className="nm-btn nm-btn-outline-gold nm-btn-sm"
              style={{ flex: 1 }}
              onClick={onTestSound}
            >
              <Icon name="volume" size={13} /> Test Sound
            </button>
            <button
              type="button"
              className="nm-btn nm-btn-sm"
              style={{ flex: 1 }}
              onClick={() => onToggleSound?.(false)}
              disabled={!soundEnabled}
            >
              <Icon name="volumeOff" size={13} /> Mute Now
            </button>
          </div>
        </div>

        <div className="nm-card" style={{ marginBottom: 10 }}>
          <div className="nm-card-title" style={{ marginBottom: 8 }}>Telegram & Alert Categories</div>
          <ToggleRow
            label="All Alerts"
            hint={masterMuted ? "Muted — only critical account alerts send" : "Receive Telegram & app updates"}
            checked={!masterMuted}
            disabled={savingPref}
            onChange={(on) => onUpdatePrefs?.({ notificationsMuted: !on })}
          />
          <ToggleRow
            label="Mining Session Ready"
            hint="Notify when a session completes"
            checked={user?.notify_mining_ready !== false}
            disabled={savingPref || masterMuted}
            onChange={(on) => onUpdatePrefs?.({ notifyMiningReady: on })}
          />
          <ToggleRow
            label="Referrals & Milestones"
            hint="New friend signups and milestone unlocks"
            checked={user?.notify_referrals !== false}
            disabled={savingPref || masterMuted}
            onChange={(on) => onUpdatePrefs?.({ notifyReferrals: on })}
          />
          <ToggleRow
            label="Tasks & Achievements"
            hint="Task verifications and tier upgrades"
            checked={user?.notify_tasks !== false}
            disabled={savingPref || masterMuted}
            onChange={(on) => onUpdatePrefs?.({ notifyTasks: on })}
          />
          <ToggleRow
            label="Payments & Withdrawals"
            hint="Shop confirmations and payout statuses"
            checked={user?.notify_payments !== false}
            disabled={savingPref || masterMuted}
            onChange={(on) => onUpdatePrefs?.({ notifyPayments: on })}
          />
          <ToggleRow
            label="Announcements"
            hint="Platform news and important updates"
            checked={user?.notify_announcements !== false}
            disabled={savingPref || masterMuted}
            onChange={(on) => onUpdatePrefs?.({ notifyAnnouncements: on })}
          />
        </div>

        <div className="nm-card" style={{ padding: 11 }}>
          <div className="nm-row" style={{ fontSize: 12 }}>
            <span className="nm-muted">Account ID</span>
            <span className="nm-mono nm-gold">TG #{user?.telegram_id ?? "—"}</span>
          </div>
        </div>
      </div>
    </div>
  );
}
