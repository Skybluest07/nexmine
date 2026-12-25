import { Router } from "express";
import { z } from "zod";
import { ADMIN_PERMISSIONS, MINING, miningPowerFromNova } from "@novamine/shared";
import { supabaseAdmin, isUsingMockDb } from "../lib/supabase.js";
import { config } from "../config.js";
import { getClientIp, hashPassword, signAdminJwt, timingSafeStringEqual, verifyPassword } from "../lib/security.js";
import { requireAdmin, requireOwner, requirePermission } from "../middleware/adminAuth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { getPlatformConfig, setPlatformConfigValues } from "../services/configService.js";
import { recordActivity, recordAdminAudit, recordLedger } from "../services/ledger.js";
import { getTonMonitorHealth, runTonPaymentSyncCycle } from "../services/tonMonitor.js";
import { inspectTonTransactionByHash, parseCanonicalTonAddress } from "../services/tonVerify.js";
import { broadcastTelegramMessage, getBot, syncTelegramWebhook } from "../bot/index.js";
import { updateReferralStatus } from "../cron/updateReferralStatus.js";
import { MESSAGE_TEMPLATES, createInAppNotification, notifyUser } from "../services/notifications.js";

export const adminRouter = Router();

const loginLimiter = rateLimit({ name: "admin-login", windowMs: 15 * 60 * 1000, max: 25 });

function getBootstrapSecret(): string {
  return (config.admin.bootstrapSecret || config.admin.envSecret || "").trim();
}

function parsePagination(req: any, defaultLimit = 100, maxLimit = 300) {
  const limitRaw = Number(req.query?.limit ?? defaultLimit);
  const offsetRaw = Number(req.query?.offset ?? 0);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(1, Math.floor(limitRaw)), maxLimit) : defaultLimit;
  const offset = Number.isFinite(offsetRaw) ? Math.max(0, Math.floor(offsetRaw)) : 0;
  return { limit, offset };
}

function isSafeHttpUrl(url: string | null | undefined): boolean {
  if (!url) return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

// ── 1. Auth Status, First-Run Owner Claim & Login ────────────────────────────
adminRouter.get("/auth/status", async (_req, res, next) => {
  try {
    const { count, error } = await supabaseAdmin
      .from("admin_users")
      .select("id", { count: "exact", head: true });
    if (error) return next(error);
    const initialized = (count ?? 0) > 0;
    const bootstrapConfigured = Boolean(getBootstrapSecret());
    res.json({
      initialized,
      bootstrapRequired: !initialized,
      bootstrapConfigured,
      envSecretConfigured: Boolean(config.admin.envSecret),
      usingMockDb: isUsingMockDb,
    });
  } catch (err) {
    next(err);
  }
});

const SetupBody = z.object({
  email: z.string().trim().email().max(120),
  displayName: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(128),
  bootstrapSecret: z.string().min(1).max(256).optional(),
});

adminRouter.post("/auth/setup", loginLimiter, async (req, res, next) => {
  try {
    const { count, error: countErr } = await supabaseAdmin
      .from("admin_users")
      .select("id", { count: "exact", head: true });
    if (countErr) throw countErr;
    if ((count ?? 0) > 0) {
      return res.status(409).json({ error: "Owner account has already been initialized." });
    }

    const expectedBootstrap = getBootstrapSecret();
    const suppliedBootstrap = String(
      req.body?.bootstrapSecret ??
        req.headers["x-admin-bootstrap-secret"] ??
        req.headers["x-bootstrap-secret"] ??
        ""
    ).trim();

    if (!expectedBootstrap) {
      if (config.isProd) {
        return res.status(503).json({
          error: "Owner setup is locked until ADMIN_BOOTSTRAP_SECRET (or ADMIN_SECRET) is configured on the API server.",
        });
      }
    } else if (!suppliedBootstrap || !timingSafeStringEqual(suppliedBootstrap, expectedBootstrap)) {
      return res.status(403).json({ error: "Invalid bootstrap secret." });
    }

    const { email, displayName, password } = SetupBody.parse(req.body);
    const normalizedEmail = email.toLowerCase();
    const { data: admin, error } = await supabaseAdmin
      .from("admin_users")
      .insert({
        email: normalizedEmail,
        display_name: displayName,
        password_hash: hashPassword(password),
        role: "owner",
        permissions: [...ADMIN_PERMISSIONS],
        active: true,
        last_login_at: new Date().toISOString(),
      })
      .select("id, email, display_name, role, permissions")
      .single();
    if (error) {
      if (error.code === "23505") {
        return res.status(409).json({ error: "Owner account has already been initialized." });
      }
      throw error;
    }

    const token = signAdminJwt({
      id: admin.id,
      email: admin.email,
      displayName: admin.display_name,
      role: admin.role,
      permissions: admin.permissions ?? [...ADMIN_PERMISSIONS],
    });

    await recordAdminAudit({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "owner_setup_completed",
      targetType: "admin_user",
      targetId: admin.id,
      ipAddress: getClientIp(req),
    });

    res.status(201).json({
      token,
      admin: {
        id: admin.id,
        email: admin.email,
        displayName: admin.display_name,
        role: admin.role,
        permissions: admin.permissions ?? [...ADMIN_PERMISSIONS],
      },
    });
  } catch (err) {
    next(err);
  }
});

const LoginBody = z.object({
  email: z.string().trim().optional(),
  password: z.string().min(1).max(256).optional(),
  secret: z.string().min(1).max(256).optional(),
});

async function handleLogin(req: any, res: any, next: any) {
  try {
    const parsed = LoginBody.parse(req.body);
    const ip = getClientIp(req);

    // Path A: Env ADMIN_SECRET login (timing-safe)
    const suppliedSecret = parsed.secret || (!parsed.email ? parsed.password : "");
    if (config.admin.envSecret && suppliedSecret && timingSafeStringEqual(suppliedSecret, config.admin.envSecret)) {
      const token = signAdminJwt({
        id: "env-owner",
        email: parsed.email || "owner@env",
        displayName: "Platform Owner",
        role: "owner",
        permissions: [...ADMIN_PERMISSIONS],
      });
      await recordAdminAudit({
        adminId: null,
        adminEmail: parsed.email || "owner@env",
        action: "admin_login_env_secret",
        ipAddress: ip,
      });
      return res.json({
        ok: true,
        token,
        admin: {
          id: "env-owner",
          email: parsed.email || "owner@env",
          displayName: "Platform Owner",
          role: "owner",
          permissions: [...ADMIN_PERMISSIONS],
        },
      });
    }

    // Path B: Email + Password login against admin_users (scrypt)
    if (!parsed.email || !parsed.password) {
      return res.status(401).json({ error: "Email and password are required." });
    }
    const email = parsed.email.toLowerCase();
    const { data: admin } = await supabaseAdmin
      .from("admin_users")
      .select("id, email, display_name, password_hash, role, permissions, active")
      .eq("email", email)
      .maybeSingle();

    if (!admin || !admin.active || !verifyPassword(parsed.password, admin.password_hash)) {
      await recordAdminAudit({
        adminEmail: email,
        action: "admin_login_failed",
        ipAddress: ip,
      });
      return res.status(401).json({ error: "Invalid administrator credentials." });
    }

    await supabaseAdmin
      .from("admin_users")
      .update({ last_login_at: new Date().toISOString() })
      .eq("id", admin.id);

    const permissions = Array.isArray(admin.permissions) ? admin.permissions : [...ADMIN_PERMISSIONS];
    const token = signAdminJwt({
      id: admin.id,
      email: admin.email,
      displayName: admin.display_name,
      role: admin.role,
      permissions,
    });

    await recordAdminAudit({
      adminId: admin.id,
      adminEmail: admin.email,
      action: "admin_login",
      ipAddress: ip,
    });

    res.json({
      ok: true,
      token,
      admin: {
        id: admin.id,
        email: admin.email,
        displayName: admin.display_name,
        role: admin.role,
        permissions,
      },
    });
  } catch (err) {
    next(err);
  }
}

adminRouter.post("/auth/login", loginLimiter, handleLogin);
adminRouter.post("/login", loginLimiter, handleLogin);

adminRouter.get("/auth/me", requireAdmin, (req: any, res) => {
  res.json({ admin: req.admin });
});

// ── 2. Overview & Analytics ──────────────────────────────────────────────────
adminRouter.get("/overview", requireAdmin, requirePermission("overview"), async (_req, res, next) => {
  try {
    const [aggRes, auditRes] = await Promise.all([
      supabaseAdmin.rpc("admin_overview_aggregates"),
      supabaseAdmin
        .from("admin_audit_logs")
        .select("id, admin_email, action, target_type, target_id, note, created_at")
        .order("created_at", { ascending: false })
        .limit(12),
    ]);
    if (aggRes.error) throw aggRes.error;
    const raw = aggRes.data ?? {};

    res.json({
      kpis: {
        totalUsers: Number(raw.totalUsers ?? 0),
        active24h: Number(raw.active24h ?? 0),
        newToday: Number(raw.newToday ?? 0),
        newWeek: Number(raw.newWeek ?? 0),
        suspendedCount: Number(raw.suspendedCount ?? 0),
        activeSessions: Number(raw.activeSessions ?? 0),
        claimedSessions: Number(raw.claimedSessions ?? 0),
        totalNovaIssued: Number(raw.totalNovaIssued ?? 0),
        pendingWithdrawalsCount: Number(raw.pendingWithdrawalsCount ?? 0),
        pendingWithdrawalsTon: +Number(raw.pendingWithdrawalsTon ?? 0).toFixed(4),
        completedWithdrawalsCount: Number(raw.completedWithdrawalsCount ?? 0),
        completedWithdrawalsTon: +Number(raw.completedWithdrawalsTon ?? 0).toFixed(4),
        totalReferrals: Number(raw.totalReferrals ?? 0),
        activeReferrals: Number(raw.activeReferrals ?? 0),
        flaggedReferrals: Number(raw.flaggedReferrals ?? 0),
        confirmedDepositsTon: +Number(raw.confirmedDepositsTon ?? 0).toFixed(4),
        confirmedOrdersCount: Number(raw.confirmedOrdersCount ?? 0),
      },
      systemHealth: {
        database: isUsingMockDb ? "in_memory_stub" : "supabase_connected",
        telegramBot: getBot() ? "active" : "unconfigured",
        tonVerification: config.ton.walletAddress ? "configured" : "unconfigured",
        uptimeSeconds: Math.floor(process.uptime()),
      },
      recentAudit: auditRes.data ?? [],
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/analytics", requireAdmin, requirePermission("analytics"), async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.rpc("admin_analytics_aggregates");
    if (error) throw error;
    res.json({
      dailySeries: Array.isArray(data?.dailySeries) ? data.dailySeries : [],
      ledgerByType: Array.isArray(data?.ledgerByType) ? data.ledgerByType : [],
    });
  } catch (err) {
    next(err);
  }
});

// ── 3. User Management ───────────────────────────────────────────────────────
adminRouter.get("/users", requireAdmin, requirePermission("users"), async (req, res, next) => {
  try {
    const q = String(req.query.q ?? "").trim().toLowerCase();
    const status = String(req.query.status ?? "").trim();
    const { limit, offset } = parsePagination(req, 200, 500);

    let query = supabaseAdmin
      .from("users")
      .select("id, telegram_id, username, first_name, last_name, nova, hashes, ton_balance, mining_power, base_mining_power, purchased_mining_power, bonus_mining_power, status, restriction_reason, internal_notes, created_at, last_seen_at")
      .order("last_seen_at", { ascending: false })
      .range(offset, offset + limit - 1);

    if (status && ["active", "suspended", "banned"].includes(status)) {
      query = query.eq("status", status);
    }

    const { data, error } = await query;
    if (error) throw error;

    const filtered = q
      ? (data ?? []).filter((u: any) =>
          String(u.username ?? "").toLowerCase().includes(q) ||
          String(u.first_name ?? "").toLowerCase().includes(q) ||
          String(u.telegram_id ?? "").includes(q) ||
          String(u.id ?? "").toLowerCase().includes(q)
        )
      : data ?? [];

    res.json({ users: filtered, pagination: { limit, offset } });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/users/:id", requireAdmin, requirePermission("users"), async (req, res, next) => {
  try {
    const { id } = req.params;
    const [userRes, ledgerRes, withdrawalsRes, purchasesRes, referralsRes, sessionsRes] = await Promise.all([
      supabaseAdmin.from("users").select("*").eq("id", id).maybeSingle(),
      supabaseAdmin.from("ledger_transactions").select("*").eq("user_id", id).order("created_at", { ascending: false }).limit(50),
      supabaseAdmin.from("withdrawals").select("*").eq("user_id", id).order("requested_at", { ascending: false }).limit(30),
      supabaseAdmin.from("shop_purchases").select("*").eq("user_id", id).order("created_at", { ascending: false }).limit(30),
      supabaseAdmin.from("referrals").select("id, status, active_days_this_month, created_at, referred:referred_id ( id, username, first_name )").eq("referrer_id", id),
      supabaseAdmin.from("mining_sessions").select("*").eq("user_id", id).order("started_at", { ascending: false }).limit(20),
    ]);
    if (!userRes.data) return res.status(404).json({ error: "User not found" });

    res.json({
      user: userRes.data,
      ledger: ledgerRes.data ?? [],
      withdrawals: withdrawalsRes.data ?? [],
      purchases: purchasesRes.data ?? [],
      referrals: referralsRes.data ?? [],
      sessions: sessionsRes.data ?? [],
    });
  } catch (err) {
    next(err);
  }
});

const StatusBody = z.object({
  status: z.enum(["active", "suspended", "banned"]),
  reason: z.string().max(400).optional(),
});

adminRouter.patch("/users/:id/status", requireAdmin, requirePermission("users"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { status, reason } = StatusBody.parse(req.body);
    const { data: before } = await supabaseAdmin.from("users").select("status, restriction_reason").eq("id", id).maybeSingle();
    if (!before) return res.status(404).json({ error: "User not found" });

    await supabaseAdmin
      .from("users")
      .update({ status, restriction_reason: status === "active" ? null : reason ?? null })
      .eq("id", id);

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: `user_status_${status}`,
      targetType: "user",
      targetId: id,
      beforeState: before,
      afterState: { status, reason: reason ?? null },
      note: reason,
      ipAddress: getClientIp(req),
    });

    const tmpl = MESSAGE_TEMPLATES.accountWarning(status, reason);
    notifyUser({
      userId: id,
      category: "warning",
      title: tmpl.title,
      body: tmpl.body,
      metadata: { status, reason: reason ?? null },
    }).catch(() => {});

    res.json({ ok: true, status });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/users/:id/notes", requireAdmin, requirePermission("users"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const notes = String(req.body?.notes ?? "").slice(0, 2000);
    await supabaseAdmin.from("users").update({ internal_notes: notes }).eq("id", id);
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "user_notes_updated",
      targetType: "user",
      targetId: id,
      note: notes.slice(0, 120),
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

const AdjustBody = z.object({
  asset: z.enum(["NOVA", "HASHES", "TON"]),
  amount: z.number().finite().refine((v) => v !== 0, "Amount cannot be zero"),
  reason: z.string().trim().min(3).max(300),
});

// Audited atomic balance adjustment — always creates an immutable ledger record + audit log
// Preserves purchased_mining_power and bonus_mining_power when adjusting NOVA.
adminRouter.post("/users/:id/adjust-balance", requireAdmin, requirePermission("users"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { asset, amount, reason } = AdjustBody.parse(req.body);

    const { data: user } = await supabaseAdmin
      .from("users")
      .select("id, nova, hashes, ton_balance, base_mining_power, purchased_mining_power, bonus_mining_power")
      .eq("id", id)
      .maybeSingle();
    if (!user) return res.status(404).json({ error: "User not found" });

    const estimatedNova = Math.max(0, Math.round(Number(user.nova ?? 0) + amount));
    const basePower = asset === "NOVA" ? Math.max(1000, miningPowerFromNova(estimatedNova)) : null;

    const { data: rpcRes, error: rpcErr } = await supabaseAdmin.rpc("atomic_adjust_user_balance", {
      p_user_id: id,
      p_asset: asset,
      p_amount: amount,
      p_base_power: basePower,
    });
    if (rpcErr || !rpcRes || !rpcRes[0]) {
      return res.status(400).json({ error: rpcErr?.message ?? "Adjustment failed" });
    }

    const r = rpcRes[0];
    const beforeVal = Number(r.before_val);
    const nextVal = Number(r.after_val);

    await recordLedger({
      userId: id,
      asset,
      amount,
      balanceAfter: nextVal,
      txType: "admin_adjustment",
      description: reason,
      actorAdminId: req.admin.sub === "env-owner" ? undefined : req.admin.sub,
      metadata: { beforeVal, afterVal: nextVal, adminEmail: req.admin.email },
    });

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "balance_adjusted",
      targetType: "user",
      targetId: id,
      beforeState: { [asset.toLowerCase()]: beforeVal },
      afterState: { [asset.toLowerCase()]: nextVal, asset, delta: amount },
      note: reason,
      ipAddress: getClientIp(req),
    });

    res.json({
      ok: true,
      user: {
        id,
        nova: Number(r.new_nova),
        hashes: Number(r.new_hashes),
        ton_balance: Number(r.new_ton),
        mining_power: Number(r.new_mining_power),
        base_mining_power: Number(r.new_base_power),
        purchased_mining_power: Number(r.new_purchased_power),
      },
    });
  } catch (err) {
    next(err);
  }
});

// ── 4. Mining Management ─────────────────────────────────────────────────────
adminRouter.get("/mining", requireAdmin, requirePermission("mining"), async (req, res, next) => {
  try {
    const { limit, offset } = parsePagination(req, 100, 300);
    const [sessionsRes, cfg] = await Promise.all([
      supabaseAdmin
        .from("mining_sessions")
        .select("*")
        .order("started_at", { ascending: false })
        .range(offset, offset + limit - 1),
      getPlatformConfig(),
    ]);
    const sessions = sessionsRes.data ?? [];
    const userIds = [...new Set(sessions.map((s: any) => s.user_id))];
    const userMap: Record<string, any> = {};
    if (userIds.length) {
      const { data: users } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, telegram_id, mining_power")
        .in("id", userIds);
      (users ?? []).forEach((u: any) => { userMap[u.id] = u; });
    }
    res.json({
      config: {
        mining_enabled: cfg.mining_enabled !== false,
        mining_session_hours: Number(cfg.mining_session_hours ?? 24),
        mining_nova_per_claim: Number(cfg.mining_nova_per_claim ?? 1300),
        mining_base_rate_multiplier: Number(cfg.mining_base_rate_multiplier ?? 1),
      },
      activeCount: sessions.filter((s: any) => !s.claimed_at).length,
      sessions: sessions.map((s: any) => ({ ...s, user: userMap[s.user_id] ?? null })),
      pagination: { limit, offset },
    });
  } catch (err) {
    next(err);
  }
});

// ── 5. Referrals Management ──────────────────────────────────────────────────
adminRouter.get("/referrals", requireAdmin, requirePermission("referrals"), async (req, res, next) => {
  try {
    const { limit, offset } = parsePagination(req, 200, 500);
    const [refsRes, cfg] = await Promise.all([
      supabaseAdmin
        .from("referrals")
        .select("id, referrer_id, referred_id, status, active_days_this_month, nova_earned, ton_earned, flagged_abuse, created_at, referred:referred_id ( id, username, first_name, telegram_id )")
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1),
      getPlatformConfig(),
    ]);
    const rows = refsRes.data ?? [];
    const referrerIds = [...new Set(rows.map((r: any) => r.referrer_id))];
    const referrerMap: Record<string, any> = {};
    if (referrerIds.length) {
      const { data: users } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, telegram_id")
        .in("id", referrerIds);
      (users ?? []).forEach((u: any) => { referrerMap[u.id] = u; });
    }
    res.json({
      config: {
        referral_ton: Number(cfg.referral_ton ?? 0.005),
        referral_nova: Number(cfg.referral_nova ?? 0),
        referral_active_days_required: Number(cfg.referral_active_days_required ?? 10),
        withdraw_required_refs: Number(cfg.withdraw_required_refs ?? 5),
      },
      referrals: rows.map((r: any) => ({ ...r, referrer: referrerMap[r.referrer_id] ?? null })),
      pagination: { limit, offset },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/referrals/:id/flag", requireAdmin, requirePermission("referrals"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const flagged = Boolean(req.body?.flagged);
    await supabaseAdmin.from("referrals").update({ flagged_abuse: flagged }).eq("id", id);
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: flagged ? "referral_flagged_abuse" : "referral_unflagged",
      targetType: "referral",
      targetId: id,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, flagged });
  } catch (err) {
    next(err);
  }
});

// ── 6. Withdrawals ───────────────────────────────────────────────────────────
adminRouter.get("/withdrawals", requireAdmin, requirePermission("withdrawals"), async (req, res, next) => {
  try {
    const status = String(req.query.status ?? "").trim();
    const { limit, offset } = parsePagination(req, 200, 500);
    let q = supabaseAdmin
      .from("withdrawals")
      .select("id, user_id, amount_ton, wallet_address, status, tx_hash, requested_at, processed_at, notes")
      .order("requested_at", { ascending: false })
      .range(offset, offset + limit - 1);
    if (status) q = q.eq("status", status);

    const { data, error } = await q;
    if (error) throw error;
    const ids = [...new Set((data ?? []).map((r: any) => r.user_id))];
    const userMap: Record<string, any> = {};
    if (ids.length) {
      const { data: users } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, telegram_id, status")
        .in("id", ids);
      (users ?? []).forEach((u: any) => { userMap[u.id] = u; });
    }
    res.json({ withdrawals: data ?? [], userMap, pagination: { limit, offset } });
  } catch (err) {
    next(err);
  }
});

const WithdrawalActionBody = z.object({
  action: z.enum(["approve", "reject"]),
  txHash: z.string().trim().max(256).optional(),
  notes: z.string().trim().max(500).optional(),
});

adminRouter.patch("/withdrawals/:id", requireAdmin, requirePermission("withdrawals"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { action, txHash, notes } = WithdrawalActionBody.parse(req.body ?? {});
    const adminId = req.admin.sub === "env-owner" ? null : req.admin.sub;

    const { data: row } = await supabaseAdmin
      .from("withdrawals")
      .select("id, user_id, amount_ton, status")
      .eq("id", id)
      .maybeSingle();

    if (!row) return res.status(404).json({ error: "Withdrawal not found" });
    if (row.status !== "pending") {
      return res.status(409).json({ error: `Already processed (status: ${row.status})` });
    }

    if (action === "approve") {
      const { data: updated, error: updErr } = await supabaseAdmin
        .from("withdrawals")
        .update({
          status: "sent",
          tx_hash: txHash || null,
          notes: notes ?? null,
          processed_at: new Date().toISOString(),
          processed_by: adminId,
        })
        .eq("id", id)
        .eq("status", "pending")
        .select("id")
        .maybeSingle();
      if (updErr) throw updErr;
      if (!updated) return res.status(409).json({ error: "Withdrawal already processed" });
    } else {
      const { data: refundRes, error: refundErr } = await supabaseAdmin.rpc("atomic_reject_withdrawal_refund", {
        p_withdrawal_id: id,
        p_admin_id: adminId,
        p_notes: notes ?? null,
      });
      if (refundErr || !refundRes || !refundRes[0]) {
        return res.status(409).json({ error: refundErr?.message ?? "Withdrawal already processed" });
      }
      await recordLedger({
        userId: row.user_id,
        asset: "TON",
        amount: Number(refundRes[0].amount_ton ?? row.amount_ton),
        balanceAfter: Number(refundRes[0].new_ton),
        txType: "withdraw_refund",
        referenceType: "withdrawal",
        referenceId: id,
        idempotencyKey: `withdraw_refund:${id}`,
        description: notes || "Withdrawal rejected and refunded",
        actorAdminId: adminId ?? undefined,
      });
    }

    await recordAdminAudit({
      adminId,
      adminEmail: req.admin.email,
      action: `withdrawal_${action}`,
      targetType: "withdrawal",
      targetId: id,
      beforeState: { status: "pending", amountTon: row.amount_ton },
      afterState: { status: action === "approve" ? "sent" : "rejected", txHash: txHash ?? null },
      note: notes,
      ipAddress: getClientIp(req),
    });

    const wdTmpl =
      action === "approve"
        ? MESSAGE_TEMPLATES.withdrawalConfirmed(Number(row.amount_ton), txHash)
        : MESSAGE_TEMPLATES.withdrawalRejected(Number(row.amount_ton), notes);
    notifyUser({
      userId: row.user_id,
      category: "payment",
      title: wdTmpl.title,
      body: wdTmpl.body,
      metadata: { withdrawalId: id, action, amountTon: Number(row.amount_ton), txHash: txHash ?? null },
      dedupeKey: `wd_${action}:${id}`,
    }).catch(() => {});

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── 7. TON & Payments (Automatic On-Chain Monitoring + Audited Recovery) ─────
adminRouter.get("/ton-monitor/status", requireAdmin, requirePermission("payments"), async (_req, res, next) => {
  try {
    const [health, { data: recentTx }] = await Promise.all([
      getTonMonitorHealth(),
      supabaseAdmin
        .from("ton_processed_transactions")
        .select("chain_tx_hash, order_id, status, reason, amount_nano, sender_address, destination_address, processed_at")
        .order("processed_at", { ascending: false })
        .limit(20),
    ]);
    res.json({ health, recentTransactions: recentTx ?? [] });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/ton-monitor/sync", requireAdmin, requirePermission("payments"), async (req: any, res, next) => {
  try {
    const result = await runTonPaymentSyncCycle({ ignoreBackoff: true });
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "ton_monitor_manual_sync",
      targetType: "ton_sync_state",
      targetId: "primary",
      afterState: {
        ok: result.ok,
        scanned: result.scanned,
        confirmed: result.confirmed,
        rejected: result.rejected,
        unmatched: result.unmatched,
      },
      ipAddress: getClientIp(req),
    });
    const health = await getTonMonitorHealth();
    res.json({ result, health });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/purchases", requireAdmin, requirePermission("payments"), async (req, res, next) => {
  try {
    const { limit, offset } = parsePagination(req, 200, 500);
    const [purchasesRes, monitorHealth] = await Promise.all([
      supabaseAdmin
        .from("shop_purchases")
        .select("*")
        .order("created_at", { ascending: false })
        .range(offset, offset + limit - 1),
      getTonMonitorHealth(),
    ]);
    if (purchasesRes.error) throw purchasesRes.error;
    const data = purchasesRes.data ?? [];
    const ids = [...new Set(data.map((r: any) => r.user_id))];
    const userMap: Record<string, any> = {};
    if (ids.length) {
      const { data: users } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, telegram_id, nova, mining_power, purchased_mining_power")
        .in("id", ids);
      (users ?? []).forEach((u: any) => { userMap[u.id] = u; });
    }
    res.json({
      purchases: data,
      userMap,
      tonWalletAddress: config.ton.walletAddress ?? "",
      tonVerificationConfigured: Boolean(config.ton.walletAddress && parseCanonicalTonAddress(config.ton.walletAddress)),
      monitorHealth,
      pagination: { limit, offset },
    });
  } catch (err) {
    next(err);
  }
});

/** Runs the automatic monitor cycle and returns the latest order state (never blindly credits). */
adminRouter.post("/purchases/:id/recheck", requireAdmin, requirePermission("payments"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { data: row } = await supabaseAdmin.from("shop_purchases").select("*").eq("id", id).maybeSingle();
    if (!row) return res.status(404).json({ error: "Purchase not found" });

    let diagnostic: any = null;
    if (row.legacy_manual && row.tx_hash) {
      diagnostic = await inspectTonTransactionByHash({
        txHash: row.tx_hash,
        expectedAmountTon: Number(row.ton_paid),
        expectedReference: row.payment_reference ?? null,
      });
    } else {
      diagnostic = await runTonPaymentSyncCycle({ ignoreBackoff: true });
    }

    const { data: fresh } = await supabaseAdmin.from("shop_purchases").select("*").eq("id", id).maybeSingle();

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "payment_recheck",
      targetType: "shop_purchase",
      targetId: id,
      afterState: { status: fresh?.status, paymentStatus: fresh?.payment_status },
      note: "Triggered read-only / automatic TON recheck",
      ipAddress: getClientIp(req),
    });

    res.json({ purchase: fresh ?? row, diagnostic });
  } catch (err) {
    next(err);
  }
});

const RecoveryActionBody = z.object({
  action: z.enum(["mark_rejected", "mark_expired"]),
  reason: z.string().trim().min(10, "Audit reason must be at least 10 characters").max(500),
});

/**
 * Owner-only exceptional recovery action.
 * Intentionally provides NO blind credit/approve bypass so all reward grants must
 * originate from verified on-chain transactions via the automatic atomic fulfiller.
 */
adminRouter.post(
  "/purchases/:id/recovery",
  requireAdmin,
  requireOwner,
  requirePermission("payments"),
  async (req: any, res, next) => {
    try {
      const { id } = req.params;
      const { action, reason } = RecoveryActionBody.parse(req.body ?? {});
      const adminId = req.admin.sub === "env-owner" ? null : req.admin.sub;

      const { data: row } = await supabaseAdmin.from("shop_purchases").select("*").eq("id", id).maybeSingle();
      if (!row) return res.status(404).json({ error: "Purchase not found" });
      if (row.status === "confirmed") {
        return res.status(409).json({ error: "Confirmed orders cannot be modified via recovery." });
      }
      if (row.status !== "pending") {
        return res.status(409).json({ error: `Order is already closed (status=${row.status}).` });
      }

      const nextStatus = action === "mark_expired" ? "expired" : "rejected";
      const nextPaymentStatus = action === "mark_expired" ? "expired" : "failed";
      const nowIso = new Date().toISOString();

      const { data: updated, error: updErr } = await supabaseAdmin
        .from("shop_purchases")
        .update({
          status: nextStatus,
          payment_status: nextPaymentStatus,
          failure_reason: reason,
          verification_note: reason,
          processed_by: adminId,
          updated_at: nowIso,
        })
        .eq("id", id)
        .eq("status", "pending")
        .select("*")
        .maybeSingle();

      if (updErr) throw updErr;
      if (!updated) return res.status(409).json({ error: "Order was already processed." });

      await recordAdminAudit({
        adminId,
        adminEmail: req.admin.email,
        action: `purchase_recovery_${action}`,
        targetType: "shop_purchase",
        targetId: id,
        beforeState: { status: row.status, paymentStatus: row.payment_status },
        afterState: { status: nextStatus, paymentStatus: nextPaymentStatus },
        note: reason,
        ipAddress: getClientIp(req),
      });

      const pTmpl = MESSAGE_TEMPLATES.shopPurchaseRejected(row.tier_id, reason);
      notifyUser({
        userId: row.user_id,
        category: "payment",
        title: pTmpl.title,
        body: pTmpl.body,
        metadata: { purchaseId: id, action, tierId: row.tier_id },
        dedupeKey: `purchase_recovery_${action}:${id}`,
      }).catch(() => {});

      res.json({ ok: true, purchase: updated });
    } catch (err) {
      next(err);
    }
  }
);

/** Legacy manual approval endpoint retired to prevent unverified credits. */
adminRouter.patch("/purchases/:id", requireAdmin, requirePermission("payments"), async (_req, res) => {
  return res.status(410).json({
    error: "Routine manual payment confirmation has been replaced by automatic TON verification. Use /ton-monitor/sync or owner-audited /purchases/:id/recovery for closing unmatched orders.",
  });
});

adminRouter.post("/purchases/:id/verify", requireAdmin, requirePermission("payments"), async (_req, res) => {
  return res.status(410).json({
    error: "Use POST /api/admin/purchases/:id/recheck or POST /api/admin/ton-monitor/sync.",
  });
});

// ── 8. Shop Tiers & Tasks ────────────────────────────────────────────────────
const ShopTierSchema = z.object({
  id: z.string().trim().min(1).max(60).regex(/^[a-zA-Z0-9_-]+$/),
  label: z.string().trim().min(1).max(80),
  novaPower: z.number().positive().finite().optional(),
  nova_power: z.number().positive().finite().optional(),
  priceTon: z.number().positive().finite().optional(),
  price_ton: z.number().positive().finite().optional(),
  dailyTon: z.number().min(0).finite().optional(),
  daily_ton: z.number().min(0).finite().optional(),
  monthTon: z.number().min(0).finite().optional(),
  month_ton: z.number().min(0).finite().optional(),
  hot: z.boolean().optional(),
  active: z.boolean().optional(),
});

adminRouter.get("/shop-tiers", requireAdmin, requirePermission("shop"), async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("shop_tiers")
      .select("*")
      .order("price_ton", { ascending: true });
    if (error) throw error;
    res.json({ tiers: data ?? [] });
  } catch (err) {
    next(err);
  }
});

adminRouter.put("/shop-tiers", requireAdmin, requirePermission("shop"), async (req: any, res, next) => {
  try {
    const parsed = z.object({ tiers: z.array(ShopTierSchema).min(1).max(50) }).parse(req.body);
    const rows = parsed.tiers.map((t, i) => {
      const novaPower = Number(t.novaPower ?? t.nova_power);
      const priceTon = Number(t.priceTon ?? t.price_ton);
      if (!(novaPower > 0) || !(priceTon > 0)) {
        throw Object.assign(new Error(`Invalid power or price for tier ${t.id}`), { status: 400 });
      }
      return {
        id: t.id,
        label: t.label,
        nova_power: Math.round(novaPower),
        price_ton: priceTon,
        daily_ton: Number(t.dailyTon ?? t.daily_ton ?? 0),
        month_ton: Number(t.monthTon ?? t.month_ton ?? 0),
        hot: Boolean(t.hot),
        active: t.active !== false,
        sort_order: i + 1,
      };
    });
    const { error } = await supabaseAdmin.from("shop_tiers").upsert(rows);
    if (error) throw error;
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "shop_tiers_updated",
      afterState: { count: rows.length },
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/tasks", requireAdmin, requirePermission("rewards"), async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin.from("tasks").select("*").order("sort_order", { ascending: true });
    if (error) throw error;
    res.json({ tasks: data ?? [] });
  } catch (err) {
    next(err);
  }
});

const TaskSchema = z.object({
  id: z.string().trim().max(80).optional(),
  label: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  reward: z.number().min(0).max(1_000_000).finite(),
  action: z.string().trim().min(1).max(30).default("Claim"),
  url: z.string().trim().max(500).nullable().optional(),
  category: z.string().trim().min(1).max(40).default("community"),
  verify_chat_id: z.string().trim().max(100).nullable().optional(),
  active: z.boolean().optional(),
});

adminRouter.post("/tasks", requireAdmin, requirePermission("rewards"), async (req: any, res, next) => {
  try {
    const parsed = TaskSchema.parse(req.body ?? {});
    if (parsed.url && !isSafeHttpUrl(parsed.url)) {
      return res.status(400).json({ error: "Task URL must start with http:// or https://" });
    }
    const id = String(parsed.id || `task_${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_");
    const row = {
      id,
      label: parsed.label,
      description: parsed.description ?? "",
      reward: Math.round(parsed.reward),
      action: parsed.action,
      url: parsed.url || null,
      category: parsed.category,
      verify_chat_id: parsed.verify_chat_id || null,
      active: parsed.active !== false,
    };
    const { data, error } = await supabaseAdmin.from("tasks").upsert(row).select("*").single();
    if (error) throw error;
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "task_saved",
      targetType: "task",
      targetId: id,
      afterState: row,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true, task: data });
  } catch (err) {
    next(err);
  }
});

// ── 9. Announcements & Broadcasts ────────────────────────────────────────────
adminRouter.get("/announcements", requireAdmin, requirePermission("announcements"), async (_req, res, next) => {
  try {
    const { data } = await supabaseAdmin
      .from("announcements")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);
    res.json({ announcements: data ?? [], botActive: Boolean(getBot()) });
  } catch (err) {
    next(err);
  }
});

const AnnouncementBody = z.object({
  title: z.string().trim().min(2).max(120),
  body: z.string().trim().min(4).max(2000),
  audience: z.enum(["all", "active_miners", "high_power", "new_users"]).default("all"),
  channel: z.enum(["in_app", "telegram", "both"]).default("both"),
  pinned: z.boolean().default(false),
  sendNow: z.boolean().default(true),
});

adminRouter.post("/announcements", requireAdmin, requirePermission("announcements"), async (req: any, res, next) => {
  try {
    const input = AnnouncementBody.parse(req.body);
    const needsTelegram = input.sendNow && (input.channel === "telegram" || input.channel === "both");
    const initialStatus = input.sendNow ? (needsTelegram ? "sending" : "sent") : "draft";

    const { data: created, error } = await supabaseAdmin
      .from("announcements")
      .insert({
        title: input.title,
        body: input.body,
        audience: input.audience,
        channel: input.channel,
        pinned: input.pinned,
        status: initialStatus,
        sent_at: initialStatus === "sent" ? new Date().toISOString() : null,
        created_by: req.admin.sub === "env-owner" ? null : req.admin.sub,
      })
      .select("*")
      .single();
    if (error) throw error;

    const botActive = Boolean(getBot());
    const wantsInApp = input.sendNow && (input.channel === "in_app" || input.channel === "both");
    if (needsTelegram || wantsInApp) {
      const announcementId = created.id;
      setImmediate(async () => {
        try {
          const { data: users } = await supabaseAdmin
            .from("users")
            .select(
              "id, telegram_id, mining_power, created_at, last_seen_at, bot_blocked, bot_deactivated, notifications_muted, notify_announcements"
            )
            .eq("status", "active");
          const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
          const targets = (users ?? []).filter((u: any) => {
            if (u.notifications_muted || u.notify_announcements === false) return false;
            if (input.audience === "active_miners") return u.last_seen_at >= weekAgo;
            if (input.audience === "high_power") return Number(u.mining_power ?? 0) >= 10_000;
            if (input.audience === "new_users") return u.created_at >= weekAgo;
            return true;
          });

          if (wantsInApp) {
            for (const u of targets) {
              await createInAppNotification({
                userId: u.id,
                category: "announcement",
                title: input.title,
                body: input.body,
                metadata: { announcementId, pinned: input.pinned },
                dedupeKey: `ann:${announcementId}:${u.id}`,
              });
            }
          }

          if (needsTelegram) {
            const delivery = await broadcastTelegramMessage({
              announcementId,
              title: input.title,
              body: input.body,
              users: targets,
            });
            await supabaseAdmin
              .from("announcements")
              .update({
                status: "sent",
                sent_count: delivery.sentCount,
                failed_count: delivery.failedCount,
                blocked_count: delivery.blockedCount,
                sent_at: new Date().toISOString(),
              })
              .eq("id", announcementId);
          }
        } catch (err: any) {
          console.error("[admin] async broadcast failed:", err?.message ?? err);
          if (needsTelegram) {
            await supabaseAdmin
              .from("announcements")
              .update({ status: "failed" })
              .eq("id", announcementId);
          }
        }
      });
    }

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: input.sendNow ? "announcement_published" : "announcement_drafted",
      targetType: "announcement",
      targetId: created.id,
      afterState: { title: input.title, audience: input.audience, channel: input.channel, status: initialStatus },
      ipAddress: getClientIp(req),
    });

    res.status(needsTelegram ? 202 : 200).json({
      ok: true,
      announcement: created,
      delivery: { queued: needsTelegram, botActive },
    });
  } catch (err) {
    next(err);
  }
});

// ── 10. Admin Accounts, Permissions & Audit Logs ─────────────────────────────
adminRouter.get("/admins", requireAdmin, requirePermission("admins"), async (_req, res, next) => {
  try {
    const { data } = await supabaseAdmin
      .from("admin_users")
      .select("id, email, display_name, role, permissions, active, last_login_at, created_at")
      .order("created_at", { ascending: true });
    res.json({ admins: data ?? [], availablePermissions: ADMIN_PERMISSIONS });
  } catch (err) {
    next(err);
  }
});

const CreateAdminBody = z.object({
  email: z.string().trim().email(),
  displayName: z.string().trim().min(2).max(80),
  password: z.string().min(8).max(128),
  role: z.enum(["admin", "moderator"]).default("admin"),
  permissions: z.array(z.string()).default(["overview", "users", "withdrawals"]),
});

adminRouter.post("/admins", requireAdmin, requireOwner, async (req: any, res, next) => {
  try {
    const input = CreateAdminBody.parse(req.body);
    const { data, error } = await supabaseAdmin
      .from("admin_users")
      .insert({
        email: input.email.toLowerCase(),
        display_name: input.displayName,
        password_hash: hashPassword(input.password),
        role: input.role,
        permissions: input.permissions.filter((p) => ADMIN_PERMISSIONS.includes(p)),
        active: true,
      })
      .select("id, email, display_name, role, permissions, active, created_at")
      .single();
    if (error) {
      if (error.code === "23505") return res.status(409).json({ error: "An admin with that email already exists." });
      throw error;
    }
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "admin_created",
      targetType: "admin_user",
      targetId: data.id,
      afterState: { email: data.email, role: data.role, permissions: data.permissions },
      ipAddress: getClientIp(req),
    });
    res.status(201).json({ ok: true, admin: data });
  } catch (err) {
    next(err);
  }
});

const UpdateAdminBody = z.object({
  active: z.boolean().optional(),
  permissions: z.array(z.string()).optional(),
});

adminRouter.patch("/admins/:id", requireAdmin, requireOwner, async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const input = UpdateAdminBody.parse(req.body ?? {});
    const { data: target } = await supabaseAdmin
      .from("admin_users")
      .select("id, role, active")
      .eq("id", id)
      .maybeSingle();
    if (!target) return res.status(404).json({ error: "Admin account not found." });

    if (input.active === false) {
      if (id === req.admin.sub) {
        return res.status(400).json({ error: "You cannot deactivate your own owner account." });
      }
      if (target.role === "owner" && target.active) {
        const { count: ownerCount } = await supabaseAdmin
          .from("admin_users")
          .select("id", { count: "exact", head: true })
          .eq("role", "owner")
          .eq("active", true);
        if ((ownerCount ?? 0) <= 1) {
          return res.status(400).json({ error: "Cannot deactivate the last active owner account." });
        }
      }
    }

    const patch: Record<string, any> = {};
    if (typeof input.active === "boolean") patch.active = input.active;
    if (Array.isArray(input.permissions)) {
      patch.permissions = input.permissions.filter((p: string) => ADMIN_PERMISSIONS.includes(p));
    }
    const { error } = await supabaseAdmin.from("admin_users").update(patch).eq("id", id);
    if (error) throw error;
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "admin_updated",
      targetType: "admin_user",
      targetId: id,
      afterState: patch,
      ipAddress: getClientIp(req),
    });
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

adminRouter.get("/audit-logs", requireAdmin, requirePermission("admins"), async (_req, res, next) => {
  try {
    const { data } = await supabaseAdmin
      .from("admin_audit_logs")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(150);
    res.json({ logs: data ?? [] });
  } catch (err) {
    next(err);
  }
});

// ── 11. Platform Settings (Mining / Referral / Rewards / Ads / Branding) ─────
const SettingsSchema = z.object({
  platform_name: z.string().trim().min(1).max(60).optional(),
  tagline: z.string().trim().max(120).optional(),
  bot_username: z.string().trim().min(3).max(64).regex(/^[A-Za-z0-9_]+$/).optional(),
  maintenance_mode: z.boolean().optional(),
  maintenance_message: z.string().trim().max(500).optional(),
  mining_enabled: z.boolean().optional(),
  mining_session_hours: z.number().min(1).max(168).finite().optional(),
  mining_nova_per_claim: z.number().min(0).max(1_000_000).finite().optional(),
  mining_base_rate_multiplier: z.number().min(0.01).max(100).finite().optional(),
  games_slots_enabled: z.boolean().optional(),
  games_dice_enabled: z.boolean().optional(),
  games_max_daily_slot_spins: z.number().int().min(1).max(500).optional(),
  swap_enabled: z.boolean().optional(),
  swap_hash_to_ton_rate: z.number().positive().max(100_000).finite().optional(),
  welcome_ton: z.number().min(0).max(1000).finite().optional(),
  referral_ton: z.number().min(0).max(100).finite().optional(),
  referral_nova: z.number().min(0).max(1_000_000).finite().optional(),
  referral_active_days_required: z.number().int().min(1).max(31).optional(),
  min_withdraw_ton: z.number().min(0.01).max(10_000).finite().optional(),
  withdraw_required_refs: z.number().int().min(0).max(1000).optional(),
  withdrawals_enabled: z.boolean().optional(),
  ads_enabled: z.boolean().optional(),
  ad_provider: z.string().trim().max(60).optional(),
  ad_reward_nova: z.number().min(0).max(100_000).finite().optional(),
  ad_daily_cap: z.number().int().min(0).max(100).optional(),
  ad_triggers: z
    .object({
      start_mining: z.boolean().optional(),
      collect_mining: z.boolean().optional(),
      spin_slot: z.boolean().optional(),
      dice_roll: z.boolean().optional(),
    })
    .optional(),
}).strict();

adminRouter.get("/settings", requireAdmin, requirePermission("settings"), async (_req, res, next) => {
  try {
    const settings = await getPlatformConfig();
    res.json({
      settings,
      env: {
        tonWalletConfigured: Boolean(config.ton.walletAddress),
        tonWalletAddress: config.ton.walletAddress ?? "",
        toncenterApiKeyConfigured: Boolean(config.ton.toncenterApiKey),
        botConfigured: Boolean(config.bot.token),
        webhookSecretConfigured: Boolean(config.bot.webhookSecret),
        bootstrapSecretConfigured: Boolean(getBootstrapSecret()),
        adPostbackConfigured: Boolean(config.ads.postbackSecret),
        supabaseConnected: !isUsingMockDb,
      },
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/settings", requireAdmin, requirePermission("settings"), async (req: any, res, next) => {
  try {
    const raw = req.body?.settings ?? req.body ?? {};
    const filtered = SettingsSchema.parse(raw);
    const before = await getPlatformConfig();
    const updated = await setPlatformConfigValues(
      filtered,
      req.admin.sub === "env-owner" ? undefined : req.admin.sub
    );

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "platform_settings_updated",
      targetType: "app_config",
      beforeState: Object.fromEntries(Object.keys(filtered).map((k) => [k, before[k]])),
      afterState: filtered,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, settings: updated });
  } catch (err) {
    next(err);
  }
});

// ── 12. Telegram Webhook Verification & Re-sync (Owner only) ─────────────────
adminRouter.post("/telegram/sync-webhook", requireAdmin, requireOwner, async (req: any, res, next) => {
  try {
    const result = await syncTelegramWebhook();
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "telegram_webhook_synced",
      targetType: "telegram_bot",
      afterState: { ok: result.ok, url: result.url, secretEnforced: result.secretEnforced },
      note: result.reason ?? undefined,
      ipAddress: getClientIp(req),
    });
    res.status(result.ok ? 200 : 400).json(result);
  } catch (err) {
    next(err);
  }
});

// ── 13. Manual Referral Status Recalculation (Owner only) ────────────────────
adminRouter.post("/referrals/recalculate", requireAdmin, requireOwner, async (req: any, res, next) => {
  try {
    const result = await updateReferralStatus();
    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "referrals_recalculated",
      targetType: "referrals",
      afterState: result,
      ipAddress: getClientIp(req),
    });
    res.status(result.ok ? 200 : 500).json(result);
  } catch (err) {
    next(err);
  }
});
