import { Router } from "express";
import { z } from "zod";
import { ADMIN_PERMISSIONS, miningPowerFromNova } from "@novamine/shared";
import { supabaseAdmin, isUsingMockDb } from "../lib/supabase.js";
import { config } from "../config.js";
import { getClientIp, hashPassword, signAdminJwt, timingSafeStringEqual, verifyPassword } from "../lib/security.js";
import { requireAdmin, requireOwner, requirePermission } from "../middleware/adminAuth.js";
import { rateLimit } from "../middleware/rateLimit.js";
import { getPlatformConfig, setPlatformConfigValues } from "../services/configService.js";
import { recordActivity, recordAdminAudit, recordLedger } from "../services/ledger.js";
import { verifyTonIncomingPayment } from "../services/tonVerify.js";
import { broadcastTelegramMessage, getBot, syncTelegramWebhook } from "../bot/index.js";
import { updateReferralStatus } from "../cron/updateReferralStatus.js";

export const adminRouter = Router();

const loginLimiter = rateLimit({ name: "admin-login", windowMs: 15 * 60 * 1000, max: 25 });

// ── 1. Auth Status, First-Run Owner Claim & Login ────────────────────────────
adminRouter.get("/auth/status", async (_req, res, next) => {
  try {
    const { count, error } = await supabaseAdmin
      .from("admin_users")
      .select("id", { count: "exact", head: true });
    if (error) return next(error);
    res.json({
      initialized: (count ?? 0) > 0,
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
    const now = Date.now();
    const dayAgo = new Date(now - 24 * 60 * 60 * 1000).toISOString();
    const weekAgo = new Date(now - 7 * 24 * 60 * 60 * 1000).toISOString();

    const [usersRes, sessionsRes, withdrawalsRes, purchasesRes, referralsRes, ledgerRes, auditRes] = await Promise.all([
      supabaseAdmin.from("users").select("id, nova, ton_balance, hashes, mining_power, status, created_at, last_seen_at"),
      supabaseAdmin.from("mining_sessions").select("id, started_at, claimed_at, hashes_earned"),
      supabaseAdmin.from("withdrawals").select("id, amount_ton, status, requested_at"),
      supabaseAdmin.from("shop_purchases").select("id, ton_paid, status, verification_status, created_at"),
      supabaseAdmin.from("referrals").select("id, status, flagged_abuse, created_at"),
      supabaseAdmin.from("ledger_transactions").select("asset, amount, tx_type, created_at").order("created_at", { ascending: false }).limit(500),
      supabaseAdmin.from("admin_audit_logs").select("id, admin_email, action, target_type, target_id, note, created_at").order("created_at", { ascending: false }).limit(12),
    ]);

    const users = usersRes.data ?? [];
    const sessions = sessionsRes.data ?? [];
    const withdrawals = withdrawalsRes.data ?? [];
    const purchases = purchasesRes.data ?? [];
    const referrals = referralsRes.data ?? [];
    const ledger = ledgerRes.data ?? [];

    const active24h = users.filter((u: any) => u.last_seen_at >= dayAgo).length;
    const newToday = users.filter((u: any) => u.created_at >= dayAgo).length;
    const newWeek = users.filter((u: any) => u.created_at >= weekAgo).length;
    const suspendedCount = users.filter((u: any) => u.status && u.status !== "active").length;

    const activeSessions = sessions.filter((s: any) => !s.claimed_at).length;
    const claimedSessions = sessions.filter((s: any) => !!s.claimed_at).length;

    const pendingWithdrawals = withdrawals.filter((w: any) => w.status === "pending");
    const completedWithdrawals = withdrawals.filter((w: any) => w.status === "sent");
    const confirmedPurchases = purchases.filter((p: any) => p.status === "confirmed");

    const totalNovaIssued = ledger
      .filter((l: any) => l.asset === "NOVA" && Number(l.amount) > 0)
      .reduce((s: number, l: any) => s + Number(l.amount), 0);
    const totalTonDeposits = confirmedPurchases.reduce((s: number, p: any) => s + Number(p.ton_paid ?? 0), 0);

    res.json({
      kpis: {
        totalUsers: users.length,
        active24h,
        newToday,
        newWeek,
        suspendedCount,
        activeSessions,
        claimedSessions,
        totalNovaIssued,
        pendingWithdrawalsCount: pendingWithdrawals.length,
        pendingWithdrawalsTon: +pendingWithdrawals.reduce((s: number, w: any) => s + Number(w.amount_ton ?? 0), 0).toFixed(4),
        completedWithdrawalsCount: completedWithdrawals.length,
        completedWithdrawalsTon: +completedWithdrawals.reduce((s: number, w: any) => s + Number(w.amount_ton ?? 0), 0).toFixed(4),
        totalReferrals: referrals.length,
        activeReferrals: referrals.filter((r: any) => r.status === "active").length,
        flaggedReferrals: referrals.filter((r: any) => r.flagged_abuse).length,
        confirmedDepositsTon: +totalTonDeposits.toFixed(4),
        confirmedOrdersCount: confirmedPurchases.length,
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
    const [usersRes, purchasesRes, withdrawalsRes, sessionsRes, ledgerRes] = await Promise.all([
      supabaseAdmin.from("users").select("id, nova, ton_balance, mining_power, created_at, last_seen_at"),
      supabaseAdmin.from("shop_purchases").select("ton_paid, status, created_at"),
      supabaseAdmin.from("withdrawals").select("amount_ton, status, requested_at"),
      supabaseAdmin.from("mining_sessions").select("id, started_at, claimed_at"),
      supabaseAdmin.from("ledger_transactions").select("asset, amount, tx_type, created_at"),
    ]);

    const users = usersRes.data ?? [];
    const ledger = ledgerRes.data ?? [];
    const byType: Record<string, { count: number; nova: number; ton: number }> = {};
    for (const l of ledger) {
      if (!byType[l.tx_type]) byType[l.tx_type] = { count: 0, nova: 0, ton: 0 };
      byType[l.tx_type].count += 1;
      if (l.asset === "NOVA") byType[l.tx_type].nova += Number(l.amount ?? 0);
      if (l.asset === "TON") byType[l.tx_type].ton += Number(l.amount ?? 0);
    }

    // 7-day growth series
    const days: Array<{ date: string; signups: number; claims: number }> = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
      days.push({
        date: d,
        signups: users.filter((u: any) => String(u.created_at ?? "").startsWith(d)).length,
        claims: (sessionsRes.data ?? []).filter((s: any) => String(s.claimed_at ?? "").startsWith(d)).length,
      });
    }

    res.json({
      dailySeries: days,
      ledgerByType: Object.entries(byType).map(([type, v]) => ({ type, ...v })),
      users,
      purchases: purchasesRes.data ?? [],
      withdrawals: withdrawalsRes.data ?? [],
      sessions: sessionsRes.data ?? [],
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

    let query = supabaseAdmin
      .from("users")
      .select("id, telegram_id, username, first_name, last_name, nova, hashes, ton_balance, mining_power, status, restriction_reason, internal_notes, created_at, last_seen_at")
      .order("last_seen_at", { ascending: false })
      .limit(300);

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

    res.json({ users: filtered });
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

// Audited balance adjustment ONLY — always creates an immutable ledger record + audit log
adminRouter.post("/users/:id/adjust-balance", requireAdmin, requirePermission("users"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { asset, amount, reason } = AdjustBody.parse(req.body);

    const { data: user } = await supabaseAdmin
      .from("users")
      .select("id, nova, hashes, ton_balance, mining_power")
      .eq("id", id)
      .maybeSingle();
    if (!user) return res.status(404).json({ error: "User not found" });

    const field = asset === "NOVA" ? "nova" : asset === "HASHES" ? "hashes" : "ton_balance";
    const beforeVal = Number(user[field] ?? 0);
    const nextVal = +(beforeVal + amount).toFixed(asset === "NOVA" ? 0 : 8);
    if (nextVal < 0) {
      return res.status(400).json({ error: `Adjustment would make ${asset} balance negative.` });
    }

    const patch: Record<string, any> = { [field]: nextVal };
    if (asset === "NOVA") {
      patch.mining_power = Math.max(1000, miningPowerFromNova(nextVal));
    }

    const { data: updated, error } = await supabaseAdmin
      .from("users")
      .update(patch)
      .eq("id", id)
      .select("id, nova, hashes, ton_balance, mining_power")
      .single();
    if (error) throw error;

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
      beforeState: { [field]: beforeVal },
      afterState: { [field]: nextVal, asset, delta: amount },
      note: reason,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, user: updated });
  } catch (err) {
    next(err);
  }
});

// ── 4. Mining Management ─────────────────────────────────────────────────────
adminRouter.get("/mining", requireAdmin, requirePermission("mining"), async (_req, res, next) => {
  try {
    const [sessionsRes, cfg] = await Promise.all([
      supabaseAdmin.from("mining_sessions").select("*").order("started_at", { ascending: false }).limit(100),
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
    });
  } catch (err) {
    next(err);
  }
});

// ── 5. Referrals Management ──────────────────────────────────────────────────
adminRouter.get("/referrals", requireAdmin, requirePermission("referrals"), async (_req, res, next) => {
  try {
    const [refsRes, cfg] = await Promise.all([
      supabaseAdmin
        .from("referrals")
        .select("id, referrer_id, referred_id, status, active_days_this_month, nova_earned, ton_earned, flagged_abuse, created_at, referred:referred_id ( id, username, first_name, telegram_id )")
        .order("created_at", { ascending: false })
        .limit(200),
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
    let q = supabaseAdmin
      .from("withdrawals")
      .select("id, user_id, amount_ton, wallet_address, status, tx_hash, requested_at, processed_at, notes")
      .order("requested_at", { ascending: false })
      .limit(200);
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
    res.json({ withdrawals: data ?? [], userMap });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/withdrawals/:id", requireAdmin, requirePermission("withdrawals"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { action, txHash, notes } = req.body ?? {};
    const { data: row } = await supabaseAdmin
      .from("withdrawals")
      .select("id, user_id, amount_ton, status")
      .eq("id", id)
      .maybeSingle();

    if (!row) return res.status(404).json({ error: "Withdrawal not found" });
    if (row.status !== "pending") {
      return res.status(400).json({ error: `Already processed (status: ${row.status})` });
    }

    if (action === "approve") {
      await supabaseAdmin
        .from("withdrawals")
        .update({
          status: "sent",
          tx_hash: txHash ? String(txHash).trim() : null,
          notes: notes ?? null,
          processed_at: new Date().toISOString(),
          processed_by: req.admin.sub === "env-owner" ? null : req.admin.sub,
        })
        .eq("id", id);
    } else if (action === "reject") {
      const { data: user } = await supabaseAdmin
        .from("users")
        .select("ton_balance")
        .eq("id", row.user_id)
        .maybeSingle();
      if (user) {
        const refundedBalance = +(Number(user.ton_balance ?? 0) + Number(row.amount_ton)).toFixed(9);
        await supabaseAdmin.from("users").update({ ton_balance: refundedBalance }).eq("id", row.user_id);
        await recordLedger({
          userId: row.user_id,
          asset: "TON",
          amount: Number(row.amount_ton),
          balanceAfter: refundedBalance,
          txType: "withdraw_refund",
          referenceType: "withdrawal",
          referenceId: id,
          idempotencyKey: `withdraw_refund:${id}`,
          description: notes || "Withdrawal rejected and refunded",
          actorAdminId: req.admin.sub === "env-owner" ? undefined : req.admin.sub,
        });
      }
      await supabaseAdmin
        .from("withdrawals")
        .update({
          status: "rejected",
          notes: notes ?? null,
          processed_at: new Date().toISOString(),
          processed_by: req.admin.sub === "env-owner" ? null : req.admin.sub,
        })
        .eq("id", id);
    } else {
      return res.status(400).json({ error: "Invalid action. Use 'approve' or 'reject'." });
    }

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: `withdrawal_${action}`,
      targetType: "withdrawal",
      targetId: id,
      beforeState: { status: "pending", amountTon: row.amount_ton },
      afterState: { status: action === "approve" ? "sent" : "rejected", txHash: txHash ?? null },
      note: notes,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── 7. TON & Payments ────────────────────────────────────────────────────────
adminRouter.get("/purchases", requireAdmin, requirePermission("payments"), async (_req, res, next) => {
  try {
    const { data, error } = await supabaseAdmin
      .from("shop_purchases")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(200);
    if (error) throw error;
    const ids = [...new Set((data ?? []).map((r: any) => r.user_id))];
    const userMap: Record<string, any> = {};
    if (ids.length) {
      const { data: users } = await supabaseAdmin
        .from("users")
        .select("id, username, first_name, telegram_id, nova, mining_power")
        .in("id", ids);
      (users ?? []).forEach((u: any) => { userMap[u.id] = u; });
    }
    res.json({
      purchases: data ?? [],
      userMap,
      tonWalletAddress: config.ton.walletAddress ?? "",
      tonVerificationConfigured: Boolean(config.ton.walletAddress),
    });
  } catch (err) {
    next(err);
  }
});

adminRouter.post("/purchases/:id/verify", requireAdmin, requirePermission("payments"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { data: row } = await supabaseAdmin.from("shop_purchases").select("*").eq("id", id).maybeSingle();
    if (!row) return res.status(404).json({ error: "Purchase not found" });

    const result = await verifyTonIncomingPayment({
      txHash: row.tx_hash,
      expectedAmountTon: Number(row.ton_paid),
      expectedComment: `nexmine:${row.tier_id}:${row.user_id}`,
    });

    await supabaseAdmin
      .from("shop_purchases")
      .update({
        verification_status: result.status,
        sender_address: result.senderAddress ?? row.sender_address,
        destination_address: result.destinationAddress || row.destination_address,
        verified_amount_ton: result.verifiedAmountTon ?? row.verified_amount_ton,
        verification_note: result.note,
        verified_at: result.status === "verified" ? new Date().toISOString() : row.verified_at,
      })
      .eq("id", id);

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: "payment_reverified",
      targetType: "shop_purchase",
      targetId: id,
      afterState: { verificationStatus: result.status },
      note: result.note,
      ipAddress: getClientIp(req),
    });

    res.json({ verification: result });
  } catch (err) {
    next(err);
  }
});

adminRouter.patch("/purchases/:id", requireAdmin, requirePermission("payments"), async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const { action, note } = req.body ?? {};
    const { data: row } = await supabaseAdmin
      .from("shop_purchases")
      .select("*")
      .eq("id", id)
      .maybeSingle();
    if (!row) return res.status(404).json({ error: "Purchase not found" });
    if (row.status !== "pending") return res.status(400).json({ error: "Already processed" });

    if (action === "confirm") {
      const { data: user } = await supabaseAdmin
        .from("users")
        .select("nova, mining_power")
        .eq("id", row.user_id)
        .maybeSingle();
      if (user) {
        const nextNova = Number(user.nova ?? 0) + Number(row.nova_granted);
        const nextPower = Number(user.mining_power ?? 1000) + Number(row.nova_granted);
        await supabaseAdmin
          .from("users")
          .update({ nova: nextNova, mining_power: nextPower })
          .eq("id", row.user_id);
        await recordLedger({
          userId: row.user_id,
          asset: "NOVA",
          amount: Number(row.nova_granted),
          balanceAfter: nextNova,
          txType: "shop_purchase",
          referenceType: "shop_purchase",
          referenceId: id,
          idempotencyKey: `purchase:${id}`,
          description: note || `Admin confirmed purchase ${row.tier_id}`,
          actorAdminId: req.admin.sub === "env-owner" ? undefined : req.admin.sub,
        });
        await recordActivity(row.user_id, "buy", { label: row.tier_id, ton: row.ton_paid });
      }
      await supabaseAdmin
        .from("shop_purchases")
        .update({
          status: "confirmed",
          verification_status: row.verification_status === "verified" ? "verified" : "manual_approved",
          verification_note: note ?? row.verification_note,
          confirmed_at: new Date().toISOString(),
          processed_by: req.admin.sub === "env-owner" ? null : req.admin.sub,
        })
        .eq("id", id);
    } else if (action === "reject") {
      await supabaseAdmin
        .from("shop_purchases")
        .update({ status: "rejected", verification_note: note ?? row.verification_note })
        .eq("id", id);
    } else {
      return res.status(400).json({ error: "Invalid action" });
    }

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: `purchase_${action}`,
      targetType: "shop_purchase",
      targetId: id,
      note,
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

// ── 8. Shop Tiers & Tasks ────────────────────────────────────────────────────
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
    const { tiers } = req.body;
    if (!Array.isArray(tiers)) return res.status(400).json({ error: "tiers must be an array" });
    const rows = tiers.map((t: any, i: number) => ({
      id: String(t.id).trim(),
      label: String(t.label).trim(),
      nova_power: Number(t.novaPower ?? t.nova_power),
      price_ton: Number(t.priceTon ?? t.price_ton),
      daily_ton: Number(t.dailyTon ?? t.daily_ton ?? 0),
      month_ton: Number(t.monthTon ?? t.month_ton ?? 0),
      hot: !!t.hot,
      active: t.active !== false,
      sort_order: i + 1,
    }));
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

adminRouter.post("/tasks", requireAdmin, requirePermission("rewards"), async (req: any, res, next) => {
  try {
    const t = req.body ?? {};
    const id = String(t.id || `task_${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_");
    const row = {
      id,
      label: String(t.label ?? "New Task").trim(),
      description: String(t.description ?? "").trim(),
      reward: Math.max(0, Number(t.reward ?? 0)),
      action: String(t.action ?? "Claim").trim(),
      url: t.url ? String(t.url).trim() : null,
      category: String(t.category ?? "community"),
      active: t.active !== false,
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
    const { data: created, error } = await supabaseAdmin
      .from("announcements")
      .insert({
        title: input.title,
        body: input.body,
        audience: input.audience,
        channel: input.channel,
        pinned: input.pinned,
        status: input.sendNow ? "sending" : "draft",
        created_by: req.admin.sub === "env-owner" ? null : req.admin.sub,
      })
      .select("*")
      .single();
    if (error) throw error;

    let delivery = { sentCount: 0, failedCount: 0, blockedCount: 0, botActive: Boolean(getBot()) };
    if (input.sendNow) {
      if (input.channel === "telegram" || input.channel === "both") {
        const { data: users } = await supabaseAdmin
          .from("users")
          .select("id, telegram_id, mining_power, created_at, last_seen_at, bot_blocked, notifications_muted")
          .eq("status", "active");
        const weekAgo = new Date(Date.now() - 7 * 86400_000).toISOString();
        const targets = (users ?? []).filter((u: any) => {
          if (u.notifications_muted) return false;
          if (input.audience === "active_miners") return u.last_seen_at >= weekAgo;
          if (input.audience === "high_power") return Number(u.mining_power ?? 0) >= 10_000;
          if (input.audience === "new_users") return u.created_at >= weekAgo;
          return true;
        });
        delivery = await broadcastTelegramMessage({
          announcementId: created.id,
          title: input.title,
          body: input.body,
          users: targets,
        });
      }
      await supabaseAdmin
        .from("announcements")
        .update({
          status: "sent",
          sent_count: delivery.sentCount,
          failed_count: delivery.failedCount,
          blocked_count: delivery.blockedCount,
          sent_at: new Date().toISOString(),
        })
        .eq("id", created.id);
    }

    await recordAdminAudit({
      adminId: req.admin.sub === "env-owner" ? null : req.admin.sub,
      adminEmail: req.admin.email,
      action: input.sendNow ? "announcement_published" : "announcement_drafted",
      targetType: "announcement",
      targetId: created.id,
      afterState: { title: input.title, audience: input.audience, channel: input.channel, delivery },
      ipAddress: getClientIp(req),
    });

    res.json({ ok: true, announcement: { ...created, status: input.sendNow ? "sent" : "draft" }, delivery });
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

adminRouter.patch("/admins/:id", requireAdmin, requireOwner, async (req: any, res, next) => {
  try {
    const { id } = req.params;
    const patch: Record<string, any> = {};
    if (typeof req.body?.active === "boolean") patch.active = req.body.active;
    if (Array.isArray(req.body?.permissions)) {
      patch.permissions = req.body.permissions.filter((p: string) => ADMIN_PERMISSIONS.includes(p));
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
const ALLOWED_SETTING_KEYS = new Set([
  "platform_name",
  "tagline",
  "bot_username",
  "maintenance_mode",
  "maintenance_message",
  "mining_enabled",
  "mining_session_hours",
  "mining_nova_per_claim",
  "mining_base_rate_multiplier",
  "games_slots_enabled",
  "games_dice_enabled",
  "games_max_daily_slot_spins",
  "swap_enabled",
  "swap_hash_to_ton_rate",
  "welcome_ton",
  "referral_ton",
  "referral_nova",
  "referral_active_days_required",
  "min_withdraw_ton",
  "withdraw_required_refs",
  "withdrawals_enabled",
  "ads_enabled",
  "ad_provider",
  "ad_reward_nova",
  "ad_daily_cap",
  "ad_triggers",
]);

adminRouter.get("/settings", requireAdmin, async (_req, res, next) => {
  try {
    const settings = await getPlatformConfig();
    res.json({
      settings,
      env: {
        tonWalletConfigured: Boolean(config.ton.walletAddress),
        tonWalletAddress: config.ton.walletAddress ?? "",
        botConfigured: Boolean(config.bot.token),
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
    const filtered: Record<string, any> = {};
    for (const [k, v] of Object.entries(raw)) {
      if (ALLOWED_SETTING_KEYS.has(k)) filtered[k] = v;
    }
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
