import { verifyAdminJwt, timingSafeStringEqual } from "../lib/security.js";
import { config } from "../config.js";
import { ADMIN_PERMISSIONS } from "@novamine/shared";

import { supabaseAdmin } from "../lib/supabase.js";

export async function requireAdmin(req: any, res: any, next: any) {
  const authHeader = String(req.headers.authorization ?? "");
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader);

  if (bearerMatch) {
    let payload: any;
    try {
      payload = verifyAdminJwt(bearerMatch[1]);
    } catch {
      return res.status(401).json({ error: "Invalid or expired admin session" });
    }

    if (payload.sub !== "env-owner") {
      try {
        const { data: adminRow, error } = await supabaseAdmin
          .from("admin_users")
          .select("id, active, role, permissions")
          .eq("id", payload.sub)
          .maybeSingle();
        if (error) return next(error);
        if (!adminRow || adminRow.active === false) {
          return res.status(401).json({ error: "Admin account is deactivated or no longer exists" });
        }
        payload = {
          ...payload,
          role: adminRow.role,
          permissions: Array.isArray(adminRow.permissions) ? adminRow.permissions : [],
        };
      } catch (err) {
        return next(err);
      }
    }

    req.admin = payload;
    return next();
  }

  // Backward-compatible server-to-server ADMIN_SECRET header (timing-safe)
  const headerSecret = String(req.headers["x-admin-secret"] ?? "");
  if (config.admin.envSecret && headerSecret && timingSafeStringEqual(headerSecret, config.admin.envSecret)) {
    req.admin = {
      sub: "env-owner",
      email: "owner@env",
      displayName: "Platform Owner",
      role: "owner",
      permissions: [...ADMIN_PERMISSIONS],
      aud: "nexmine-admin",
    };
    return next();
  }

  return res.status(401).json({ error: "Administrator authentication required" });
}

export function requirePermission(permission: string) {
  return (req: any, res: any, next: any) => {
    const admin = req.admin;
    if (!admin) return res.status(401).json({ error: "Unauthorized" });
    if (admin.role === "owner") return next();
    if (Array.isArray(admin.permissions) && admin.permissions.includes(permission)) {
      return next();
    }
    return res.status(403).json({ error: `Missing required permission: ${permission}` });
  };
}

export function requireOwner(req: any, res: any, next: any) {
  if (!req.admin) return res.status(401).json({ error: "Unauthorized" });
  if (req.admin.role !== "owner") {
    return res.status(403).json({ error: "Only the platform owner can perform this action" });
  }
  return next();
}
