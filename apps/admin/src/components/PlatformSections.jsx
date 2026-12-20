import React, { useEffect, useState, useCallback } from "react";
import { adminApi } from "../lib/api.js";
import { IconRefresh } from "./Icons.jsx";

function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
}
function fmtNum(v, d = 0) {
  return Number(v ?? 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}

export function AnnouncementsSection({ toast }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState({
    title: "",
    body: "",
    audience: "all",
    channel: "both",
    pinned: false,
    sendNow: true,
  });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.announcements();
      setData(res);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function submit(e) {
    e.preventDefault();
    setBusy(true);
    try {
      const res = await adminApi.createAnnouncement(form);
      const queued = Boolean(res.delivery?.queued);
      toast(
        !form.sendNow
          ? "Announcement saved as draft."
          : queued
          ? "Announcement published. Telegram broadcast queued in background."
          : "Announcement published in-app.",
        "ok"
      );
      setForm({ title: "", body: "", audience: "all", channel: "both", pinned: false, sendNow: true });
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-form-stack">
      {data && !data.botActive && (
        <div className="adm-notice warn">
          Telegram bot is not connected (BOT_TOKEN unset). In-app announcements will display immediately inside the Mini App; Telegram broadcasts will record 0 deliveries until the bot is configured.
        </div>
      )}

      <form className="adm-card adm-form-stack" onSubmit={submit}>
        <div className="adm-card-title">Compose Announcement & Broadcast</div>
        <div className="adm-field">
          <label className="adm-label">Title</label>
          <input className="adm-input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Scheduled maintenance window" required />
        </div>
        <div className="adm-field">
          <label className="adm-label">Message body</label>
          <textarea className="adm-textarea" value={form.body} onChange={(e) => setForm({ ...form, body: e.target.value })} placeholder="Write a concise message for NEXMINE users..." required />
        </div>
        <div className="adm-grid-3">
          <div className="adm-field">
            <label className="adm-label">Audience</label>
            <select className="adm-select" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}>
              <option value="all">All active users</option>
              <option value="active_miners">Active miners (7d)</option>
              <option value="high_power">High power (10k+)</option>
              <option value="new_users">New users (7d)</option>
            </select>
          </div>
          <div className="adm-field">
            <label className="adm-label">Channel</label>
            <select className="adm-select" value={form.channel} onChange={(e) => setForm({ ...form, channel: e.target.value })}>
              <option value="both">In-app + Telegram</option>
              <option value="in_app">In-app only</option>
              <option value="telegram">Telegram only</option>
            </select>
          </div>
          <div className="adm-field" style={{ justifyContent: "flex-end" }}>
            <div className="adm-row" style={{ gap: 16 }}>
              <label className="adm-toggle">
                <input type="checkbox" checked={form.pinned} onChange={(e) => setForm({ ...form, pinned: e.target.checked })} />
                Pin
              </label>
              <label className="adm-toggle">
                <input type="checkbox" checked={form.sendNow} onChange={(e) => setForm({ ...form, sendNow: e.target.checked })} />
                Send now
              </label>
            </div>
          </div>
        </div>
        <div>
          <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
            {form.sendNow ? "Publish Announcement" : "Save Draft"}
          </button>
        </div>
      </form>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Title</th><th>Audience</th><th>Channel</th><th>Status</th><th className="num">Sent / Failed</th><th>Created</th></tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={6} className="adm-empty">Loading announcements...</td></tr>
            ) : data.announcements.length === 0 ? (
              <tr><td colSpan={6} className="adm-empty">No announcements published yet.</td></tr>
            ) : (
              data.announcements.map((a) => (
                <tr key={a.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{a.title}</div>
                    <div className="subtle" style={{ fontSize: 12 }}>{a.body.slice(0, 90)}</div>
                  </td>
                  <td className="mono" style={{ fontSize: 12 }}>{a.audience}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{a.channel}</td>
                  <td><span className={a.status === "sent" ? "adm-state adm-state-ok" : "adm-state"}>{a.status}</span></td>
                  <td className="num">{a.sent_count ?? 0} / {a.failed_count ?? 0}</td>
                  <td className="muted">{fmtDate(a.created_at)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AnalyticsSection({ toast }) {
  const [data, setData] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.analytics();
      setData(res);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  const series = data?.dailySeries ?? [];
  const maxVal = Math.max(1, ...series.map((d) => Math.max(d.signups, d.claims)));

  return (
    <div className="adm-form-stack">
      <div className="adm-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="adm-btn" onClick={load}><IconRefresh /> Refresh</button>
      </div>

      <div className="adm-card">
        <div className="adm-card-head">
          <div>
            <div className="adm-card-title">7-Day Registrations & Mining Claims</div>
            <div className="adm-card-sub">Live database counts by UTC date.</div>
          </div>
          <div className="adm-row" style={{ fontSize: 12 }}>
            <span style={{ color: "#D4A853" }}>■ Signups</span>
            <span style={{ color: "#2FA86E" }}>■ Claims</span>
          </div>
        </div>
        <div style={{ width: "100%", height: 220 }}>
          <svg viewBox="0 0 700 200" style={{ width: "100%", height: "100%" }}>
            {[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const y = 165 - t * 140;
              return <line key={t} x1="20" x2="680" y1={y} y2={y} stroke="#232B3A" strokeWidth="1" />;
            })}
            {series.map((d, i) => {
              const xBase = 50 + i * 92;
              const h1 = (d.signups / maxVal) * 135;
              const h2 = (d.claims / maxVal) * 135;
              return (
                <g key={d.date}>
                  <rect x={xBase} y={165 - h1} width="24" height={Math.max(h1, 2)} fill="#D4A853" rx="2" />
                  <rect x={xBase + 28} y={165 - h2} width="24" height={Math.max(h2, 2)} fill="#2FA86E" rx="2" />
                  <text x={xBase + 26} y={185} textAnchor="middle" fill="#9CA3B0" fontSize="11" fontFamily="JetBrains Mono, monospace">
                    {d.date.slice(5)}
                  </text>
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Ledger Transaction Type</th><th className="num">Entries</th><th className="num">Net NOVA</th><th className="num">Net TON</th></tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={4} className="adm-empty">Loading ledger breakdown...</td></tr>
            ) : data.ledgerByType.length === 0 ? (
              <tr><td colSpan={4} className="adm-empty">No ledger activity recorded yet.</td></tr>
            ) : (
              data.ledgerByType.map((row) => (
                <tr key={row.type}>
                  <td className="mono">{row.type}</td>
                  <td className="num">{row.count}</td>
                  <td className="num">{fmtNum(row.nova, 0)}</td>
                  <td className="num">{fmtNum(row.ton, 4)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function AdminsSection({ currentAdmin, toast }) {
  const [admins, setAdmins] = useState([]);
  const [perms, setPerms] = useState([]);
  const [logs, setLogs] = useState([]);
  const [form, setForm] = useState({ email: "", displayName: "", password: "", role: "admin", permissions: ["overview", "users", "withdrawals"] });
  const [busy, setBusy] = useState(false);

  const isOwner = currentAdmin?.role === "owner";

  const load = useCallback(async () => {
    try {
      const [aRes, lRes] = await Promise.all([adminApi.admins(), adminApi.auditLogs()]);
      setAdmins(aRes.admins ?? []);
      setPerms(aRes.availablePermissions ?? []);
      setLogs(lRes.logs ?? []);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  function togglePerm(p) {
    setForm((prev) => ({
      ...prev,
      permissions: prev.permissions.includes(p)
        ? prev.permissions.filter((x) => x !== p)
        : [...prev.permissions, p],
    }));
  }

  async function createAdmin(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.createAdmin(form);
      toast("Administrator account created.", "ok");
      setForm({ email: "", displayName: "", password: "", role: "admin", permissions: ["overview", "users", "withdrawals"] });
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  async function toggleActive(a) {
    try {
      await adminApi.updateAdmin(a.id, { active: !a.active });
      toast(a.active ? "Admin disabled." : "Admin reactivated.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    }
  }

  return (
    <div className="adm-form-stack">
      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Administrator</th><th>Role</th><th>Permissions</th><th>Status</th><th>Last Login</th><th></th></tr>
          </thead>
          <tbody>
            {admins.map((a) => (
              <tr key={a.id}>
                <td>
                  <div style={{ fontWeight: 600 }}>{a.display_name}</div>
                  <div className="subtle" style={{ fontSize: 12 }}>{a.email}</div>
                </td>
                <td><span className={a.role === "owner" ? "adm-state adm-state-gold" : "adm-state"}>{a.role}</span></td>
                <td className="mono muted" style={{ fontSize: 11 }}>{(a.permissions || []).join(", ")}</td>
                <td><span className={a.active ? "adm-state adm-state-ok" : "adm-state adm-state-err"}>{a.active ? "active" : "disabled"}</span></td>
                <td className="muted">{fmtDate(a.last_login_at)}</td>
                <td style={{ textAlign: "right" }}>
                  {isOwner && a.role !== "owner" && (
                    <button type="button" className="adm-btn adm-btn-sm" onClick={() => toggleActive(a)}>
                      {a.active ? "Disable" : "Enable"}
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {isOwner && (
        <form className="adm-card adm-form-stack" onSubmit={createAdmin}>
          <div className="adm-card-title">Add Administrator</div>
          <div className="adm-grid-2">
            <div className="adm-field">
              <label className="adm-label">Display name</label>
              <input className="adm-input" value={form.displayName} onChange={(e) => setForm({ ...form, displayName: e.target.value })} required />
            </div>
            <div className="adm-field">
              <label className="adm-label">Email</label>
              <input className="adm-input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} required />
            </div>
            <div className="adm-field">
              <label className="adm-label">Temporary password (min 8 chars)</label>
              <input className="adm-input" type="password" minLength={8} value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} required />
            </div>
            <div className="adm-field">
              <label className="adm-label">Role</label>
              <select className="adm-select" value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
                <option value="admin">Admin</option>
                <option value="moderator">Moderator</option>
              </select>
            </div>
          </div>
          <div className="adm-field">
            <label className="adm-label">Permissions</label>
            <div className="adm-perm-grid">
              {perms.map((p) => (
                <label key={p} className="adm-toggle">
                  <input type="checkbox" checked={form.permissions.includes(p)} onChange={() => togglePerm(p)} />
                  <span className="mono">{p}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Create Admin Account</button>
          </div>
        </form>
      )}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>Timestamp</th><th>Actor</th><th>Action</th><th>Target</th><th>Note</th></tr>
          </thead>
          <tbody>
            {logs.length === 0 ? (
              <tr><td colSpan={5} className="adm-empty">No audit events recorded yet.</td></tr>
            ) : (
              logs.map((l) => (
                <tr key={l.id}>
                  <td className="muted">{fmtDate(l.created_at)}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{l.admin_email || "—"}</td>
                  <td className="mono" style={{ fontSize: 12 }}>{l.action}</td>
                  <td className="mono subtle" style={{ fontSize: 11 }}>{l.target_type ? `${l.target_type}:${String(l.target_id || "").slice(0, 8)}` : "—"}</td>
                  <td className="muted">{l.note || "—"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function SettingsSection({ currentAdmin, toast }) {
  const [settings, setSettings] = useState(null);
  const [env, setEnv] = useState(null);
  const [busy, setBusy] = useState(false);
  const [syncingWebhook, setSyncingWebhook] = useState(false);
  const isOwner = currentAdmin?.role === "owner";

  const load = useCallback(async () => {
    try {
      const res = await adminApi.settings();
      setSettings(res.settings ?? {});
      setEnv(res.env ?? {});
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.saveSettings({
        platform_name: settings.platform_name,
        tagline: settings.tagline,
        bot_username: settings.bot_username,
        maintenance_mode: Boolean(settings.maintenance_mode),
        maintenance_message: settings.maintenance_message || "",
        welcome_ton: Number(settings.welcome_ton),
        swap_hash_to_ton_rate: Number(settings.swap_hash_to_ton_rate),
        min_withdraw_ton: Number(settings.min_withdraw_ton),
        withdrawals_enabled: Boolean(settings.withdrawals_enabled),
        ads_enabled: Boolean(settings.ads_enabled),
        ad_provider: settings.ad_provider || "",
        ad_reward_nova: Number(settings.ad_reward_nova ?? 0),
        ad_daily_cap: Number(settings.ad_daily_cap ?? 5),
      });
      toast("Platform settings saved.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  if (!settings) return <div className="adm-empty">Loading platform settings...</div>;

  return (
    <form className="adm-form-stack" onSubmit={save}>
      <div className="adm-card adm-form-stack">
        <div className="adm-card-title">Branding & Availability</div>
        <div className="adm-grid-3">
          <div className="adm-field">
            <label className="adm-label">Platform name</label>
            <input className="adm-input" value={settings.platform_name || ""} onChange={(e) => setSettings({ ...settings, platform_name: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Tagline</label>
            <input className="adm-input" value={settings.tagline || ""} onChange={(e) => setSettings({ ...settings, tagline: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Bot username (no @)</label>
            <input className="adm-input mono" value={settings.bot_username || ""} onChange={(e) => setSettings({ ...settings, bot_username: e.target.value })} />
          </div>
        </div>
        <label className="adm-toggle">
          <input type="checkbox" checked={Boolean(settings.maintenance_mode)} onChange={(e) => setSettings({ ...settings, maintenance_mode: e.target.checked })} />
          Enable maintenance mode (pauses user actions)
        </label>
        <div className="adm-field">
          <label className="adm-label">Maintenance notice</label>
          <input className="adm-input" value={settings.maintenance_message || ""} onChange={(e) => setSettings({ ...settings, maintenance_message: e.target.value })} placeholder="NEXMINE is upgrading. Please check back shortly." />
        </div>
      </div>

      <div className="adm-card adm-form-stack">
        <div className="adm-card-title">Economy & Withdrawals</div>
        <div className="adm-grid-3">
          <div className="adm-field">
            <label className="adm-label">Welcome bonus (TON)</label>
            <input className="adm-input mono" type="number" step="0.01" min="0" value={settings.welcome_ton ?? 0} onChange={(e) => setSettings({ ...settings, welcome_ton: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Hash-to-TON rate (TON per 1 Hash)</label>
            <input className="adm-input mono" type="number" step="0.0001" min="0.0001" value={settings.swap_hash_to_ton_rate ?? 11.5054} onChange={(e) => setSettings({ ...settings, swap_hash_to_ton_rate: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Minimum withdrawal (TON)</label>
            <input className="adm-input mono" type="number" step="0.1" min="0.1" value={settings.min_withdraw_ton ?? 2} onChange={(e) => setSettings({ ...settings, min_withdraw_ton: e.target.value })} />
          </div>
        </div>
        <label className="adm-toggle">
          <input type="checkbox" checked={settings.withdrawals_enabled !== false} onChange={(e) => setSettings({ ...settings, withdrawals_enabled: e.target.checked })} />
          Allow new withdrawal requests
        </label>
      </div>

      <div className="adm-card adm-form-stack">
        <div className="adm-card-title">Rewarded Ads Integration</div>
        <div className="adm-card-sub">Rewards are granted strictly through verified server-to-server postbacks (AD_POSTBACK_SECRET).</div>
        <div className="adm-grid-3">
          <div className="adm-field">
            <label className="adm-label">Provider name</label>
            <input className="adm-input" value={settings.ad_provider || ""} onChange={(e) => setSettings({ ...settings, ad_provider: e.target.value })} placeholder="unconfigured" />
          </div>
          <div className="adm-field">
            <label className="adm-label">Reward (NOVA)</label>
            <input className="adm-input mono" type="number" min="0" value={settings.ad_reward_nova ?? 0} onChange={(e) => setSettings({ ...settings, ad_reward_nova: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Daily cap per user</label>
            <input className="adm-input mono" type="number" min="0" value={settings.ad_daily_cap ?? 5} onChange={(e) => setSettings({ ...settings, ad_daily_cap: e.target.value })} />
          </div>
        </div>
        <label className="adm-toggle">
          <input type="checkbox" checked={Boolean(settings.ads_enabled)} onChange={(e) => setSettings({ ...settings, ads_enabled: e.target.checked })} />
          Enable rewarded ads module
        </label>
      </div>

      <div className="adm-card">
        <div className="adm-card-head" style={{ marginBottom: 12 }}>
          <div className="adm-card-title">Server Environment Status (Read-Only)</div>
          {isOwner && (
            <button
              type="button"
              className="adm-btn adm-btn-sm"
              disabled={syncingWebhook}
              onClick={async () => {
                setSyncingWebhook(true);
                try {
                  const res = await adminApi.syncWebhook();
                  toast(`Webhook synced: ${res.url}`, "ok");
                } catch (err) {
                  toast(err.message, "err");
                } finally {
                  setSyncingWebhook(false);
                }
              }}
            >
              {syncingWebhook ? "Syncing..." : "Sync Telegram Webhook"}
            </button>
          )}
        </div>
        <dl className="adm-kv">
          <dt>Supabase Connected</dt><dd><span className={env?.supabaseConnected ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.supabaseConnected ? "connected" : "in-memory stub"}</span></dd>
          <dt>Telegram Bot</dt><dd><span className={env?.botConfigured ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.botConfigured ? "configured" : "missing BOT_TOKEN"}</span></dd>
          <dt>TELEGRAM_WEBHOOK_SECRET</dt><dd><span className={env?.webhookSecretConfigured ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.webhookSecretConfigured ? "configured" : "not set"}</span></dd>
          <dt>ADMIN_BOOTSTRAP_SECRET</dt><dd><span className={env?.bootstrapSecretConfigured ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.bootstrapSecretConfigured ? "configured" : "not set"}</span></dd>
          <dt>AD_POSTBACK_SECRET</dt><dd><span className={env?.adPostbackConfigured ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.adPostbackConfigured ? "configured" : "not set"}</span></dd>
          <dt>TONCENTER_API_KEY</dt><dd><span className={env?.toncenterApiKeyConfigured ? "adm-state adm-state-ok" : "adm-state adm-state-warn"}>{env?.toncenterApiKeyConfigured ? "configured" : "not set (public tier)"}</span></dd>
          <dt>TON Wallet</dt><dd className="mono">{env?.tonWalletAddress || "Not configured (TON_WALLET_ADDRESS)"}</dd>
        </dl>
      </div>

      <div>
        <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Save All Settings</button>
      </div>
    </form>
  );
}
