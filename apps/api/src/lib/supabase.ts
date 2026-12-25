import { createClient } from "@supabase/supabase-js";
import crypto from "node:crypto";
import { WebSocket } from "ws";
import { DEFAULT_CONFIG, SHOP, TASKS } from "@novamine/shared";
import { config, isPlaceholderSupabaseUrl } from "../config.js";

if (!globalThis.WebSocket) {
  (globalThis as any).WebSocket = WebSocket;
}

type Row = Record<string, any>;

export const isUsingMockDb =
  !config.supabase.url ||
  !config.supabase.serviceRoleKey ||
  isPlaceholderSupabaseUrl(config.supabase.url);

if (config.isProd && isUsingMockDb && process.env.ALLOW_MEMORY_DB_IN_PROD !== "true") {
  throw new Error(
    "FATAL: Refusing to start with an in-memory database stub in production. Configure SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY."
  );
}

if (isUsingMockDb && config.supabase.url && isPlaceholderSupabaseUrl(config.supabase.url)) {
  console.warn(
    "[supabase] SUPABASE_URL is a placeholder or invalid URL — using in-memory database stub until a real project URL is configured"
  );
}

export function isPermissionDeniedError(err: any): boolean {
  const code = String(err?.code ?? "");
  const msg = String(err?.message ?? "");
  return code === "42501" || /permission denied/i.test(msg);
}

function createMockSupabase() {
  const tables: Record<string, Row[]> = {
    users: [],
    mining_sessions: [],
    slot_spins: [],
    dice_rolls: [],
    tasks: TASKS.LIST.map((t, i) => ({
      ...t,
      active: true,
      sort_order: i + 1,
      created_at: new Date().toISOString(),
    })),
    tasks_completed: [],
    referrals: [],
    milestone_claims: [],
    streak_claims: [],
    withdrawals: [],
    shop_purchases: [],
    shop_tiers: SHOP.TIERS.map((t, i) => ({
      id: t.id,
      label: t.label,
      nova_power: t.novaPower,
      price_ton: t.priceTon,
      daily_ton: t.dailyTon,
      month_ton: t.monthTon,
      hot: !!t.hot,
      active: true,
      sort_order: i + 1,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    })),
    activity_feed: [],
    ledger_transactions: [],
    idempotency_keys: [],
    admin_users: [],
    admin_audit_logs: [],
    announcements: [],
    announcement_deliveries: [],
    notifications: [],
    notification_jobs: [],
    telegram_processed_updates: [],
    ton_processed_transactions: [],
    ton_sync_state: [],
    ad_events: [],
    app_config: Object.entries(DEFAULT_CONFIG).map(([key, value]) => ({
      key,
      value,
      updated_at: new Date().toISOString(),
    })),
  };

  const getTable = (name: string): Row[] => {
    if (!tables[name]) tables[name] = [];
    return tables[name];
  };

  const withDefaults = (table: string, row: Row): Row => {
    const now = new Date().toISOString();
    const copy: Row = { ...row };
    if (table === "users") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (copy.nova === undefined) copy.nova = 0;
      if (copy.hashes === undefined) copy.hashes = 0;
      if (copy.ton_balance === undefined) copy.ton_balance = 0;
      if (copy.mining_power === undefined) copy.mining_power = 1000;
      if (copy.base_mining_power === undefined) copy.base_mining_power = 1000;
      if (copy.purchased_mining_power === undefined) copy.purchased_mining_power = 0;
      if (copy.bonus_mining_power === undefined) copy.bonus_mining_power = 0;
      if (copy.daily_rate === undefined) copy.daily_rate = 0.00036;
      if (copy.gift_claimed === undefined) copy.gift_claimed = false;
      if (!copy.status) copy.status = "active";
      if (copy.notifications_muted === undefined) copy.notifications_muted = false;
      if (copy.notify_mining_ready === undefined) copy.notify_mining_ready = true;
      if (copy.notify_referrals === undefined) copy.notify_referrals = true;
      if (copy.notify_tasks === undefined) copy.notify_tasks = true;
      if (copy.notify_payments === undefined) copy.notify_payments = true;
      if (copy.notify_announcements === undefined) copy.notify_announcements = true;
      if (copy.bot_blocked === undefined) copy.bot_blocked = false;
      if (copy.bot_deactivated === undefined) copy.bot_deactivated = false;
      if (copy.is_premium === undefined) copy.is_premium = false;
      if (!copy.created_at) copy.created_at = now;
      if (!copy.last_seen_at) copy.last_seen_at = now;
    } else if (table === "app_config" || table === "idempotency_keys") {
      if (!copy.updated_at && table === "app_config") copy.updated_at = now;
      if (!copy.created_at && table === "idempotency_keys") copy.created_at = now;
    } else if (table === "tasks_completed") {
      if (!copy.completed_at) copy.completed_at = now;
    } else if (table === "streak_claims") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.claimed_at) copy.claimed_at = now;
    } else if (table === "milestone_claims") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.claimed_at) copy.claimed_at = now;
    } else if (table === "shop_purchases") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.status) copy.status = "pending";
      if (!copy.verification_status) copy.verification_status = "pending_verification";
      if (!copy.payment_status) copy.payment_status = copy.status === "confirmed" ? "confirmed" : "awaiting_payment";
      if (copy.payment_reference === undefined) copy.payment_reference = null;
      if (copy.expected_destination === undefined) copy.expected_destination = null;
      if (copy.expected_amount_nano === undefined) copy.expected_amount_nano = null;
      if (copy.expires_at === undefined) copy.expires_at = null;
      if (copy.submitted_boc_hash === undefined) copy.submitted_boc_hash = null;
      if (copy.submitted_at === undefined) copy.submitted_at = null;
      if (copy.detected_at === undefined) copy.detected_at = null;
      if (copy.failure_reason === undefined) copy.failure_reason = null;
      if (copy.legacy_manual === undefined) copy.legacy_manual = false;
      if (copy.chain_tx_hash === undefined) copy.chain_tx_hash = null;
      if (copy.chain_tx_lt === undefined) copy.chain_tx_lt = null;
      if (copy.chain_tx_utime === undefined) copy.chain_tx_utime = null;
      if (copy.confirmation_attempts === undefined) copy.confirmation_attempts = 0;
      if (copy.next_check_at === undefined) copy.next_check_at = null;
      if (copy.last_error === undefined) copy.last_error = null;
      if (!copy.created_at) copy.created_at = now;
      if (!copy.updated_at) copy.updated_at = now;
    } else if (table === "ton_processed_transactions") {
      if (copy.amount_nano === undefined) copy.amount_nano = 0;
      if (!copy.metadata) copy.metadata = {};
      if (!copy.processed_at) copy.processed_at = now;
    } else if (table === "ton_sync_state") {
      if (copy.consecutive_failures === undefined) copy.consecutive_failures = 0;
      if (!copy.updated_at) copy.updated_at = now;
    } else if (table === "referrals") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (copy.status === undefined) copy.status = "pending";
      if (copy.active_days_this_month === undefined) copy.active_days_this_month = 0;
      if (copy.nova_earned === undefined) copy.nova_earned = 0;
      if (copy.ton_earned === undefined) copy.ton_earned = 0;
      if (copy.flagged_abuse === undefined) copy.flagged_abuse = false;
      if (!copy.created_at) copy.created_at = now;
    } else if (table === "withdrawals") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.status) copy.status = "pending";
      if (!copy.requested_at) copy.requested_at = now;
    } else if (table === "mining_sessions") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.started_at) copy.started_at = now;
    } else if (table === "announcements") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.status) copy.status = "draft";
      if (copy.sent_count === undefined) copy.sent_count = 0;
      if (copy.failed_count === undefined) copy.failed_count = 0;
      if (copy.blocked_count === undefined) copy.blocked_count = 0;
      if (copy.pinned === undefined) copy.pinned = false;
      if (!copy.created_at) copy.created_at = now;
    } else if (table === "admin_users") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (copy.active === undefined) copy.active = true;
      if (!copy.created_at) copy.created_at = now;
      if (!copy.updated_at) copy.updated_at = now;
    } else if (table === "notification_jobs") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.status) copy.status = "pending";
      if (!copy.channel) copy.channel = "telegram";
      if (!copy.category) copy.category = "system";
      if (copy.attempts === undefined) copy.attempts = 0;
      if (copy.max_attempts === undefined) copy.max_attempts = 4;
      if (!copy.next_run_at) copy.next_run_at = now;
      if (!copy.created_at) copy.created_at = now;
      if (!copy.updated_at) copy.updated_at = now;
    } else if (table === "notifications") {
      if (!copy.id) copy.id = crypto.randomUUID();
      if (!copy.category) copy.category = "system";
      if (copy.read_at === undefined) copy.read_at = null;
      if (!copy.metadata) copy.metadata = {};
      if (!copy.created_at) copy.created_at = now;
    } else if (table === "telegram_processed_updates") {
      if (!copy.processed_at) copy.processed_at = now;
    } else if (!copy.id) {
      copy.id = crypto.randomUUID();
      if (!copy.created_at) copy.created_at = now;
    }
    return copy;
  };

  const applyJoin = (table: string, row: Row, selectSpec: string): Row => {
    const out: Row = { ...row };
    if (table === "referrals" && selectSpec.includes("referred:referred_id")) {
      const target = getTable("users").find((u) => u.id === row.referred_id) ?? null;
      out.referred = target
        ? {
            id: target.id,
            telegram_id: target.telegram_id,
            username: target.username ?? null,
            first_name: target.first_name ?? null,
            photo_url: target.photo_url ?? null,
            status: target.status ?? "active",
            mining_power: target.mining_power ?? 1000,
          }
        : null;
    }
    if (table === "mining_sessions" && selectSpec.includes("users!inner")) {
      const target = getTable("users").find((u) => u.id === row.user_id) ?? null;
      out.users = target
        ? {
            telegram_id: target.telegram_id,
            first_name: target.first_name,
            username: target.username,
            notified_mining_at: target.notified_mining_at ?? null,
            notifications_muted: Boolean(target.notifications_muted),
            bot_blocked: Boolean(target.bot_blocked),
            status: target.status ?? "active",
          }
        : null;
    }
    return out;
  };

  const pkFor = (table: string) => {
    if (table === "app_config" || table === "idempotency_keys") return "key";
    if (table === "telegram_processed_updates") return "update_id";
    if (table === "ton_processed_transactions") return "chain_tx_hash";
    if (table === "ton_sync_state") return "id";
    return "id";
  };

  const checkUnique = (table: string, rows: Row[], item: Row): string | null => {
    if (table === "shop_purchases") {
      if (item.tx_hash && rows.some((r) => r.tx_hash === item.tx_hash)) {
        return "Duplicate transaction hash";
      }
      if (item.chain_tx_hash && rows.some((r) => r.chain_tx_hash === item.chain_tx_hash)) {
        return "Duplicate on-chain transaction hash";
      }
      if (item.payment_reference && rows.some((r) => r.payment_reference === item.payment_reference)) {
        return "Duplicate payment reference";
      }
    }
    if (table === "ton_processed_transactions" && item.chain_tx_hash) {
      if (rows.some((r) => r.chain_tx_hash === item.chain_tx_hash)) {
        return "Duplicate processed transaction hash";
      }
    }
    if (table === "dice_rolls" && item.user_id && item.rolled_at) {
      const day = String(item.rolled_at).slice(0, 10);
      if (rows.some((r) => r.user_id === item.user_id && String(r.rolled_at ?? "").slice(0, 10) === day)) {
        return "Already rolled today";
      }
    }
    if (table === "mining_sessions" && item.user_id && !item.claimed_at) {
      if (rows.some((r) => r.user_id === item.user_id && !r.claimed_at)) {
        return "Mining session already active";
      }
    }
    if (table === "ad_events" && item.nonce) {
      if (rows.some((r) => r.nonce === item.nonce)) {
        return "Duplicate ad nonce";
      }
    }
    if (table === "tasks_completed") {
      if (rows.some((r) => r.user_id === item.user_id && r.task_id === item.task_id)) {
        return "Task already completed";
      }
    }
    if (table === "streak_claims") {
      if (rows.some((r) => r.user_id === item.user_id && r.month === item.month && r.day === item.day)) {
        return "Streak day already claimed";
      }
    }
    if (table === "milestone_claims") {
      if (rows.some((r) => r.user_id === item.user_id && r.milestone === item.milestone)) {
        return "Milestone already claimed";
      }
    }
    if (table === "ledger_transactions" && item.idempotency_key) {
      if (rows.some((r) => r.idempotency_key === item.idempotency_key)) {
        return "Duplicate ledger idempotency key";
      }
    }
    if (table === "admin_users") {
      if (item.role === "owner" && rows.some((r) => r.role === "owner")) {
        return "Owner account has already been initialized";
      }
      if (item.email && rows.some((r) => String(r.email).toLowerCase() === String(item.email).toLowerCase())) {
        return "Email already registered";
      }
    }
    if (table === "notifications" && item.dedupe_key) {
      if (rows.some((r) => r.user_id === item.user_id && r.dedupe_key === item.dedupe_key)) {
        return "Duplicate notification";
      }
    }
    if (table === "notification_jobs" && item.dedupe_key) {
      if (rows.some((r) => r.dedupe_key === item.dedupe_key)) {
        return "Duplicate notification job";
      }
    }
    if (table === "announcement_deliveries" && item.announcement_id && item.user_id) {
      if (rows.some((r) => r.announcement_id === item.announcement_id && r.user_id === item.user_id)) {
        return "Duplicate announcement delivery";
      }
    }
    if (table === "telegram_processed_updates" && item.update_id !== undefined) {
      if (rows.some((r) => r.update_id === item.update_id)) {
        return "Duplicate Telegram update";
      }
    }
    if (table === "users" && item.telegram_id !== undefined) {
      if (rows.some((r) => r.telegram_id === item.telegram_id)) {
        return "Telegram ID already exists";
      }
    }
    return null;
  };

  const buildQuery = (table: string) => {
    type Action = "select" | "insert" | "update" | "upsert" | "delete";
    let action: Action = "select";
    let selectSpec = "*";
    let selectOpts: { count?: string; head?: boolean } = {};
    let payload: any = null;
    let filters: Array<(r: Row) => boolean> = [];
    let orderSpec: { col: string; ascending: boolean } | null = null;
    let limitCount: number | null = null;
    let offsetCount = 0;
    let mode: "many" | "single" | "maybeSingle" = "many";

    const execute = async () => {
      if (action === "select" && table === "leaderboard_public") {
        let rows = getTable("users")
          .filter((u) => !u.status || u.status === "active")
          .map((u) => ({
            id: u.id,
            display_name: u.username ?? u.first_name ?? "Miner",
            photo_url: u.photo_url ?? null,
            mining_power: Number(u.mining_power ?? 1000),
            daily_rate: Number(u.daily_rate ?? 0.00036),
          }));
        rows = rows.filter((r) => filters.every((fn) => fn(r)));
        const totalCount = rows.length;
        if (orderSpec) {
          const { col, ascending } = orderSpec;
          rows = [...rows].sort((a: any, b: any) => {
            const av = a[col];
            const bv = b[col];
            if (av === bv) return 0;
            if (av === undefined || av === null) return ascending ? -1 : 1;
            if (bv === undefined || bv === null) return ascending ? 1 : -1;
            return av < bv ? (ascending ? -1 : 1) : ascending ? 1 : -1;
          });
        }
        if (offsetCount > 0 || limitCount !== null) {
          rows = rows.slice(offsetCount, limitCount !== null ? offsetCount + limitCount : undefined);
        }
        if (selectOpts.head) return { data: null, count: totalCount, error: null };
        return { data: rows, count: selectOpts.count ? totalCount : undefined, error: null };
      }

      const rows = getTable(table);

      if (action === "insert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const inserted: Row[] = [];
        for (const item of items) {
          const dupErr = checkUnique(table, rows, item);
          if (dupErr) return { data: null, error: { code: "23505", message: dupErr } };
          const row = withDefaults(table, item);
          rows.push(row);
          inserted.push(row);
        }
        if (mode === "single" || mode === "maybeSingle") {
          return { data: inserted[0] ?? null, error: null };
        }
        return { data: inserted, error: null };
      }

      if (action === "upsert") {
        const items = Array.isArray(payload) ? payload : [payload];
        const pk = pkFor(table);
        const result: Row[] = [];
        for (const item of items) {
          const idx = rows.findIndex((r) => r[pk] !== undefined && r[pk] === item[pk]);
          if (idx >= 0) {
            rows[idx] = { ...rows[idx], ...item, updated_at: new Date().toISOString() };
            result.push(rows[idx]);
          } else {
            const row = withDefaults(table, item);
            rows.push(row);
            result.push(row);
          }
        }
        if (mode === "single" || mode === "maybeSingle") {
          return { data: result[0] ?? null, error: null };
        }
        return { data: result, error: null };
      }

      if (action === "update") {
        const matched: Row[] = [];
        for (let i = 0; i < rows.length; i++) {
          if (filters.every((fn) => fn(rows[i]))) {
            rows[i] = { ...rows[i], ...payload };
            matched.push({ ...rows[i] });
          }
        }
        if (mode === "single") {
          return matched[0]
            ? { data: matched[0], error: null }
            : { data: null, error: { message: `No row found in ${table}` } };
        }
        if (mode === "maybeSingle") return { data: matched[0] ?? null, error: null };
        return { data: matched, error: null };
      }

      if (action === "delete") {
        const kept: Row[] = [];
        const removed: Row[] = [];
        for (const r of rows) {
          if (filters.every((fn) => fn(r))) removed.push(r);
          else kept.push(r);
        }
        tables[table] = kept;
        return { data: removed, error: null };
      }

      let result = rows.filter((r) => filters.every((fn) => fn(r)));
      const totalCount = result.length;

      if (orderSpec) {
        const { col, ascending } = orderSpec;
        result = [...result].sort((a, b) => {
          const av = a[col];
          const bv = b[col];
          if (av === bv) return 0;
          if (av === undefined || av === null) return ascending ? -1 : 1;
          if (bv === undefined || bv === null) return ascending ? 1 : -1;
          if (av < bv) return ascending ? -1 : 1;
          return ascending ? 1 : -1;
        });
      }

      if (offsetCount > 0 || limitCount !== null) {
        const start = offsetCount;
        const end = limitCount !== null ? start + limitCount : undefined;
        result = result.slice(start, end);
      }

      const mapped = result.map((r) => applyJoin(table, r, selectSpec));

      if (selectOpts.head) {
        return { data: null, count: totalCount, error: null };
      }
      if (mode === "single") {
        return mapped[0]
          ? { data: mapped[0], count: totalCount, error: null }
          : { data: null, count: 0, error: { message: `No row found in ${table}` } };
      }
      if (mode === "maybeSingle") {
        return { data: mapped[0] ?? null, count: totalCount, error: null };
      }
      return { data: mapped, count: selectOpts.count ? totalCount : undefined, error: null };
    };

    const q: any = {
      select(cols = "*", opts: { count?: string; head?: boolean } = {}) {
        if (action === "select") {
          selectSpec = cols;
          selectOpts = opts ?? {};
        } else {
          selectSpec = cols;
        }
        return q;
      },
      insert(data: any) { action = "insert"; payload = data; return q; },
      update(data: any) { action = "update"; payload = data; return q; },
      upsert(data: any) { action = "upsert"; payload = data; return q; },
      delete() { action = "delete"; return q; },
      eq(col: string, val: any) { filters.push((r) => r[col] === val); return q; },
      neq(col: string, val: any) { filters.push((r) => r[col] !== val); return q; },
      in(col: string, vals: any[]) {
        const set = new Set(vals);
        filters.push((r) => set.has(r[col]));
        return q;
      },
      ilike(col: string, pattern: string) {
        const clean = String(pattern).replace(/%/g, "").toLowerCase();
        filters.push((r) => String(r[col] ?? "").toLowerCase().includes(clean));
        return q;
      },
      is(col: string, val: any) {
        filters.push((r) => (val === null ? r[col] === null || r[col] === undefined : r[col] === val));
        return q;
      },
      not(col: string, op: string, val: any) {
        if (op === "is") {
          filters.push((r) => (val === null ? r[col] !== null && r[col] !== undefined : r[col] !== val));
        }
        return q;
      },
      lt(col: string, val: any) { filters.push((r) => r[col] != null && r[col] < val); return q; },
      lte(col: string, val: any) { filters.push((r) => r[col] != null && r[col] <= val); return q; },
      gt(col: string, val: any) { filters.push((r) => r[col] != null && r[col] > val); return q; },
      gte(col: string, val: any) { filters.push((r) => r[col] != null && r[col] >= val); return q; },
      order(col: string, opts?: { ascending?: boolean }) {
        orderSpec = { col, ascending: opts?.ascending !== false };
        return q;
      },
      range(from: number, to: number) {
        offsetCount = from;
        limitCount = Math.max(0, to - from + 1);
        return q;
      },
      limit(n: number) { limitCount = n; return q; },
      single() { mode = "single"; return q; },
      maybeSingle() { mode = "maybeSingle"; return q; },
      then(onFulfilled: any, onRejected: any) { return execute().then(onFulfilled, onRejected); },
      catch(onRejected: any) { return execute().catch(onRejected); },
    };

    return q;
  };

  return {
    from: (table: string) => buildQuery(table),
    async rpc(fnName: string, args: Record<string, any>) {
      if (fnName === "increment_user_nova") {
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        user.nova = Number(user.nova ?? 0) + Number(args.p_amount ?? 0);
        return { data: user.nova, error: null };
      }
      if (fnName === "atomic_swap_hashes_to_ton") {
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        const amount = Number(args.p_hashes);
        const rate = Number(args.p_rate);
        if (!user || user.status !== "active") {
          return { data: null, error: { message: "Account unavailable" } };
        }
        if (!(amount > 0) || Number(user.hashes ?? 0) < amount) {
          return { data: null, error: { message: "Insufficient hashes" } };
        }
        const tonOut = +(amount * rate).toFixed(8);
        user.hashes = +(Number(user.hashes ?? 0) - amount).toFixed(8);
        user.ton_balance = +(Number(user.ton_balance ?? 0) + tonOut).toFixed(9);
        return {
          data: [{ new_hashes: user.hashes, new_ton: user.ton_balance, ton_out: tonOut }],
          error: null,
        };
      }
      if (fnName === "atomic_credit_user_ton") {
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        const amount = Number(args.p_amount);
        if (!user) return { data: null, error: { message: "User not found" } };
        if (!(amount > 0)) return { data: null, error: { message: "Credit amount must be positive" } };
        user.ton_balance = +(Number(user.ton_balance ?? 0) + amount).toFixed(9);
        return { data: user.ton_balance, error: null };
      }
      if (fnName === "atomic_request_withdrawal") {
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        const amount = Number(args.p_amount);
        if (!user || user.status !== "active") {
          return { data: null, error: { message: "Account unavailable" } };
        }
        if (!(amount > 0) || Number(user.ton_balance ?? 0) < amount) {
          return { data: null, error: { message: "Insufficient TON balance" } };
        }
        user.ton_balance = +(Number(user.ton_balance ?? 0) - amount).toFixed(9);
        const w = withDefaults("withdrawals", {
          user_id: user.id,
          amount_ton: amount,
          wallet_address: args.p_wallet,
          status: "pending",
          idempotency_key: args.p_idem ?? null,
        });
        getTable("withdrawals").push(w);
        return {
          data: [{ withdrawal_id: w.id, new_ton: user.ton_balance }],
          error: null,
        };
      }
      if (fnName === "atomic_claim_mining_session") {
        const session = getTable("mining_sessions").find(
          (s) => s.id === args.p_session_id && s.user_id === args.p_user_id && !s.claimed_at
        );
        if (!session) return { data: null, error: { message: "Session already claimed or not found" } };
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        session.claimed_at = new Date().toISOString();
        session.hashes_earned = Number(args.p_hashes_earned ?? 0);
        user.hashes = +(Number(user.hashes ?? 0) + Math.max(0, Number(args.p_hashes_earned ?? 0))).toFixed(8);
        user.nova = Number(user.nova ?? 0) + Math.max(0, Number(args.p_nova_earned ?? 0));
        user.base_mining_power = Math.max(Number(user.base_mining_power ?? 1000), Math.max(1000, Number(args.p_base_power ?? 1000)));
        user.mining_power = user.base_mining_power + Number(user.purchased_mining_power ?? 0) + Number(user.bonus_mining_power ?? 0);
        user.daily_rate = Math.max(0, Number(args.p_daily_rate ?? user.daily_rate ?? 0));
        return {
          data: [{
            new_hashes: user.hashes,
            new_nova: user.nova,
            new_ton: user.ton_balance,
            new_mining_power: user.mining_power,
            new_base_power: user.base_mining_power,
            new_purchased_power: Number(user.purchased_mining_power ?? 0),
            new_bonus_power: Number(user.bonus_mining_power ?? 0),
          }],
          error: null,
        };
      }
      if (fnName === "atomic_claim_streak") {
        const claims = getTable("streak_claims");
        if (claims.some((c) => c.user_id === args.p_user_id && c.month === args.p_month && c.day === args.p_day)) {
          return { data: null, error: { code: "23505", message: "Already claimed today" } };
        }
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        claims.push(withDefaults("streak_claims", {
          user_id: args.p_user_id,
          month: args.p_month,
          day: args.p_day,
          nova_award: Math.max(0, Number(args.p_nova_award ?? 0)),
          ton_award: Math.max(0, Number(args.p_ton_award ?? 0)),
        }));
        user.nova = Number(user.nova ?? 0) + Math.max(0, Number(args.p_nova_award ?? 0));
        user.ton_balance = +(Number(user.ton_balance ?? 0) + Math.max(0, Number(args.p_ton_award ?? 0))).toFixed(9);
        return { data: [{ new_nova: user.nova, new_ton: user.ton_balance }], error: null };
      }
      if (fnName === "atomic_fulfill_ton_order") {
        const txHash = String(args.p_chain_tx_hash ?? "").trim();
        if (txHash.length < 16) return { data: null, error: { message: "Invalid canonical chain transaction hash" } };
        const row = getTable("shop_purchases").find((p) => p.id === args.p_order_id);
        if (!row) return { data: null, error: { message: "Order not found" } };
        if (row.status === "confirmed") return { data: null, error: { message: "Order already confirmed" } };
        if (row.status !== "pending") return { data: null, error: { message: `Order is not eligible (status=${row.status})` } };
        if (row.legacy_manual) return { data: null, error: { message: "Legacy manual purchase cannot be auto-fulfilled" } };
        const nowIso = new Date().toISOString();
        if (row.expires_at && new Date(row.expires_at).getTime() < Date.now()) {
          row.status = "expired";
          row.payment_status = "expired";
          row.failure_reason = "Order expired before on-chain confirmation arrived.";
          row.updated_at = nowIso;
          return { data: null, error: { message: "Order expired" } };
        }
        if (row.expected_amount_nano != null && BigInt(String(args.p_amount_nano ?? 0)) < BigInt(String(row.expected_amount_nano))) {
          return { data: null, error: { message: "Received amount is below required order total" } };
        }
        const processed = getTable("ton_processed_transactions");
        if (processed.some((t) => t.chain_tx_hash === txHash)) {
          return { data: null, error: { code: "23505", message: "Duplicate processed transaction hash" } };
        }
        const user = getTable("users").find((u) => u.id === row.user_id);
        if (!user) return { data: null, error: { message: "Buyer account not found" } };

        processed.push(withDefaults("ton_processed_transactions", {
          chain_tx_hash: txHash,
          lt: args.p_chain_tx_lt ?? null,
          utime: args.p_chain_tx_utime ?? null,
          sender_address: args.p_sender_address ?? null,
          destination_address: args.p_destination_address ?? null,
          amount_nano: Number(args.p_amount_nano ?? 0),
          comment: args.p_comment ?? null,
          order_id: row.id,
          status: "matched",
          reason: args.p_note ?? "Verified on-chain and credited atomically",
          processed_at: nowIso,
        }));

        row.status = "confirmed";
        row.payment_status = "confirmed";
        row.verification_status = "verified";
        row.chain_tx_hash = txHash;
        row.chain_tx_lt = args.p_chain_tx_lt ?? null;
        row.chain_tx_utime = args.p_chain_tx_utime ?? null;
        row.sender_address = args.p_sender_address ?? null;
        row.destination_address = args.p_destination_address ?? null;
        row.verified_amount_ton = Number(args.p_verified_amount_ton ?? row.ton_paid);
        row.verification_note = args.p_note ?? "Automatically confirmed on TON";
        if (!row.detected_at) row.detected_at = nowIso;
        row.verified_at = nowIso;
        row.confirmed_at = nowIso;
        row.failure_reason = null;
        row.last_error = null;
        row.updated_at = nowIso;

        const granted = Number(row.nova_granted ?? 0);
        user.nova = Number(user.nova ?? 0) + granted;
        user.purchased_mining_power = Number(user.purchased_mining_power ?? 0) + granted;
        if (args.p_base_power != null) {
          user.base_mining_power = Math.max(Number(user.base_mining_power ?? 1000), Number(args.p_base_power));
        }
        user.mining_power = Number(user.base_mining_power ?? 1000) + Number(user.purchased_mining_power ?? 0) + Number(user.bonus_mining_power ?? 0);
        if (args.p_daily_rate != null) user.daily_rate = Number(args.p_daily_rate);
        return {
          data: [{
            user_id: row.user_id,
            tier_id: row.tier_id,
            payment_reference: row.payment_reference,
            nova_granted: granted,
            ton_paid: row.ton_paid,
            verified_amount_ton: row.verified_amount_ton,
            new_nova: user.nova,
            new_mining_power: user.mining_power,
            new_purchased_power: user.purchased_mining_power,
          }],
          error: null,
        };
      }
      if (fnName === "atomic_confirm_shop_purchase") {
        const row = getTable("shop_purchases").find((p) => p.id === args.p_purchase_id && p.status === "pending");
        if (!row) return { data: null, error: { message: "Purchase already processed or not found" } };
        const user = getTable("users").find((u) => u.id === row.user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        row.status = "confirmed";
        row.payment_status = "confirmed";
        row.verification_status = args.p_verification_status ?? row.verification_status;
        if (args.p_note !== null && args.p_note !== undefined) row.verification_note = args.p_note;
        row.confirmed_at = new Date().toISOString();
        row.updated_at = row.confirmed_at;
        row.processed_by = args.p_admin_id ?? null;
        const granted = Number(row.nova_granted ?? 0);
        user.nova = Number(user.nova ?? 0) + granted;
        user.purchased_mining_power = Number(user.purchased_mining_power ?? 0) + granted;
        if (args.p_base_power != null) {
          user.base_mining_power = Math.max(Number(user.base_mining_power ?? 1000), Number(args.p_base_power));
        }
        user.mining_power = Number(user.base_mining_power ?? 1000) + Number(user.purchased_mining_power ?? 0) + Number(user.bonus_mining_power ?? 0);
        if (args.p_daily_rate != null) user.daily_rate = Number(args.p_daily_rate);
        return {
          data: [{
            user_id: row.user_id,
            tier_id: row.tier_id,
            nova_granted: granted,
            ton_paid: row.ton_paid,
            new_nova: user.nova,
            new_mining_power: user.mining_power,
            new_purchased_power: user.purchased_mining_power,
          }],
          error: null,
        };
      }
      if (fnName === "atomic_reject_withdrawal_refund") {
        const row = getTable("withdrawals").find((w) => w.id === args.p_withdrawal_id && w.status === "pending");
        if (!row) return { data: null, error: { message: "Withdrawal already processed or not found" } };
        const user = getTable("users").find((u) => u.id === row.user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        row.status = "rejected";
        row.notes = args.p_notes ?? null;
        row.processed_at = new Date().toISOString();
        row.processed_by = args.p_admin_id ?? null;
        user.ton_balance = +(Number(user.ton_balance ?? 0) + Number(row.amount_ton ?? 0)).toFixed(9);
        return {
          data: [{ user_id: row.user_id, amount_ton: row.amount_ton, new_ton: user.ton_balance }],
          error: null,
        };
      }
      if (fnName === "atomic_adjust_user_balance") {
        const user = getTable("users").find((u) => u.id === args.p_user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        const asset = String(args.p_asset);
        const delta = Number(args.p_amount);
        let beforeVal = 0;
        let afterVal = 0;
        if (asset === "NOVA") {
          beforeVal = Number(user.nova ?? 0);
          afterVal = Math.round(beforeVal + delta);
          if (afterVal < 0) return { data: null, error: { message: "Adjustment would make NOVA balance negative" } };
          user.nova = afterVal;
          if (args.p_base_power != null) user.base_mining_power = Math.max(1000, Number(args.p_base_power));
          user.mining_power = Number(user.base_mining_power ?? 1000) + Number(user.purchased_mining_power ?? 0) + Number(user.bonus_mining_power ?? 0);
        } else if (asset === "HASHES") {
          beforeVal = Number(user.hashes ?? 0);
          afterVal = +(beforeVal + delta).toFixed(8);
          if (afterVal < 0) return { data: null, error: { message: "Adjustment would make HASHES balance negative" } };
          user.hashes = afterVal;
        } else if (asset === "TON") {
          beforeVal = Number(user.ton_balance ?? 0);
          afterVal = +(beforeVal + delta).toFixed(9);
          if (afterVal < 0) return { data: null, error: { message: "Adjustment would make TON balance negative" } };
          user.ton_balance = afterVal;
        } else {
          return { data: null, error: { message: "Unsupported asset" } };
        }
        return {
          data: [{
            before_val: beforeVal,
            after_val: afterVal,
            new_nova: user.nova,
            new_hashes: user.hashes,
            new_ton: user.ton_balance,
            new_mining_power: user.mining_power,
            new_base_power: user.base_mining_power,
            new_purchased_power: user.purchased_mining_power,
          }],
          error: null,
        };
      }
      if (fnName === "atomic_reward_ad_event") {
        const evt = getTable("ad_events").find((e) => e.id === args.p_event_id && e.status !== "rewarded");
        if (!evt) return { data: null, error: { message: "Ad event already rewarded or not found" } };
        const user = getTable("users").find((u) => u.id === evt.user_id);
        if (!user) return { data: null, error: { message: "User not found" } };
        evt.status = "rewarded";
        evt.completed_at = new Date().toISOString();
        const reward = Math.max(0, Number(evt.reward_nova ?? 0));
        user.nova = Number(user.nova ?? 0) + reward;
        return { data: [{ user_id: evt.user_id, reward_nova: reward, new_nova: user.nova }], error: null };
      }
      if (fnName === "admin_overview_aggregates") {
        const now = Date.now();
        const dayAgo = new Date(now - 86400_000).toISOString();
        const weekAgo = new Date(now - 7 * 86400_000).toISOString();
        const users = getTable("users");
        const sessions = getTable("mining_sessions");
        const withdrawals = getTable("withdrawals");
        const purchases = getTable("shop_purchases");
        const referrals = getTable("referrals");
        const ledger = getTable("ledger_transactions");
        const pendingW = withdrawals.filter((w) => w.status === "pending");
        const sentW = withdrawals.filter((w) => w.status === "sent");
        const confirmedP = purchases.filter((p) => p.status === "confirmed");
        return {
          data: {
            totalUsers: users.length,
            active24h: users.filter((u) => u.last_seen_at >= dayAgo).length,
            newToday: users.filter((u) => u.created_at >= dayAgo).length,
            newWeek: users.filter((u) => u.created_at >= weekAgo).length,
            suspendedCount: users.filter((u) => u.status && u.status !== "active").length,
            activeSessions: sessions.filter((s) => !s.claimed_at).length,
            claimedSessions: sessions.filter((s) => !!s.claimed_at).length,
            totalNovaIssued: ledger.filter((l) => l.asset === "NOVA" && Number(l.amount) > 0).reduce((s, l) => s + Number(l.amount), 0),
            pendingWithdrawalsCount: pendingW.length,
            pendingWithdrawalsTon: +pendingW.reduce((s, w) => s + Number(w.amount_ton ?? 0), 0).toFixed(4),
            completedWithdrawalsCount: sentW.length,
            completedWithdrawalsTon: +sentW.reduce((s, w) => s + Number(w.amount_ton ?? 0), 0).toFixed(4),
            totalReferrals: referrals.length,
            activeReferrals: referrals.filter((r) => r.status === "active" && !r.flagged_abuse).length,
            flaggedReferrals: referrals.filter((r) => Boolean(r.flagged_abuse)).length,
            confirmedDepositsTon: +confirmedP.reduce((s, p) => s + Number(p.ton_paid ?? 0), 0).toFixed(4),
            confirmedOrdersCount: confirmedP.length,
          },
          error: null,
        };
      }
      if (fnName === "admin_analytics_aggregates") {
        const users = getTable("users");
        const sessions = getTable("mining_sessions");
        const ledger = getTable("ledger_transactions");
        const byType: Record<string, { count: number; nova: number; ton: number }> = {};
        for (const l of ledger) {
          if (!byType[l.tx_type]) byType[l.tx_type] = { count: 0, nova: 0, ton: 0 };
          byType[l.tx_type].count += 1;
          if (l.asset === "NOVA") byType[l.tx_type].nova += Number(l.amount ?? 0);
          if (l.asset === "TON") byType[l.tx_type].ton += Number(l.amount ?? 0);
        }
        const dailySeries: Array<{ date: string; signups: number; claims: number }> = [];
        for (let i = 6; i >= 0; i--) {
          const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
          dailySeries.push({
            date: d,
            signups: users.filter((u) => String(u.created_at ?? "").startsWith(d)).length,
            claims: sessions.filter((s) => String(s.claimed_at ?? "").startsWith(d)).length,
          });
        }
        return {
          data: {
            dailySeries,
            ledgerByType: Object.entries(byType).map(([type, v]) => ({ type, ...v })),
          },
          error: null,
        };
      }
      return { data: null, error: { message: `RPC ${fnName} not implemented` } };
    },
  };
}

/**
 * Single authoritative server-side privileged Supabase client (service_role only).
 * Every API route, auth flow, referral job, bot handler, and admin mutation must
 * import `supabaseAdmin` from this module — never expose the service-role key to
 * frontend bundles.
 */
export const supabaseAdmin: any = isUsingMockDb
  ? createMockSupabase()
  : createClient(config.supabase.url, config.supabase.serviceRoleKey, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

export interface DbAccessCheck {
  ok: boolean;
  status: "initializing" | "ok" | "memory" | "denied" | "error";
  checkedTables: string[];
  failedTable?: string;
  code?: string;
  message?: string;
}

const CORE_PROBE_TABLES = ["users", "referrals", "mining_sessions", "ledger_transactions", "admin_users"];

export async function verifyDatabaseAccess(): Promise<DbAccessCheck> {
  if (isUsingMockDb) {
    return { ok: true, status: "memory", checkedTables: CORE_PROBE_TABLES };
  }
  for (const table of CORE_PROBE_TABLES) {
    try {
      const { error } = await supabaseAdmin.from(table).select("id", { head: true, count: "exact" });
      if (error) {
        const status = isPermissionDeniedError(error) ? "denied" : "error";
        return {
          ok: false,
          status,
          checkedTables: CORE_PROBE_TABLES,
          failedTable: table,
          code: error.code ? String(error.code) : undefined,
          message: String(error.message ?? "Database access failed"),
        };
      }
    } catch (err: any) {
      const status = isPermissionDeniedError(err) ? "denied" : "error";
      return {
        ok: false,
        status,
        checkedTables: CORE_PROBE_TABLES,
        failedTable: table,
        code: err?.code ? String(err.code) : undefined,
        message: String(err?.message ?? "Database access exception"),
      };
    }
  }
  return { ok: true, status: "ok", checkedTables: CORE_PROBE_TABLES };
}
