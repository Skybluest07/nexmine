import React, { useMemo, useState } from "react";
import { Icon } from "./Icons.jsx";
import { isValidTonAddress } from "../lib/ton.js";

const CONFETTI_COLORS = ["#f5c842", "#39ff8a", "#38bdf8", "#f97316", "#a855f7", "#ffffff"];

export function GiftPopup({ welcomeTon = 1.5, onClaim, onClose }) {
  const [stage, setStage] = useState("box"); // box -> opened
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const particles = useMemo(
    () =>
      Array.from({ length: 24 }, (_, i) => {
        const angle = (Math.PI * 2 * i) / 24;
        const dist = 55 + ((i * 29) % 75);
        return {
          id: i,
          color: CONFETTI_COLORS[i % CONFETTI_COLORS.length],
          dx: `${Math.round(Math.cos(angle) * dist)}px`,
          dy: `${Math.round(Math.sin(angle) * dist - 20)}px`,
          delay: `${(i % 6) * 0.04}s`,
        };
      }),
    []
  );

  async function handleOpen() {
    setBusy(true);
    setError("");
    try {
      await onClaim();
      setStage("opened");
    } catch (err) {
      setError(err.message || "Could not open welcome gift.");
    } finally {
      setBusy(false);
    }
  }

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

        {stage === "box" ? (
          <>
            <div className="nm-badge" style={{ position: "static", display: "inline-block", marginBottom: 12 }}>
              WELCOME GIFT
            </div>
            <div style={{ padding: "12px 0 8px" }}>
              <span className="nm-gift-box" role="img" aria-label="Gift box">🎁</span>
            </div>
            <h2 style={{ fontFamily: "var(--font-display)", fontSize: 19, color: "var(--gold)", margin: "6px 0" }}>
              Welcome to NEXMINE
            </h2>
            <p className="nm-muted" style={{ fontSize: 14, margin: "0 0 16px" }}>
              Open your starter welcome gift box to unlock your bonus of{" "}
              <strong className="nm-green">{Number(welcomeTon).toFixed(2)} TON</strong>.
            </p>
            {error && <div className="nm-banner warn" style={{ marginBottom: 12 }}>{error}</div>}
            <button type="button" className="nm-btn nm-btn-gold nm-btn-full" onClick={handleOpen} disabled={busy}>
              {busy ? "Opening..." : "Open Welcome Gift"}
            </button>
          </>
        ) : (
          <div style={{ position: "relative" }}>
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
              Gift Unlocked!
            </h2>
            <div
              className="nm-mono nm-gold"
              style={{ fontSize: 28, fontWeight: 700, margin: "8px 0 10px" }}
            >
              +{Number(welcomeTon).toFixed(2)} TON
            </div>
            <p className="nm-muted" style={{ fontSize: 13.5, margin: "0 0 18px" }}>
              Your starter balance is active in your NEXMINE account. Start mining daily sessions to grow your earnings.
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
  const canClaimFromData =
    streak?.canClaimToday ??
    schedule.some((item) => Number(item.day) === todayDay && !claimedSet.has(Number(item.day)));
  const canClaim = Boolean(canClaimFromData && !claimedResult);

  async function handleClaim() {
    setBusy(true);
    setError("");
    try {
      const res = await onClaim(todayDay);
      setClaimedResult(res);
    } catch (err) {
      setError(err.message || "Could not claim streak reward.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="nm-backdrop center" onClick={onClose}>
      <div className="nm-modal-card" onClick={(e) => e.stopPropagation()}>
        <div className="nm-row" style={{ marginBottom: 8 }}>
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

        <div className="nm-streak-grid">
          {schedule.map((item) => {
            const isClaimed = claimedSet.has(item.day) || (claimedResult && item.day === todayDay);
            const isToday = !isClaimed && item.day === todayDay && canClaim;
            return (
              <div
                key={item.day}
                className={`nm-streak-cell ${isClaimed ? "claimed" : isToday ? "today" : ""}`}
              >
                <div className="nm-mono" style={{ fontWeight: 700 }}>D{item.day}</div>
                <div style={{ fontSize: 9.5, marginTop: 2 }}>
                  {item.ton > 0 ? `${item.ton} TON` : `${item.nova} NXP`}
                </div>
                {isClaimed && <div style={{ fontSize: 9, marginTop: 1 }}>✓</div>}
              </div>
            );
          })}
        </div>

        {claimedResult && (() => {
          const tonWon = Number(claimedResult.ton ?? claimedResult.ton_awarded ?? 0);
          const novaWon = Number(claimedResult.nova ?? claimedResult.nova_awarded ?? 0);
          return (
            <div className="nm-banner" style={{ marginBottom: 10, textAlign: "center" }}>
              Claimed Day {todayDay}:{" "}
              <strong className="nm-green">
                {tonWon > 0 ? `+${tonWon} TON` : `+${novaWon} NXP`}
              </strong>
            </div>
          );
        })()}
        {error && <div className="nm-banner warn" style={{ marginBottom: 10 }}>{error}</div>}

        {canClaim ? (
          <button type="button" className="nm-btn nm-btn-gold nm-btn-full" onClick={handleClaim} disabled={busy}>
            {busy ? "Claiming..." : `Claim Day ${todayDay} Reward`}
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
      await onSwap(numeric);
      onClose();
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
          <div style={{ display: "flex", gap: 8 }}>
            <input
              type="number"
              step="any"
              min="0"
              className="nm-input"
              placeholder="0.00000000"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <button
              type="button"
              className="nm-btn nm-btn-outline-gold nm-btn-sm"
              onClick={() => setAmount(String(Number(hashes || 0)))}
            >
              MAX
            </button>
          </div>

          <div className="nm-card" style={{ padding: 12 }}>
            <div className="nm-row" style={{ fontSize: 13 }}>
              <span className="nm-muted">Estimated TON Received</span>
              <span className="nm-mono nm-green" style={{ fontSize: 16, fontWeight: 700 }}>
                {tonPreview.toFixed(6)} TON
              </span>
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
        </form>
      </div>
    </div>
  );
}

export function WithdrawModal({
  tonBalance = 0,
  minWithdrawTon = 2,
  qualifiedFriends = 0,
  requiredRefs = 5,
  connectedAddress = "",
  enabled = true,
  onWithdraw,
  onGoSwap,
  onInvite,
  onClose,
}) {
  const [amount, setAmount] = useState(String(Math.max(0, Number(tonBalance || 0)).toFixed(4)));
  const [wallet, setWallet] = useState(connectedAddress || "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const minMet = Number(tonBalance) >= Number(minWithdrawTon);
  const refsMet = Number(qualifiedFriends) >= Number(requiredRefs);
  const progressPct = Math.min(100, (Number(tonBalance) / Math.max(0.01, Number(minWithdrawTon))) * 100);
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
      onClose();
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
        </div>

        <div className="nm-card" style={{ marginBottom: 12 }}>
          <div className="nm-row" style={{ fontSize: 12.5 }}>
            <span className="nm-muted">Active referrals ({requiredRefs} required)</span>
            <span className={refsMet ? "nm-green nm-mono" : "nm-red nm-mono"}>
              {refsMet ? "✓ Met" : `${qualifiedFriends} / ${requiredRefs}`}
            </span>
          </div>
          {!refsMet && (
            <button
              type="button"
              className="nm-btn nm-btn-outline-gold nm-btn-sm nm-btn-full"
              style={{ marginTop: 8 }}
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
            <div style={{ display: "flex", gap: 8 }}>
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
        </form>
      </div>
    </div>
  );
}
