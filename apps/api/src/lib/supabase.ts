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
      if (copy.daily_rate === undefined) copy.daily_rate = 0.00036;
      if (copy.gift_claimed === undefined) copy.gift_claimed = false;
      if (!copy.status) copy.status = "active";
      if (copy.notifications_muted === undefined) copy.notifications_muted = false;
      if (copy.bot_blocked === undefined) copy.bot_blocked = false;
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
      if (!copy.created_at) copy.created_at = now;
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
          }
        : null;
    }
    return out;
  };

  const pkFor = (table: string) => {
    if (table === "app_config" || table === "idempotency_keys") return "key";
    return "id";
  };

  const checkUnique = (table: string, rows: Row[], item: Row): string | null => {
    if (table === "shop_purchases" && item.tx_hash) {
      if (rows.some((r) => r.tx_hash === item.tx_hash)) {
        return "Duplicate transaction hash";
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
  status: "ok" | "memory" | "denied" | "error";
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
