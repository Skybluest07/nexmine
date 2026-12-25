import React, { useMemo, useState } from "react";
import { Icon } from "./Icons.jsx";

const RANGE_OPTIONS = [
  { key: "7d", label: "7D" },
  { key: "30d", label: "30D" },
  { key: "90d", label: "90D" },
  { key: "all", label: "ALL" },
];

const CATEGORY_OPTIONS = [
  { key: "all", label: "All" },
  { key: "mining", label: "Mining" },
  { key: "purchases", label: "Purchases" },
  { key: "rewards", label: "Rewards" },
  { key: "tasks", label: "Tasks" },
  { key: "swaps", label: "Swaps" },
  { key: "withdrawals", label: "Withdrawals" },
];

const TX_LABELS = {
  mining_claim: "Mining Claim",
  shop_purchase: "Shop Upgrade",
  welcome_bonus: "Welcome Bonus",
  referral_bonus: "Referral Bonus",
  referral_milestone: "Referral Milestone",
  streak_reward: "Daily Check-In",
  slot_win: "Slot Reward",
  dice_roll: "Dice Reward",
  ad_reward: "Ad Reward",
  admin_adjustment: "Account Adjustment",
  task_reward: "Task Reward",
  swap_debit: "Swap Out",
  swap_credit: "Swap In",
  withdraw_debit: "Withdrawal",
  withdraw_refund: "Withdrawal Refund",
  deposit_ton: "Deposit",
};

function fmtNum(v, decimals = 0) {
  return Number(v ?? 0).toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });
}

function fmtShortDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function fmtAxisDate(ymd) {
  if (!ymd || typeof ymd !== "string") return "";
  const parts = ymd.split("-");
  if (parts.length !== 3) return ymd;
  return `${parts[1]}/${parts[2]}`;
}

function fmtCountdown(ms) {
  const s = Math.max(0, Math.floor(Number(ms ?? 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  return [h, m, sec].map((n) => String(n).padStart(2, "0")).join(":");
}

function fmtSignedAmount(amount, asset) {
  const n = Number(amount ?? 0);
  const sign = n > 0 ? "+" : "";
  const upper = String(asset ?? "").toUpperCase();
  if (upper === "NOVA") return `${sign}${fmtNum(n, 0)} NXP`;
  if (upper === "TON") return `${sign}${n.toFixed(5)} TON`;
  return `${sign}${n.toFixed(6)} H`;
}

function MiningPerformanceChart({ series = [], dataAvailable }) {
  const [selectedIdx, setSelectedIdx] = useState(null);
  const maxHashes = useMemo(
    () => Math.max(0.000001, ...series.map((d) => Number(d.hashes ?? 0))),
    [series]
  );

  if (!dataAvailable || series.length === 0) {
    return (
      <div className="nm-stats-empty">
        <div style={{ fontFamily: "var(--font-display)", fontSize: 12, color: "var(--text-muted)", marginBottom: 4 }}>
          No mining history in this range
        </div>
        <div className="nm-dim" style={{ fontSize: 12 }}>
          Complete and claim a mining session to populate your verified daily chart.
        </div>
      </div>
    );
  }

  const visible = series.slice(-21);
  const width = 340;
  const height = 132;
  const padTop = 14;
  const padBottom = 22;
  const innerH = height - padTop - padBottom;
  const slotW = width / Math.max(1, visible.length);
  const barW = Math.max(6, Math.min(24, slotW * 0.62));
  const activePoint = selectedIdx !== null && visible[selectedIdx] ? visible[selectedIdx] : visible[visible.length - 1];

  return (
    <div className="nm-chart-wrap">
      {activePoint && (
        <div className="nm-row" style={{ marginBottom: 6, fontSize: 11.5 }}>
          <span className="nm-mono nm-muted">{activePoint.date}</span>
          <span className="nm-mono">
            <strong className="nm-green">+{Number(activePoint.hashes ?? 0).toFixed(6)} H</strong>
            <span className="nm-dim"> · {activePoint.sessions} sess</span>
          </span>
        </div>
      )}
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="nm-chart-svg"
        role="img"
        aria-label="Daily verified mining performance chart"
      >
        <line x1="0" y1={padTop + innerH} x2={width} y2={padTop + innerH} stroke="rgba(255,255,255,0.12)" strokeWidth="1" />
        <line x1="0" y1={padTop + innerH / 2} x2={width} y2={padTop + innerH / 2} stroke="rgba(255,255,255,0.05)" strokeDasharray="3 3" strokeWidth="1" />
        {visible.map((d, idx) => {
          const val = Math.max(0, Number(d.hashes ?? 0));
          const ratio = maxHashes > 0 ? val / maxHashes : 0;
          const bh = val > 0 ? Math.max(4, ratio * innerH) : 2;
          const x = idx * slotW + (slotW - barW) / 2;
          const y = padTop + innerH - bh;
          const isSelected = activePoint?.date === d.date;
          const showLabel =
            visible.length <= 7 || idx === 0 || idx === visible.length - 1 || idx === Math.floor(visible.length / 2);
          return (
            <g
              key={d.date}
              style={{ cursor: "pointer" }}
              onClick={() => setSelectedIdx(idx)}
              onMouseEnter={() => setSelectedIdx(idx)}
            >
              <rect
                x={x}
                y={y}
                width={barW}
                height={bh}
                rx="3"
                fill={isSelected ? "#f5c842" : val > 0 ? "#39ff8a" : "rgba(255,255,255,0.12)"}
                opacity={isSelected ? 1 : 0.82}
              />
              {showLabel && (
                <text
                  x={x + barW / 2}
                  y={height - 6}
                  textAnchor="middle"
                  fill="rgba(232,238,245,0.52)"
                  fontSize="9"
                  fontFamily="JetBrains Mono, monospace"
                >
                  {fmtAxisDate(d.date)}
                </text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

export function StatsTab({
  data,
  loading,
  error,
  query,
  onQueryChange,
  onRetry,
  onGoHome,
  liveProgress,
  liveRemainingMs,
  liveActive,
  liveClaimable,
}) {
  const overview = data?.overview ?? null;
  const analytics = data?.analytics ?? null;
  const history = data?.history ?? { items: [], total: 0, limit: 15, offset: 0, hasMore: false };

  const effectiveStatus = liveActive
    ? liveClaimable
      ? "claimable"
      : "mining"
    : overview?.activeSessionStatus ?? "idle";
  const effectiveProgress = liveActive
    ? Math.round((liveProgress ?? 0) * 100)
    : Math.round(Number(overview?.currentProgress ?? 0) * 100);
  const effectiveRemainingMs = liveActive ? liveRemainingMs : Number(overview?.activeRemainingMs ?? 0);

  const pageNum = Math.floor(Number(query.offset ?? 0) / Number(query.limit ?? 15)) + 1;
  const totalPages = Math.max(1, Math.ceil(Number(history.total ?? 0) / Number(query.limit ?? 15)));

  return (
    <div className="nm-stats-root">
      {/* Privacy-scoped Header */}
      <div className="nm-card nm-card-gold">
        <div className="nm-row" style={{ alignItems: "flex-start" }}>
          <div>
            <div className="nm-card-title" style={{ marginBottom: 4, display: "flex", alignItems: "center", gap: 6 }}>
              <Icon name="lock" size={13} /> Private Mining Stats
            </div>
            <div className="nm-muted" style={{ fontSize: 12.5 }}>
              Personal performance, verified earnings, and private account history. Only visible to you.
            </div>
          </div>
          <span className="nm-status-pill ok">Private</span>
        </div>
      </div>

      {error && (
        <div className="nm-banner warn" style={{ justifyContent: "space-between", alignItems: "center" }}>
          <span>{error}</span>
          <button type="button" className="nm-btn nm-btn-sm nm-btn-outline-gold" onClick={onRetry}>
            Retry
          </button>
        </div>
      )}

      {loading && !data && (
        <div className="nm-card" style={{ textAlign: "center", padding: "28px 16px" }}>
          <div className="nm-muted" style={{ fontSize: 13 }}>Loading your private analytics…</div>
        </div>
      )}

      {overview && (
        <>
          {/* Personal Overview KPI Grid */}
          <div className="nm-card">
            <div className="nm-row" style={{ marginBottom: 10 }}>
              <span className="nm-card-title" style={{ margin: 0 }}>Personal Overview</span>
              <span className={`nm-status-pill ${effectiveStatus === "claimable" ? "warn" : effectiveStatus === "mining" ? "ok" : "pending"}`}>
                {effectiveStatus === "claimable"
                  ? "Ready to Claim"
                  : effectiveStatus === "mining"
                    ? `Active · ${fmtCountdown(effectiveRemainingMs)}`
                    : "Idle"}
              </span>
            </div>

            <div className="nm-stats-kpi-grid">
              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Verified Power</span>
                <strong className="nm-mono nm-gold nm-stats-num">{fmtNum(overview.totalPower)}</strong>
                <span className="nm-dim" style={{ fontSize: 10.5 }}>
                  Base {fmtNum(overview.basePower)} · Shop {fmtNum(overview.purchasedPower)}
                  {Number(overview.bonusPower ?? 0) > 0 ? ` · Bonus ${fmtNum(overview.bonusPower)}` : ""}
                </span>
              </div>

              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Current Daily Rate</span>
                <strong className="nm-mono nm-green nm-stats-num">
                  {Number(overview.currentDailyHashes ?? 0).toFixed(5)} H
                </strong>
                <span className="nm-dim" style={{ fontSize: 10.5 }}>
                  +{Number(overview.currentSessionHashes ?? 0).toFixed(5)} H / {overview.sessionHours ?? 24}h
                </span>
              </div>

              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Available Wallet</span>
                <strong className="nm-mono nm-stats-num">{Number(overview.walletTon ?? 0).toFixed(5)} TON</strong>
                <span className="nm-dim" style={{ fontSize: 10.5 }}>
                  {Number(overview.walletHashes ?? 0).toFixed(5)} H · {fmtNum(overview.novaBalance)} NXP
                </span>
              </div>

              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Total NXP Earned</span>
                <strong className="nm-mono nm-gold nm-stats-num">{fmtNum(overview.totalNovaEarned)}</strong>
                <span className="nm-dim" style={{ fontSize: 10.5 }}>Verified ledger total</span>
              </div>

              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Total TON Earned</span>
                <strong className="nm-mono nm-green nm-stats-num">
                  {Number(overview.totalTonEarned ?? 0).toFixed(5)}
                </strong>
                <span className="nm-dim" style={{ fontSize: 10.5 }}>Excludes refunds</span>
              </div>

              <div className="nm-stats-kpi">
                <span className="nm-stat-label">Session Progress</span>
                <strong className={`nm-mono nm-stats-num ${effectiveStatus === "claimable" ? "nm-gold" : "nm-green"}`}>
                  {effectiveStatus === "idle" ? "—" : `${effectiveProgress}%`}
                </strong>
                <button
                  type="button"
                  className="nm-stats-inline-link"
                  onClick={onGoHome}
                >
                  Open Core →
                </button>
              </div>
            </div>
          </div>

          {/* Mining Analytics + Real Historical Chart */}
          <div className="nm-card nm-card-green">
            <div className="nm-row" style={{ marginBottom: 10, flexWrap: "wrap", gap: 8 }}>
              <span className="nm-card-title" style={{ margin: 0, color: "var(--green)" }}>
                Mining Performance
              </span>
              <div className="nm-range-pills" role="group" aria-label="Chart date range">
                {RANGE_OPTIONS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={`nm-range-btn ${query.range === opt.key ? "active" : ""}`}
                    onClick={() => onQueryChange({ range: opt.key })}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="nm-grid-3" style={{ marginBottom: 10 }}>
              <div className="nm-stat-box">
                <div className="nm-stat-label">Today</div>
                <div className="nm-stat-val nm-green">
                  {Number(analytics?.todayMiningHashes ?? 0).toFixed(4)} H
                </div>
                <div className="nm-dim nm-mono" style={{ fontSize: 9.5 }}>
                  +{fmtNum(analytics?.todayMiningNova ?? 0)} NXP
                </div>
              </div>
              <div className="nm-stat-box">
                <div className="nm-stat-label">7 Days</div>
                <div className="nm-stat-val nm-gold">
                  {Number(analytics?.weekMiningHashes ?? 0).toFixed(4)} H
                </div>
                <div className="nm-dim nm-mono" style={{ fontSize: 9.5 }}>
                  +{fmtNum(analytics?.weekMiningNova ?? 0)} NXP
                </div>
              </div>
              <div className="nm-stat-box">
                <div className="nm-stat-label">30 Days</div>
                <div className="nm-stat-val">
                  {Number(analytics?.monthMiningHashes ?? 0).toFixed(4)} H
                </div>
                <div className="nm-dim nm-mono" style={{ fontSize: 9.5 }}>
                  +{fmtNum(analytics?.monthMiningNova ?? 0)} NXP
                </div>
              </div>
            </div>

            <div className="nm-grid-2" style={{ marginBottom: 12 }}>
              <div className="nm-stat-box" style={{ textAlign: "left" }}>
                <div className="nm-stat-label">Completed Sessions</div>
                <div className="nm-mono" style={{ fontSize: 16, fontWeight: 700, marginTop: 2 }}>
                  {fmtNum(analytics?.completedSessionsCount ?? 0)}
                </div>
              </div>
              <div className="nm-stat-box" style={{ textAlign: "left" }}>
                <div className="nm-stat-label">Avg Verified Rate</div>
                <div className="nm-mono nm-green" style={{ fontSize: 14, fontWeight: 700, marginTop: 2 }}>
                  {Number(analytics?.averageVerifiedRateHashesPerSession ?? 0).toFixed(5)} H/sess
                </div>
              </div>
            </div>

            <MiningPerformanceChart
              series={analytics?.chartSeries ?? []}
              dataAvailable={Boolean(analytics?.dataAvailable)}
            />
          </div>
        </>
      )}

      {/* Personal History with Category, Date Filter & Pagination */}
      <div className="nm-card">
        <div className="nm-row" style={{ marginBottom: 10 }}>
          <span className="nm-card-title" style={{ margin: 0 }}>Personal History</span>
          <span className="nm-dim nm-mono" style={{ fontSize: 11 }}>
            {fmtNum(history.total ?? 0)} records
          </span>
        </div>

        <div className="nm-filter-scroll" role="tablist" aria-label="History category filters">
          {CATEGORY_OPTIONS.map((c) => (
            <button
              key={c.key}
              type="button"
              role="tab"
              aria-selected={query.category === c.key}
              className={`nm-filter-chip ${query.category === c.key ? "active" : ""}`}
              onClick={() => onQueryChange({ category: c.key, offset: 0 })}
            >
              {c.label}
            </button>
          ))}
        </div>

        <div className="nm-date-filters">
          <label className="nm-date-field">
            <span>From</span>
            <input
              type="date"
              value={query.from || ""}
              onChange={(e) => onQueryChange({ from: e.target.value, offset: 0 })}
            />
          </label>
          <label className="nm-date-field">
            <span>To</span>
            <input
              type="date"
              value={query.to || ""}
              onChange={(e) => onQueryChange({ to: e.target.value, offset: 0 })}
            />
          </label>
          {(query.from || query.to) && (
            <button
              type="button"
              className="nm-btn nm-btn-sm nm-btn-clear"
              onClick={() => onQueryChange({ from: "", to: "", offset: 0 })}
            >
              Clear
            </button>
          )}
        </div>

        {loading ? (
          <div className="nm-muted" style={{ fontSize: 12.5, padding: "14px 0", textAlign: "center" }}>
            Updating history…
          </div>
        ) : (history.items ?? []).length === 0 ? (
          <div className="nm-stats-empty" style={{ marginTop: 6 }}>
            <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
              No matching records found.
            </div>
            <div className="nm-dim" style={{ fontSize: 11.5, marginTop: 2 }}>
              Try another category or date range.
            </div>
          </div>
        ) : (
          <div style={{ display: "flex", flexDirection: "column", gap: 7, marginTop: 8 }}>
            {history.items.map((item) => {
              const positive = Number(item.amount ?? 0) >= 0;
              return (
                <div key={item.id} className="nm-list-item nm-stats-row">
                  <div style={{ minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 12.5, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {TX_LABELS[item.txType] || item.txType}
                    </div>
                    <div className="nm-dim nm-mono" style={{ fontSize: 10.5, marginTop: 1 }}>
                      {fmtShortDate(item.createdAt)}
                      {item.description ? ` · ${item.description}` : ""}
                    </div>
                  </div>
                  <div style={{ textAlign: "right", flexShrink: 0 }}>
                    <div className={`nm-mono ${positive ? "nm-green" : "nm-red"}`} style={{ fontSize: 12, fontWeight: 700 }}>
                      {fmtSignedAmount(item.amount, item.asset)}
                    </div>
                    {item.balanceAfter !== null && item.balanceAfter !== undefined && (
                      <div className="nm-dim nm-mono" style={{ fontSize: 9.5 }}>
                        Bal: {Number(item.balanceAfter).toFixed(item.asset === "NOVA" ? 0 : 4)}
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {Number(history.total ?? 0) > Number(query.limit ?? 15) && (
          <div className="nm-row" style={{ marginTop: 12 }}>
            <button
              type="button"
              className="nm-btn nm-btn-sm"
              disabled={Number(query.offset ?? 0) <= 0 || loading}
              onClick={() => onQueryChange({ offset: Math.max(0, Number(query.offset ?? 0) - Number(query.limit ?? 15)) })}
            >
              Prev
            </button>
            <span className="nm-mono nm-dim" style={{ fontSize: 11.5 }}>
              Page {pageNum} / {totalPages}
            </span>
            <button
              type="button"
              className="nm-btn nm-btn-sm"
              disabled={!history.hasMore || loading}
              onClick={() => onQueryChange({ offset: Number(query.offset ?? 0) + Number(query.limit ?? 15) })}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
