import React, { useEffect, useState, useCallback } from "react";
import { adminApi } from "../lib/api.js";
import { IconClose, IconRefresh } from "./Icons.jsx";

function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}
function fmtNum(v, d = 0) {
  return Number(v ?? 0).toLocaleString(undefined, { minimumFractionDigits: d, maximumFractionDigits: d });
}
function stateClass(s) {
  if (s === "active") return "adm-state adm-state-ok";
  if (s === "suspended") return "adm-state adm-state-warn";
  if (s === "banned") return "adm-state adm-state-err";
  return "adm-state";
}

export default function UsersSection({ toast }) {
  const [users, setUsers] = useState([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const [selectedId, setSelectedId] = useState(null);
  const [detail, setDetail] = useState(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [statusDraft, setStatusDraft] = useState("active");
  const [statusReason, setStatusReason] = useState("");
  const [notesDraft, setNotesDraft] = useState("");
  const [adjAsset, setAdjAsset] = useState("NOVA");
  const [adjAmount, setAdjAmount] = useState("");
  const [adjReason, setAdjReason] = useState("");
  const [saving, setSaving] = useState(false);

  const loadUsers = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const data = await adminApi.users({ q: q.trim(), status: statusFilter });
      setUsers(data.users ?? []);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [q, statusFilter]);

  useEffect(() => {
    const t = setTimeout(loadUsers, 200);
    return () => clearTimeout(t);
  }, [loadUsers]);

  const openDetail = async (id) => {
    setSelectedId(id);
    setDetail(null);
    setDetailLoading(true);
    try {
      const data = await adminApi.userDetail(id);
      setDetail(data);
      setStatusDraft(data.user.status || "active");
      setStatusReason(data.user.restriction_reason || "");
      setNotesDraft(data.user.internal_notes || "");
    } catch (err) {
      toast(err.message, "err");
      setSelectedId(null);
    } finally {
      setDetailLoading(false);
    }
  };

  async function saveStatus(e) {
    e.preventDefault();
    if (!selectedId) return;
    setSaving(true);
    try {
      await adminApi.setUserStatus(selectedId, statusDraft, statusReason.trim() || undefined);
      toast(`Account status updated to ${statusDraft}`, "ok");
      await Promise.all([openDetail(selectedId), loadUsers()]);
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setSaving(false);
    }
  }

  async function saveNotes() {
    if (!selectedId) return;
    setSaving(true);
    try {
      await adminApi.setUserNotes(selectedId, notesDraft);
      toast("Internal notes saved", "ok");
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setSaving(false);
    }
  }

  async function submitAdjustment(e) {
    e.preventDefault();
    const numeric = Number(adjAmount);
    if (!Number.isFinite(numeric) || numeric === 0) {
      toast("Enter a non-zero numeric adjustment.", "err");
      return;
    }
    if (adjReason.trim().length < 3) {
      toast("Provide an audit reason (min 3 characters).", "err");
      return;
    }
    setSaving(true);
    try {
      await adminApi.adjustBalance(selectedId, {
        asset: adjAsset,
        amount: numeric,
        reason: adjReason.trim(),
      });
      setAdjAmount("");
      setAdjReason("");
      toast("Balance adjusted and recorded to ledger.", "ok");
      await Promise.all([openDetail(selectedId), loadUsers()]);
    } catch (err) {
      toast(err.message, "err");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="adm-form-stack">
      <div className="adm-card">
        <div className="adm-row" style={{ justifyContent: "space-between" }}>
          <div className="adm-row" style={{ flex: 1 }}>
            <input
              className="adm-input"
              style={{ maxWidth: 320 }}
              placeholder="Search username, name, Telegram ID, or UUID"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <select
              className="adm-select"
              style={{ maxWidth: 160 }}
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
            >
              <option value="">All statuses</option>
              <option value="active">Active</option>
              <option value="suspended">Suspended</option>
              <option value="banned">Banned</option>
            </select>
          </div>
          <button type="button" className="adm-btn" onClick={loadUsers} disabled={loading}>
            <IconRefresh /> Refresh
          </button>
        </div>
      </div>

      {error && <div className="adm-notice err">{error}</div>}

      <div className="adm-table-wrap">
        <table className="adm-table">
          <thead>
            <tr>
              <th>User</th>
              <th>Telegram ID</th>
              <th>Status</th>
              <th className="num">NOVA</th>
              <th className="num">Hashes</th>
              <th className="num">TON</th>
              <th>Last Seen</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={8} className="adm-empty">Loading users...</td></tr>
            ) : users.length === 0 ? (
              <tr><td colSpan={8} className="adm-empty">No matching users found.</td></tr>
            ) : (
              users.map((u) => (
                <tr key={u.id}>
                  <td>
                    <div style={{ fontWeight: 600 }}>{u.first_name || "Unnamed"} {u.last_name || ""}</div>
                    <div className="subtle" style={{ fontSize: 12 }}>@{u.username || "no_username"}</div>
                  </td>
                  <td className="mono">{u.telegram_id}</td>
                  <td><span className={stateClass(u.status || "active")}>{u.status || "active"}</span></td>
                  <td className="num">{fmtNum(u.nova, 0)}</td>
                  <td className="num">{fmtNum(u.hashes, 2)}</td>
                  <td className="num">{fmtNum(u.ton_balance, 4)}</td>
                  <td className="muted" style={{ fontSize: 12 }}>{fmtDate(u.last_seen_at)}</td>
                  <td style={{ textAlign: "right" }}>
                    <button type="button" className="adm-btn adm-btn-sm" onClick={() => openDetail(u.id)}>
                      Manage
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      {selectedId && (
        <div className="adm-drawer-backdrop" onClick={() => setSelectedId(null)}>
          <div className="adm-drawer" onClick={(e) => e.stopPropagation()}>
            <div className="adm-drawer-head">
              <div>
                <div className="adm-card-title">
                  {detail ? `${detail.user.first_name || "User"} (@${detail.user.username || "—"})` : "User Profile"}
                </div>
                <div className="adm-card-sub mono">{selectedId}</div>
              </div>
              <button type="button" className="adm-btn adm-btn-sm" onClick={() => setSelectedId(null)} aria-label="Close drawer">
                <IconClose />
              </button>
            </div>

            <div className="adm-drawer-body">
              {detailLoading || !detail ? (
                <div className="adm-empty">Loading account history...</div>
              ) : (
                <>
                  <dl className="adm-kv">
                    <dt>Telegram ID</dt><dd className="mono">{detail.user.telegram_id}</dd>
                    <dt>Registered</dt><dd>{fmtDate(detail.user.created_at)}</dd>
                    <dt>NOVA / Total Power</dt><dd className="mono">{fmtNum(detail.user.nova, 0)} / {fmtNum(detail.user.mining_power, 0)}</dd>
                    <dt>Power Breakdown</dt><dd className="mono" style={{ fontSize: 12 }}>Base {fmtNum(detail.user.base_mining_power ?? detail.user.mining_power, 0)} · Shop {fmtNum(detail.user.purchased_mining_power ?? 0, 0)} · Bonus {fmtNum(detail.user.bonus_mining_power ?? 0, 0)}</dd>
                    <dt>Hashes / TON</dt><dd className="mono">{fmtNum(detail.user.hashes, 4)} / {fmtNum(detail.user.ton_balance, 6)} TON</dd>
                    <dt>Referrals</dt><dd>{detail.referrals.length} invited</dd>
                    <dt>Mining Sessions</dt><dd>{detail.sessions.length} recent</dd>
                  </dl>

                  <hr className="adm-divider" />

                  <form className="adm-form-stack" onSubmit={saveStatus}>
                    <div className="adm-card-title">Account Access</div>
                    <div className="adm-row">
                      <select
                        className="adm-select"
                        style={{ maxWidth: 160 }}
                        value={statusDraft}
                        onChange={(e) => setStatusDraft(e.target.value)}
                      >
                        <option value="active">Active</option>
                        <option value="suspended">Suspended</option>
                        <option value="banned">Banned</option>
                      </select>
                      <input
                        className="adm-input"
                        style={{ flex: 1, minWidth: 180 }}
                        placeholder="Restriction reason (optional)"
                        value={statusReason}
                        onChange={(e) => setStatusReason(e.target.value)}
                      />
                      <button type="submit" className="adm-btn" disabled={saving}>Update</button>
                    </div>
                  </form>

                  <hr className="adm-divider" />

                  <form className="adm-form-stack" onSubmit={submitAdjustment}>
                    <div className="adm-card-title">Audited Balance Adjustment</div>
                    <div className="adm-card-sub">
                      Writes an immutable entry to ledger_transactions and records an admin audit log. Use negative numbers to debit.
                    </div>
                    <div className="adm-grid-3">
                      <select className="adm-select" value={adjAsset} onChange={(e) => setAdjAsset(e.target.value)}>
                        <option value="NOVA">NOVA</option>
                        <option value="HASHES">HASHES</option>
                        <option value="TON">TON</option>
                      </select>
                      <input
                        className="adm-input mono"
                        type="number"
                        step="any"
                        placeholder="+500 or -10"
                        value={adjAmount}
                        onChange={(e) => setAdjAmount(e.target.value)}
                        required
                      />
                      <button type="submit" className="adm-btn adm-btn-primary" disabled={saving}>
                        Apply Adjustment
                      </button>
                    </div>
                    <input
                      className="adm-input"
                      placeholder="Required audit reason (e.g. Support ticket #1042 compensation)"
                      value={adjReason}
                      onChange={(e) => setAdjReason(e.target.value)}
                      required
                    />
                  </form>

                  <hr className="adm-divider" />

                  <div className="adm-form-stack">
                    <div className="adm-card-title">Internal Notes</div>
                    <textarea
                      className="adm-textarea"
                      value={notesDraft}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder="Private operator notes visible only to admins"
                    />
                    <div>
                      <button type="button" className="adm-btn" onClick={saveNotes} disabled={saving}>
                        Save Notes
                      </button>
                    </div>
                  </div>

                  <hr className="adm-divider" />

                  <div>
                    <div className="adm-card-title" style={{ marginBottom: 10 }}>Recent Ledger ({detail.ledger.length})</div>
                    {detail.ledger.length === 0 ? (
                      <div className="muted">No ledger entries recorded.</div>
                    ) : (
                      <div className="adm-table-wrap">
                        <table className="adm-table">
                          <thead>
                            <tr><th>Type</th><th>Asset</th><th className="num">Amount</th><th>Note</th></tr>
                          </thead>
                          <tbody>
                            {detail.ledger.slice(0, 20).map((l) => (
                              <tr key={l.id}>
                                <td className="mono" style={{ fontSize: 11 }}>{l.tx_type}</td>
                                <td>{l.asset}</td>
                                <td className={`num ${Number(l.amount) >= 0 ? "pos" : "neg"}`}>
                                  {Number(l.amount) >= 0 ? "+" : ""}{fmtNum(l.amount, l.asset === "NOVA" ? 0 : 4)}
                                </td>
                                <td className="muted" style={{ fontSize: 12 }}>{l.description || "—"}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
