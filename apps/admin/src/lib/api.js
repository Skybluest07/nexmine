const RAW_BASE = import.meta.env.VITE_API_BASE_URL ?? "";
const BASE = RAW_BASE.replace(/\/$/, "");

// Keep administrator session token strictly in JS memory rather than Web Storage.
let adminToken = null;

export function setAdminToken(token) {
  adminToken = token || null;
}

export function getAdminToken() {
  return adminToken;
}

export function clearAdminToken() {
  adminToken = null;
}

async function req(path, { method = "GET", body, signal } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (adminToken) headers.Authorization = `Bearer ${adminToken}`;

  const res = await fetch(`${BASE}/api/admin${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data?.error || `Request failed (${res.status})`);
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

export const adminApi = {
  authStatus: () => req("/auth/status"),
  setupOwner: (payload) => req("/auth/setup", { method: "POST", body: payload }),
  login: (payload) => req("/auth/login", { method: "POST", body: payload }),
  me: () => req("/auth/me"),

  overview: () => req("/overview"),
  analytics: () => req("/analytics"),

  users: (params = {}) => {
    const q = new URLSearchParams();
    if (params.q) q.set("q", params.q);
    if (params.status) q.set("status", params.status);
    if (params.limit) q.set("limit", String(params.limit));
    if (params.offset) q.set("offset", String(params.offset));
    const qs = q.toString();
    return req(`/users${qs ? `?${qs}` : ""}`);
  },
  userDetail: (id) => req(`/users/${encodeURIComponent(id)}`),
  setUserStatus: (id, status, reason) =>
    req(`/users/${encodeURIComponent(id)}/status`, { method: "PATCH", body: { status, reason } }),
  setUserNotes: (id, notes) =>
    req(`/users/${encodeURIComponent(id)}/notes`, { method: "PATCH", body: { notes } }),
  adjustBalance: (id, payload) =>
    req(`/users/${encodeURIComponent(id)}/adjust-balance`, { method: "POST", body: payload }),

  mining: () => req("/mining"),
  referrals: () => req("/referrals"),
  recalculateReferrals: () => req("/referrals/recalculate", { method: "POST" }),
  flagReferral: (id, flagged) =>
    req(`/referrals/${encodeURIComponent(id)}/flag`, { method: "PATCH", body: { flagged } }),

  withdrawals: (status = "") => req(`/withdrawals${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  processWithdrawal: (id, payload) =>
    req(`/withdrawals/${encodeURIComponent(id)}`, { method: "PATCH", body: payload }),

  purchases: () => req("/purchases"),
  tonMonitorStatus: () => req("/ton-monitor/status"),
  syncTonMonitor: () => req("/ton-monitor/sync", { method: "POST" }),
  recheckPurchase: (id) => req(`/purchases/${encodeURIComponent(id)}/recheck`, { method: "POST" }),
  recoverPurchase: (id, payload) =>
    req(`/purchases/${encodeURIComponent(id)}/recovery`, { method: "POST", body: payload }),

  shopTiers: () => req("/shop-tiers"),
  saveShopTiers: (tiers) => req("/shop-tiers", { method: "PUT", body: { tiers } }),

  tasks: () => req("/tasks"),
  saveTask: (task) => req("/tasks", { method: "POST", body: task }),

  announcements: () => req("/announcements"),
  createAnnouncement: (payload) => req("/announcements", { method: "POST", body: payload }),

  admins: () => req("/admins"),
  createAdmin: (payload) => req("/admins", { method: "POST", body: payload }),
  updateAdmin: (id, payload) =>
    req(`/admins/${encodeURIComponent(id)}`, { method: "PATCH", body: payload }),
  auditLogs: () => req("/audit-logs"),

  settings: () => req("/settings"),
  saveSettings: (settings) => req("/settings", { method: "PATCH", body: { settings } }),
  syncWebhook: () => req("/telegram/sync-webhook", { method: "POST" }),
};
