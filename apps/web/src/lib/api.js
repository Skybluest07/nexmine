// NEXMINE API client. All economy mutations are validated authoritatively by the server.
const BASE = import.meta.env.VITE_API_BASE_URL ?? "";

let accessToken = null;

export function setApiToken(token) {
  accessToken = typeof token === "string" && token.trim().length > 0 ? token.trim() : null;
}

export function getApiToken() {
  return accessToken;
}

export function makeIdempotencyKey(prefix) {
  const rand = typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}:${rand}`;
}

async function request(path, { method = "GET", body, auth = true, idempotencyKey } = {}) {
  const headers = { "Content-Type": "application/json" };
  if (auth && accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (idempotencyKey) headers["x-idempotency-key"] = idempotencyKey;

  const res = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });

  let payload = null;
  try {
    payload = await res.json();
  } catch {
    // non-JSON response
  }

  if (!res.ok) {
    const err = new Error(payload?.error ?? `Request failed (${res.status})`);
    err.status = res.status;
    err.payload = payload;
    throw err;
  }
  return payload;
}

export const api = {
  authTelegram: (initData, startParam) =>
    request("/auth/telegram", { method: "POST", body: { initData, startParam }, auth: false }),
  claimGift: () => request("/auth/claim-gift", { method: "POST" }),

  me: () => request("/me"),
  transactions: () => request("/me/transactions"),
  withdrawals: () => request("/me/withdrawals"),
  purchases: () => request("/me/purchases"),
  updatePreferences: (prefs) =>
    request("/me/preferences", {
      method: "PATCH",
      body: typeof prefs === "boolean" ? { notificationsMuted: prefs } : prefs,
    }),
  getStreak: () => request("/me/streak"),
  claimStreak: (day) => request(`/me/streak/${day}/claim`, { method: "POST" }),
  getRewardConfig: () => request("/me/config"),
  updateMiningPower: () => request("/me/mining-power", { method: "PATCH", body: {} }),

  notifications: ({ limit = 30, offset = 0, unread = false } = {}) =>
    request(`/notifications?limit=${limit}&offset=${offset}${unread ? "&unread=true" : ""}`),
  unreadNotifications: () => request("/notifications/unread-count"),
  markNotificationRead: (id) =>
    request(`/notifications/${encodeURIComponent(id)}/read`, { method: "POST" }),
  markAllNotificationsRead: () => request("/notifications/read-all", { method: "POST" }),

  startMining: () => request("/mining/start", { method: "POST" }),
  claimMining: () =>
    request("/mining/claim", { method: "POST", idempotencyKey: makeIdempotencyKey("claim") }),
  miningHistory: () => request("/mining/history"),

  spinSlots: () => request("/games/slots/spin", { method: "POST" }),
  rollDice: () => request("/games/dice/roll", { method: "POST" }),
  gamesHistory: () => request("/games/history"),

  swap: (hashes) =>
    request("/swap", { method: "POST", body: { hashes }, idempotencyKey: makeIdempotencyKey("swap") }),
  requestWithdraw: (amount, walletAddress) =>
    request("/withdraw", {
      method: "POST",
      body: { amount, walletAddress },
      idempotencyKey: makeIdempotencyKey("withdraw"),
    }),

  listShopTiers: () => request("/shop"),
  createShopOrder: (tierId) =>
    request("/shop/orders", { method: "POST", body: { tierId } }),
  submitShopOrderBoc: (orderId, boc) =>
    request(`/shop/orders/${encodeURIComponent(orderId)}/submitted`, {
      method: "POST",
      body: boc ? { boc } : {},
    }),
  getShopOrder: (orderId) =>
    request(`/shop/orders/${encodeURIComponent(orderId)}`),
  listShopOrders: () => request("/shop/orders"),

  referrals: () => request("/referrals"),
  milestoneClaims: () => request("/referrals/milestones"),
  claimMilestone: (count) => request(`/referrals/milestones/${count}/claim`, { method: "POST" }),

  tasks: () => request("/tasks"),
  claimTask: (id) => request(`/tasks/${encodeURIComponent(id)}/claim`, { method: "POST" }),

  stats: ({ range = "30d", category = "all", from = "", to = "", limit = 15, offset = 0 } = {}) => {
    const qs = new URLSearchParams();
    qs.set("range", range);
    qs.set("category", category);
    if (from) qs.set("from", from);
    if (to) qs.set("to", to);
    qs.set("limit", String(limit));
    qs.set("offset", String(offset));
    return request(`/me/stats?${qs.toString()}`);
  },
  adStatus: () => request("/ads/status"),
};
