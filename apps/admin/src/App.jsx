import React, { useCallback, useEffect, useRef, useState } from "react";
import { adminApi, clearAdminToken } from "./lib/api.js";
import AuthGate from "./components/AuthGate.jsx";
import UsersSection from "./components/UsersSection.jsx";
import {
  MiningSection,
  ReferralsSection,
  WithdrawalsSection,
  PaymentsSection,
  ShopSection,
  RewardsSection,
} from "./components/OperationsSections.jsx";
import {
  AnnouncementsSection,
  AnalyticsSection,
  AdminsSection,
  SettingsSection,
} from "./components/PlatformSections.jsx";
import {
  IconGrid,
  IconUsers,
  IconPickaxe,
  IconShare,
  IconArrowUpRight,
  IconWallet,
  IconBox,
  IconGift,
  IconMegaphone,
  IconChart,
  IconShield,
  IconSliders,
  IconMenu,
  IconLogout,
  IconRefresh,
} from "./components/Icons.jsx";

const EMBLEM = `${import.meta.env.BASE_URL}images/nexmine-emblem.jpg`;

const NAV_GROUPS = [
  {
    label: "Core",
    items: [
      { id: "overview", label: "Overview", perm: "overview", icon: IconGrid },
      { id: "analytics", label: "Analytics", perm: "analytics", icon: IconChart },
      { id: "users", label: "Users", perm: "users", icon: IconUsers },
    ],
  },
  {
    label: "Economy",
    items: [
      { id: "mining", label: "Mining", perm: "mining", icon: IconPickaxe },
      { id: "referrals", label: "Referrals", perm: "referrals", icon: IconShare },
      { id: "withdrawals", label: "Withdrawals", perm: "withdrawals", icon: IconArrowUpRight },
      { id: "payments", label: "TON & Payments", perm: "payments", icon: IconWallet },
      { id: "shop", label: "Shop & Upgrades", perm: "shop", icon: IconBox },
      { id: "rewards", label: "Rewards & Games", perm: "rewards", icon: IconGift },
    ],
  },
  {
    label: "Platform",
    items: [
      { id: "announcements", label: "Announcements", perm: "announcements", icon: IconMegaphone },
      { id: "admins", label: "Admins & Logs", perm: "admins", icon: IconShield },
      { id: "settings", label: "Settings", perm: "settings", icon: IconSliders },
    ],
  },
];

function fmtNum(v, d = 0) {
  return Number(v ?? 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}
function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}

function OverviewView({ toast }) {
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.overview();
      setData(res);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  if (!data) return <div className="adm-empty">Loading live platform metrics...</div>;
  const { kpis, systemHealth, recentAudit } = data;

  return (
    <div className="adm-form-stack">
      <div className="adm-row" style={{ justifyContent: "space-between" }}>
        <div className="muted" style={{ fontSize: 12 }}>Real-time aggregates from platform database.</div>
        <button type="button" className="adm-btn adm-btn-sm" onClick={load}><IconRefresh /> Refresh</button>
      </div>

      <div className="adm-grid-4">
        <div className="adm-kpi">
          <div className="adm-kpi-label">Registered Users</div>
          <div className="adm-kpi-value">{fmtNum(kpis.totalUsers)}</div>
          <div className="adm-kpi-meta">{kpis.newToday} today · {kpis.newWeek} in 7d</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Active Users (24h)</div>
          <div className="adm-kpi-value">{fmtNum(kpis.active24h)}</div>
          <div className="adm-kpi-meta">{kpis.suspendedCount} suspended/banned</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Mining Sessions</div>
          <div className="adm-kpi-value">{fmtNum(kpis.activeSessions)}</div>
          <div className="adm-kpi-meta">{fmtNum(kpis.claimedSessions)} claimed total</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Pending Withdrawals</div>
          <div className="adm-kpi-value warn">{fmtNum(kpis.pendingWithdrawalsCount)}</div>
          <div className="adm-kpi-meta">{fmtNum(kpis.pendingWithdrawalsTon, 4)} TON awaiting review</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Completed Withdrawals</div>
          <div className="adm-kpi-value">{fmtNum(kpis.completedWithdrawalsTon, 4)}</div>
          <div className="adm-kpi-meta">{kpis.completedWithdrawalsCount} payouts sent</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Confirmed Deposits</div>
          <div className="adm-kpi-value pos">{fmtNum(kpis.confirmedDepositsTon, 4)}</div>
          <div className="adm-kpi-meta">{kpis.confirmedOrdersCount} verified shop orders</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">NOVA Issued</div>
          <div className="adm-kpi-value">{fmtNum(kpis.totalNovaIssued)}</div>
          <div className="adm-kpi-meta">Total positive ledger credits</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Referrals</div>
          <div className="adm-kpi-value">{fmtNum(kpis.totalReferrals)}</div>
          <div className="adm-kpi-meta">{kpis.activeReferrals} active · {kpis.flaggedReferrals} flagged</div>
        </div>
      </div>

      <div className="adm-grid-2">
        <div className="adm-card">
          <div className="adm-card-title" style={{ marginBottom: 12 }}>System Connectivity</div>
          <dl className="adm-kv">
            <dt>Database</dt>
            <dd>
              <span className={systemHealth.database === "supabase_connected" ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>
                {systemHealth.database === "supabase_connected" ? "Supabase connected" : "In-memory preview"}
              </span>
            </dd>
            <dt>Telegram Bot</dt>
            <dd>
              <span className={systemHealth.telegramBot === "active" ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>
                {systemHealth.telegramBot}
              </span>
            </dd>
            <dt>TON Verification</dt>
            <dd>
              <span className={systemHealth.tonVerification === "configured" ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>
                {systemHealth.tonVerification}
              </span>
            </dd>
            <dt>API Uptime</dt>
            <dd className="mono">{Math.floor(systemHealth.uptimeSeconds / 60)}m {systemHealth.uptimeSeconds % 60}s</dd>
          </dl>
        </div>

        <div className="adm-card">
          <div className="adm-card-title" style={{ marginBottom: 12 }}>Recent Operator Activity</div>
          {recentAudit.length === 0 ? (
            <div className="muted">No operator actions recorded yet.</div>
          ) : (
            <div className="adm-form-stack" style={{ gap: 8 }}>
              {recentAudit.slice(0, 6).map((a) => (
                <div key={a.id} className="adm-row" style={{ justifyContent: "space-between", fontSize: 12 }}>
                  <div>
                    <span className="mono">{a.action}</span>
                    <span className="subtle"> · {a.admin_email}</span>
                  </div>
                  <span className="subtle">{fmtDate(a.created_at)}</span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export default function App() {
  const [authStatus, setAuthStatus] = useState(null);
  const [admin, setAdmin] = useState(null);
  const [active, setActive] = useState("overview");
  const [menuOpen, setMenuOpen] = useState(false);
  const [toastMsg, setToastMsg] = useState(null);
  const toastTimer = useRef(null);

  const toast = useCallback((message, kind = "ok") => {
    setToastMsg({ message, kind });
    clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToastMsg(null), 3500);
  }, []);

  useEffect(() => {
    adminApi
      .authStatus()
      .then((res) => setAuthStatus(res))
      .catch(() => setAuthStatus({ initialized: false, envSecretConfigured: false, bootstrapConfigured: false, usingMockDb: false }));
    return () => clearTimeout(toastTimer.current);
  }, []);

  if (!authStatus) {
    return (
      <div className="adm-auth-shell">
        <div className="muted">Checking console status...</div>
      </div>
    );
  }

  if (!admin) {
    return <AuthGate status={authStatus} onAuthenticated={(adm) => setAdmin(adm)} />;
  }

  const allowedSet = new Set(admin.role === "owner" ? ["overview", "analytics", "users", "mining", "referrals", "withdrawals", "payments", "shop", "rewards", "announcements", "admins", "settings"] : admin.permissions || []);
  const currentMeta = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === active);

  function signOut() {
    clearAdminToken();
    setAdmin(null);
    adminApi.authStatus().then(setAuthStatus).catch(() => {});
  }

  function renderSection() {
    switch (active) {
      case "overview": return <OverviewView toast={toast} />;
      case "analytics": return <AnalyticsSection toast={toast} />;
      case "users": return <UsersSection toast={toast} />;
      case "mining": return <MiningSection toast={toast} />;
      case "referrals": return <ReferralsSection toast={toast} />;
      case "withdrawals": return <WithdrawalsSection toast={toast} />;
      case "payments": return <PaymentsSection toast={toast} />;
      case "shop": return <ShopSection toast={toast} />;
      case "rewards": return <RewardsSection toast={toast} />;
      case "announcements": return <AnnouncementsSection toast={toast} />;
      case "admins": return <AdminsSection currentAdmin={admin} toast={toast} />;
      case "settings": return <SettingsSection currentAdmin={admin} toast={toast} />;
      default: return <OverviewView toast={toast} />;
    }
  }

  return (
    <div className="adm-shell">
      <aside className={`adm-sidebar ${menuOpen ? "open" : ""}`}>
        <div className="adm-sidebar-brand">
          <img src={EMBLEM} alt="NEXMINE" referrerPolicy="no-referrer" />
          <div>
            <span className="adm-brand-text">NEXMINE</span>
            <span className="adm-brand-tag">Owner Console</span>
          </div>
        </div>
        <nav className="adm-nav" aria-label="Admin sections">
          {NAV_GROUPS.map((group) => {
            const visible = group.items.filter((i) => allowedSet.has(i.perm));
            if (visible.length === 0) return null;
            return (
              <div key={group.label}>
                <div className="adm-nav-group">{group.label}</div>
                {visible.map((item) => {
                  const Icon = item.icon;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      className={`adm-nav-btn ${active === item.id ? "active" : ""}`}
                      onClick={() => {
                        setActive(item.id);
                        setMenuOpen(false);
                      }}
                    >
                      <Icon />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })}
        </nav>
        <div className="adm-sidebar-footer">
          <div className="adm-operator">
            <span className="adm-operator-name">{admin.displayName}</span>
            <span className="adm-operator-role">{admin.role} · {admin.email}</span>
          </div>
          <button type="button" className="adm-btn adm-btn-sm" onClick={signOut}>
            <IconLogout /> Sign Out
          </button>
        </div>
      </aside>

      <div className="adm-main-wrap">
        <header className="adm-topbar">
          <div className="adm-topbar-left">
            <button
              type="button"
              className="adm-menu-btn"
              onClick={() => setMenuOpen((o) => !o)}
              aria-label="Toggle navigation"
            >
              <IconMenu />
            </button>
            <h1 className="adm-page-title">{currentMeta?.label || "Overview"}</h1>
          </div>
          <div className="adm-topbar-right">
            <a className="adm-btn adm-btn-sm" href="/" style={{ textDecoration: "none" }}>
              Customer App
            </a>
          </div>
        </header>

        <main className="adm-content">
          {renderSection()}
        </main>
      </div>

      {toastMsg && (
        <div className={`adm-toast ${toastMsg.kind}`} role="status">
          {toastMsg.message}
        </div>
      )}
    </div>
  );
}
