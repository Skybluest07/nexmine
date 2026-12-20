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
function statusCls(s) {
  if (["confirmed", "sent", "verified", "active"].includes(s)) return "adm-state adm-state-ok";
  if (["pending", "pending_verification", "manual_approved"].includes(s)) return "adm-state adm-state-warn";
  if (["rejected", "failed", "flagged"].includes(s)) return "adm-state adm-state-err";
  return "adm-state";
}

export function MiningSection({ toast }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.mining();
      setData(res);
      setForm(res.config);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function saveConfig(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.saveSettings({
        mining_enabled: Boolean(form.mining_enabled),
        mining_session_hours: Number(form.mining_session_hours),
        mining_nova_per_claim: Number(form.mining_nova_per_claim),
        mining_base_rate_multiplier: Number(form.mining_base_rate_multiplier),
      });
      toast("Mining configuration saved.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-form-stack">
      <div className="adm-grid-3">
        <div className="adm-kpi">
          <div className="adm-kpi-label">Active Sessions</div>
          <div className="adm-kpi-value">{data?.activeCount ?? "—"}</div>
          <div className="adm-kpi-meta">Unclaimed running cycles</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Session Duration</div>
          <div className="adm-kpi-value">{form?.mining_session_hours ?? "—"}h</div>
          <div className="adm-kpi-meta">Current claim cycle</div>
        </div>
        <div className="adm-kpi">
          <div className="adm-kpi-label">Base Claim Reward</div>
          <div className="adm-kpi-value">{form ? fmtNum(form.mining_nova_per_claim, 0) : "—"}</div>
          <div className="adm-kpi-meta">NOVA per completed session</div>
        </div>
      </div>

      {form && (
        <form className="adm-card adm-form-stack" onSubmit={saveConfig}>
          <div className="adm-card-head" style={{ marginBottom: 4 }}>
            <div>
              <div className="adm-card-title">Mining Economy Rules</div>
              <div className="adm-card-sub">Changes take effect immediately for new mining sessions.</div>
            </div>
            <label className="adm-toggle">
              <input
                type="checkbox"
                checked={Boolean(form.mining_enabled)}
                onChange={(e) => setForm({ ...form, mining_enabled: e.target.checked })}
              />
              Mining enabled
            </label>
          </div>
          <div className="adm-grid-3">
            <div className="adm-field">
              <label className="adm-label">Session length (hours)</label>
              <input
                className="adm-input mono"
                type="number"
                min="1"
                max="168"
                step="1"
                value={form.mining_session_hours}
                onChange={(e) => setForm({ ...form, mining_session_hours: e.target.value })}
              />
            </div>
            <div className="adm-field">
              <label className="adm-label">NOVA per claim</label>
              <input
                className="adm-input mono"
                type="number"
                min="1"
                step="1"
                value={form.mining_nova_per_claim}
                onChange={(e) => setForm({ ...form, mining_nova_per_claim: e.target.value })}
              />
            </div>
            <div className="adm-field">
              <label className="adm-label">Rate multiplier</label>
              <input
                className="adm-input mono"
                type="number"
                min="0.1"
                max="20"
                step="0.1"
                value={form.mining_base_rate_multiplier}
                onChange={(e) => setForm({ ...form, mining_base_rate_multiplier: e.target.value })}
              />
            </div>
          </div>
          <div className="adm-row">
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>
              Save Mining Settings
            </button>
            <button type="button" className="adm-btn" onClick={load}><IconRefresh /> Refresh</button>
          </div>
        </form>
      )}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Started</th>
              <th>Ends</th>
              <th>State</th>
              <th className="num">Hashes Earned</th>
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={5} className="adm-empty">Loading sessions...</td></tr>
            ) : data.sessions.length === 0 ? (
              <tr><td colSpan={5} className="adm-empty">No mining sessions recorded yet.</td></tr>
            ) : (
              data.sessions.map((s) => (
                <tr key={s.id}>
                  <td>
                    <div style={{ fontWeight: 500 }}>{s.user?.first_name || "Unknown"}</div>
                    <div className="subtle" style={{ fontSize: 12 }}>@{s.user?.username || s.user_id.slice(0, 8)}</div>
                  </td>
                  <td className="muted">{fmtDate(s.started_at)}</td>
                  <td className="muted">{fmtDate(s.claim_ready_at)}</td>
                  <td>
                    <span className={s.claimed_at ? "adm-state adm-state-ok" : "adm-state adm-state-gold"}>
                      {s.claimed_at ? "claimed" : "active"}
                    </span>
                  </td>
                  <td className="num">{fmtNum(s.hashes_earned, 2)}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ReferralsSection({ toast }) {
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.referrals();
      setData(res);
      setForm(res.config);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function saveConfig(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.saveSettings({
        referral_ton: Number(form.referral_ton),
        referral_nova: Number(form.referral_nova),
        referral_active_days_required: Number(form.referral_active_days_required),
        withdraw_required_refs: Number(form.withdraw_required_refs),
      });
      toast("Referral rules saved.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  async function toggleFlag(refRow) {
    try {
      await adminApi.flagReferral(refRow.id, !refRow.flagged_abuse);
      toast(refRow.flagged_abuse ? "Abuse flag removed." : "Referral flagged for review.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    }
  }

  async function recalculate() {
    setBusy(true);
    try {
      const res = await adminApi.recalculateReferrals();
      toast(`Recalculated referrals (${res.promoted ?? 0} promoted).`, "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-form-stack">
      {form && (
        <form className="adm-card adm-form-stack" onSubmit={saveConfig}>
          <div className="adm-card-title">Referral Rewards & Eligibility</div>
          <div className="adm-grid-4">
            <div className="adm-field">
              <label className="adm-label">TON per signup</label>
              <input className="adm-input mono" type="number" step="0.001" min="0" value={form.referral_ton} onChange={(e) => setForm({ ...form, referral_ton: e.target.value })} />
            </div>
            <div className="adm-field">
              <label className="adm-label">NOVA per signup</label>
              <input className="adm-input mono" type="number" step="1" min="0" value={form.referral_nova} onChange={(e) => setForm({ ...form, referral_nova: e.target.value })} />
            </div>
            <div className="adm-field">
              <label className="adm-label">Active days to qualify</label>
              <input className="adm-input mono" type="number" step="1" min="1" value={form.referral_active_days_required} onChange={(e) => setForm({ ...form, referral_active_days_required: e.target.value })} />
            </div>
            <div className="adm-field">
              <label className="adm-label">Refs required to withdraw</label>
              <input className="adm-input mono" type="number" step="1" min="0" value={form.withdraw_required_refs} onChange={(e) => setForm({ ...form, withdraw_required_refs: e.target.value })} />
            </div>
          </div>
          <div className="adm-row">
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Save Referral Rules</button>
            <button type="button" className="adm-btn" disabled={busy} onClick={recalculate}>Recalculate Now</button>
            <button type="button" className="adm-btn" onClick={load}><IconRefresh /> Refresh</button>
          </div>
        </form>
      )}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Referrer</th>
              <th>Invited User</th>
              <th>Status</th>
              <th className="num">Active Days</th>
              <th>Created</th>
              <th>Flag</th>
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={6} className="adm-empty">Loading referrals...</td></tr>
            ) : data.referrals.length === 0 ? (
              <tr><td colSpan={6} className="adm-empty">No referrals recorded yet.</td></tr>
            ) : (
              data.referrals.map((r) => (
                <tr key={r.id}>
                  <td>@{r.referrer?.username || r.referrer?.first_name || r.referrer_id.slice(0, 8)}</td>
                  <td>@{r.referred?.username || r.referred?.first_name || r.referred_id.slice(0, 8)}</td>
                  <td><span className={statusCls(r.flagged_abuse ? "flagged" : r.status)}>{r.flagged_abuse ? "flagged" : r.status}</span></td>
                  <td className="num">{r.active_days_this_month ?? 0}</td>
                  <td className="muted">{fmtDate(r.created_at)}</td>
                  <td>
                    <button
                      type="button"
                      className={`adm-btn adm-btn-sm ${r.flagged_abuse ? "" : "adm-btn-danger"}`}
                      onClick={() => toggleFlag(r)}
                    >
                      {r.flagged_abuse ? "Unflag" : "Flag Abuse"}
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function WithdrawalsSection({ toast }) {
  const [rows, setRows] = useState([]);
  const [userMap, setUserMap] = useState({});
  const [statusFilter, setStatusFilter] = useState("");
  const [txHashes, setTxHashes] = useState({});
  const [notes, setNotes] = useState({});
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.withdrawals(statusFilter);
      setRows(res.withdrawals ?? []);
      setUserMap(res.userMap ?? {});
    } catch (err) {
      toast(err.message, "err");
    }
  }, [statusFilter, toast]);

  useEffect(() => { load(); }, [load]);

  async function act(id, action) {
    setBusyId(id);
    try {
      await adminApi.processWithdrawal(id, {
        action,
        txHash: txHashes[id] || undefined,
        notes: notes[id] || undefined,
      });
      toast(action === "approve" ? "Withdrawal marked as sent." : "Withdrawal rejected and TON refunded.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="adm-form-stack">
      <div className="adm-notice">
        Withdrawals are manually reviewed and settled outside this server. Marking a request Approved records the on-chain tx hash you supply; Rejecting automatically refunds the TON balance with an immutable ledger entry.
      </div>
      <div className="adm-card adm-row" style={{ justifyContent: "space-between" }}>
        <select className="adm-select" style={{ maxWidth: 180 }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}>
          <option value="">All statuses</option>
          <option value="pending">Pending</option>
          <option value="sent">Sent</option>
          <option value="rejected">Rejected</option>
        </select>
        <button type="button" className="adm-btn" onClick={load}><IconRefresh /> Refresh</button>
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>User</th>
              <th className="num">Amount (TON)</th>
              <th>Destination</th>
              <th>Status</th>
              <th>Requested</th>
              <th>Settlement</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 ? (
              <tr><td colSpan={6} className="adm-empty">No withdrawal requests in this view.</td></tr>
            ) : (
              rows.map((w) => {
                const u = userMap[w.user_id];
                return (
                  <tr key={w.id}>
                    <td>
                      <div style={{ fontWeight: 600 }}>{u?.first_name || "User"}</div>
                      <div className="subtle" style={{ fontSize: 12 }}>@{u?.username || w.user_id.slice(0, 8)}</div>
                    </td>
                    <td className="num">{fmtNum(w.amount_ton, 4)}</td>
                    <td className="mono" style={{ fontSize: 11 }}>{w.wallet_address}</td>
                    <td><span className={statusCls(w.status)}>{w.status}</span></td>
                    <td className="muted">{fmtDate(w.requested_at)}</td>
                    <td style={{ minWidth: 240 }}>
                      {w.status === "pending" ? (
                        <div className="adm-form-stack" style={{ gap: 6 }}>
                          <input
                            className="adm-input mono"
                            style={{ padding: "5px 8px", fontSize: 11 }}
                            placeholder="On-chain tx hash (optional)"
                            value={txHashes[w.id] || ""}
                            onChange={(e) => setTxHashes({ ...txHashes, [w.id]: e.target.value })}
                          />
                          <input
                            className="adm-input"
                            style={{ padding: "5px 8px", fontSize: 11 }}
                            placeholder="Admin note (optional)"
                            value={notes[w.id] || ""}
                            onChange={(e) => setNotes({ ...notes, [w.id]: e.target.value })}
                          />
                          <div className="adm-row" style={{ gap: 6 }}>
                            <button
                              type="button"
                              className="adm-btn adm-btn-sm adm-btn-success"
                              disabled={busyId === w.id}
                              onClick={() => act(w.id, "approve")}
                            >
                              Approve Sent
                            </button>
                            <button
                              type="button"
                              className="adm-btn adm-btn-sm adm-btn-danger"
                              disabled={busyId === w.id}
                              onClick={() => act(w.id, "reject")}
                            >
                              Reject & Refund
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div style={{ fontSize: 11 }}>
                          {w.tx_hash && <div className="mono muted">tx: {w.tx_hash.slice(0, 18)}...</div>}
                          {w.notes && <div className="subtle">{w.notes}</div>}
                          {!w.tx_hash && !w.notes && <span className="subtle">—</span>}
                        </div>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function PaymentsSection({ toast }) {
  const [data, setData] = useState(null);
  const [busyId, setBusyId] = useState(null);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.purchases();
      setData(res);
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function reverify(id) {
    setBusyId(id);
    try {
      const res = await adminApi.verifyPurchase(id);
      toast(`Verification status: ${res.verification.status}`, "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyId(null);
    }
  }

  async function process(id, action) {
    setBusyId(id);
    try {
      await adminApi.processPurchase(id, { action });
      toast(action === "confirm" ? "Purchase confirmed and NOVA granted." : "Purchase rejected.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="adm-form-stack">
      <div className={`adm-notice ${data?.tonVerificationConfigured ? "" : "warn"}`}>
        {data?.tonVerificationConfigured
          ? `Platform TON wallet configured: ${data.tonWalletAddress}`
          : "TON_WALLET_ADDRESS is not configured on the API server. Incoming payments cannot be automatically verified until you set TON_WALLET_ADDRESS (and optionally TONCENTER_API_KEY) on Render."}
      </div>

      <div className="adm-row" style={{ justifyContent: "flex-end" }}>
        <button type="button" className="adm-btn" onClick={load}><IconRefresh /> Refresh</button>
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>Buyer</th>
              <th>Tier</th>
              <th className="num">TON</th>
              <th className="num">NOVA</th>
              <th>Order Status</th>
              <th>Chain Verification</th>
              <th>Tx Hash</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {!data ? (
              <tr><td colSpan={8} className="adm-empty">Loading payments...</td></tr>
            ) : data.purchases.length === 0 ? (
              <tr><td colSpan={8} className="adm-empty">No shop purchases recorded yet.</td></tr>
            ) : (
              data.purchases.map((p) => {
                const u = data.userMap?.[p.user_id];
                return (
                  <tr key={p.id}>
                    <td>@{u?.username || p.user_id.slice(0, 8)}</td>
                    <td className="mono">{p.tier_id}</td>
                    <td className="num">{fmtNum(p.ton_paid, 3)}</td>
                    <td className="num">{fmtNum(p.nova_granted, 0)}</td>
                    <td><span className={statusCls(p.status)}>{p.status}</span></td>
                    <td>
                      <span className={statusCls(p.verification_status || "unconfigured")}>
                        {p.verification_status || "unconfigured"}
                      </span>
                      {p.verification_note && (
                        <div className="subtle" style={{ fontSize: 11, marginTop: 4, maxWidth: 220 }}>{p.verification_note}</div>
                      )}
                    </td>
                    <td className="mono muted" style={{ fontSize: 11 }}>
                      <div>{p.chain_tx_hash ? `chain: ${p.chain_tx_hash.slice(0, 14)}...` : p.tx_hash ? `${p.tx_hash.slice(0, 14)}...` : "—"}</div>
                      {p.sender_address && <div className="subtle" style={{ marginTop: 2 }}>from: {p.sender_address.slice(0, 12)}...</div>}
                    </td>
                    <td>
                      <div className="adm-row" style={{ gap: 6, flexWrap: "nowrap" }}>
                        {p.tx_hash && (
                          <button type="button" className="adm-btn adm-btn-sm" disabled={busyId === p.id} onClick={() => reverify(p.id)}>
                            Re-verify
                          </button>
                        )}
                        {p.status === "pending" && (
                          <>
                            <button type="button" className="adm-btn adm-btn-sm adm-btn-success" disabled={busyId === p.id} onClick={() => process(p.id, "confirm")}>
                              Confirm
                            </button>
                            <button type="button" className="adm-btn adm-btn-sm adm-btn-danger" disabled={busyId === p.id} onClick={() => process(p.id, "reject")}>
                              Reject
                            </button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function ShopSection({ toast }) {
  const [tiers, setTiers] = useState([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await adminApi.shopTiers();
      setTiers((res.tiers ?? []).map((t) => ({
        id: t.id,
        label: t.label,
        nova_power: t.nova_power,
        price_ton: t.price_ton,
        daily_ton: t.daily_ton ?? 0,
        month_ton: t.month_ton ?? 0,
        hot: Boolean(t.hot),
        active: t.active !== false,
      })));
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  function updateField(idx, field, value) {
    setTiers((prev) => prev.map((t, i) => (i === idx ? { ...t, [field]: value } : t)));
  }

  function addTier() {
    setTiers((prev) => [
      ...prev,
      { id: `tier_${Date.now()}`, label: "New Power Pack", nova_power: 10000, price_ton: 1, daily_ton: 0, month_ton: 0, hot: false, active: true },
    ]);
  }

  async function save() {
    setBusy(true);
    try {
      await adminApi.saveShopTiers(tiers);
      toast("Shop catalog saved.", "ok");
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-form-stack">
      <div className="adm-row" style={{ justifyContent: "space-between" }}>
        <div className="adm-card-sub">Edit upgrade packs and control availability. Disabled packs stay hidden from the Mini App.</div>
        <div className="adm-row">
          <button type="button" className="adm-btn" onClick={addTier}>Add Tier</button>
          <button type="button" className="adm-btn adm-btn-primary" onClick={save} disabled={busy}>Save Catalog</button>
        </div>
      </div>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>ID</th>
              <th>Label</th>
              <th className="num">NOVA Power</th>
              <th className="num">Price (TON)</th>
              <th>Featured</th>
              <th>Active</th>
            </tr>
          </thead>
          <tbody>
            {tiers.length === 0 ? (
              <tr><td colSpan={6} className="adm-empty">No shop tiers configured. Click Add Tier to create one.</td></tr>
            ) : (
              tiers.map((t, idx) => (
                <tr key={`${t.id}-${idx}`}>
                  <td><input className="adm-input mono" style={{ width: 130 }} value={t.id} onChange={(e) => updateField(idx, "id", e.target.value)} /></td>
                  <td><input className="adm-input" style={{ minWidth: 160 }} value={t.label} onChange={(e) => updateField(idx, "label", e.target.value)} /></td>
                  <td><input className="adm-input mono" style={{ width: 120 }} type="number" value={t.nova_power} onChange={(e) => updateField(idx, "nova_power", Number(e.target.value))} /></td>
                  <td><input className="adm-input mono" style={{ width: 100 }} type="number" step="0.01" value={t.price_ton} onChange={(e) => updateField(idx, "price_ton", Number(e.target.value))} /></td>
                  <td><input type="checkbox" checked={t.hot} onChange={(e) => updateField(idx, "hot", e.target.checked)} /></td>
                  <td><input type="checkbox" checked={t.active} onChange={(e) => updateField(idx, "active", e.target.checked)} /></td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function RewardsSection({ toast }) {
  const [tasks, setTasks] = useState([]);
  const [settings, setSettings] = useState(null);
  const [draft, setDraft] = useState({ id: "", label: "", description: "", reward: 500, action: "Open", url: "", category: "community", verify_chat_id: "", active: true });
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [tRes, sRes] = await Promise.all([adminApi.tasks(), adminApi.settings()]);
      setTasks(tRes.tasks ?? []);
      setSettings(sRes.settings ?? {});
    } catch (err) {
      toast(err.message, "err");
    }
  }, [toast]);

  useEffect(() => { load(); }, [load]);

  async function saveGameSettings(e) {
    e.preventDefault();
    setBusy(true);
    try {
      await adminApi.saveSettings({
        games_slots_enabled: Boolean(settings.games_slots_enabled),
        games_dice_enabled: Boolean(settings.games_dice_enabled),
        games_max_daily_slot_spins: Number(settings.games_max_daily_slot_spins ?? 20),
        swap_enabled: Boolean(settings.swap_enabled),
      });
      toast("Game settings updated.", "ok");
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  async function saveTask(e) {
    e.preventDefault();
    if (!draft.label.trim()) return;
    setBusy(true);
    try {
      await adminApi.saveTask({ ...draft, reward: Number(draft.reward), verify_chat_id: draft.verify_chat_id?.trim() || null });
      toast("Task saved.", "ok");
      setDraft({ id: "", label: "", description: "", reward: 500, action: "Open", url: "", category: "community", verify_chat_id: "", active: true });
      load();
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="adm-form-stack">
      {settings && (
        <form className="adm-card adm-form-stack" onSubmit={saveGameSettings}>
          <div className="adm-card-title">Daily Games & Swap Controls</div>
          <div className="adm-row" style={{ gap: 24 }}>
            <label className="adm-toggle">
              <input type="checkbox" checked={settings.games_slots_enabled !== false} onChange={(e) => setSettings({ ...settings, games_slots_enabled: e.target.checked })} />
              Slots enabled
            </label>
            <label className="adm-toggle">
              <input type="checkbox" checked={settings.games_dice_enabled !== false} onChange={(e) => setSettings({ ...settings, games_dice_enabled: e.target.checked })} />
              Daily dice enabled
            </label>
            <label className="adm-toggle">
              <input type="checkbox" checked={settings.swap_enabled !== false} onChange={(e) => setSettings({ ...settings, swap_enabled: e.target.checked })} />
              Hash-to-TON swap enabled
            </label>
            <div className="adm-row">
              <label className="adm-label">Max daily spins</label>
              <input
                className="adm-input mono"
                style={{ width: 90 }}
                type="number"
                min="1"
                max="100"
                value={settings.games_max_daily_slot_spins ?? 20}
                onChange={(e) => setSettings({ ...settings, games_max_daily_slot_spins: e.target.value })}
              />
            </div>
          </div>
          <div>
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Save Game Rules</button>
          </div>
        </form>
      )}

      <form className="adm-card adm-form-stack" onSubmit={saveTask}>
        <div className="adm-card-title">{draft.id ? `Edit Task: ${draft.id}` : "Create Reward Task"}</div>
        <div className="adm-grid-3">
          <div className="adm-field">
            <label className="adm-label">Label</label>
            <input className="adm-input" value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="Follow NEXMINE Channel" required />
          </div>
          <div className="adm-field">
            <label className="adm-label">Reward (NOVA)</label>
            <input className="adm-input mono" type="number" min="0" value={draft.reward} onChange={(e) => setDraft({ ...draft, reward: e.target.value })} />
          </div>
          <div className="adm-field">
            <label className="adm-label">Destination URL (optional)</label>
            <input className="adm-input" value={draft.url} onChange={(e) => setDraft({ ...draft, url: e.target.value })} placeholder="https://t.me/GetNexMineBot" />
          </div>
          <div className="adm-field">
            <label className="adm-label">Telegram verify chat ID (optional)</label>
            <input className="adm-input mono" value={draft.verify_chat_id} onChange={(e) => setDraft({ ...draft, verify_chat_id: e.target.value })} placeholder="@channel or -100..." />
          </div>
        </div>
        <div className="adm-row" style={{ justifyContent: "space-between" }}>
          <label className="adm-toggle">
            <input type="checkbox" checked={draft.active} onChange={(e) => setDraft({ ...draft, active: e.target.checked })} />
            Active for users
          </label>
          <div className="adm-row">
            {draft.id && (
              <button type="button" className="adm-btn" onClick={() => setDraft({ id: "", label: "", description: "", reward: 500, action: "Open", url: "", category: "community", verify_chat_id: "", active: true })}>
                Cancel Edit
              </button>
            )}
            <button type="submit" className="adm-btn adm-btn-primary" disabled={busy}>Save Task</button>
          </div>
        </div>
      </form>

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr><th>ID</th><th>Label</th><th className="num">NOVA</th><th>Status</th><th></th></tr>
          </thead>
          <tbody>
            {tasks.length === 0 ? (
              <tr><td colSpan={5} className="adm-empty">No tasks created yet.</td></tr>
            ) : (
              tasks.map((t) => (
                <tr key={t.id}>
                  <td className="mono muted" style={{ fontSize: 12 }}>{t.id}</td>
                  <td>{t.label}</td>
                  <td className="num">{fmtNum(t.reward, 0)}</td>
                  <td><span className={t.active !== false ? "adm-state adm-state-ok" : "adm-state"}>{t.active !== false ? "active" : "disabled"}</span></td>
                  <td style={{ textAlign: "right" }}>
                    <button
                      type="button"
                      className="adm-btn adm-btn-sm"
                      onClick={() => setDraft({ id: t.id, label: t.label, description: t.description || "", reward: t.reward, action: t.action || "Open", url: t.url || "", category: t.category || "community", verify_chat_id: t.verify_chat_id || "", active: t.active !== false })}
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
