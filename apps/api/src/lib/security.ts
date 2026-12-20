import crypto from "node:crypto";
import jwt from "jsonwebtoken";
import { config } from "../config.js";

export interface AdminJwtPayload {
  sub: string;
  email: string;
  displayName: string;
  role: "owner" | "admin" | "moderator";
  permissions: string[];
  aud: "nexmine-admin";
  iat: number;
  exp: number;
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string): boolean {
  const parts = String(storedHash || "").split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  if (!salt || !expectedHex) return false;
  try {
    const actual = crypto.scryptSync(password, salt, 64);
    const expected = Buffer.from(expectedHex, "hex");
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

export function timingSafeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

export function signAdminJwt(admin: {
  id: string;
  email: string;
  displayName: string;
  role: "owner" | "admin" | "moderator";
  permissions: string[];
}): string {
  const now = Math.floor(Date.now() / 1000);
  const payload: AdminJwtPayload = {
    sub: admin.id,
    email: admin.email,
    displayName: admin.displayName,
    role: admin.role,
    permissions: admin.permissions,
    aud: "nexmine-admin",
    iat: now,
    exp: now + config.adminJwtExpiresInSec,
  };
  return jwt.sign(payload, config.supabase.adminJwtSecret, { algorithm: "HS256" });
}

export function verifyAdminJwt(token: string): AdminJwtPayload {
  const decoded = jwt.verify(token, config.supabase.adminJwtSecret, {
    algorithms: ["HS256"],
    audience: "nexmine-admin",
  });
  if (typeof decoded === "string") {
    throw Object.assign(new Error("Invalid admin token"), { status: 401 });
  }
  return decoded as AdminJwtPayload;
}

export function getClientIp(req: any): string {
  // Rely on Express's req.ip which honors app.set("trust proxy", 1)
  // rather than blindly trusting a spoofable client X-Forwarded-For header.
  if (typeof req.ip === "string" && req.ip.length > 0) {
    return req.ip.replace(/^::ffff:/, "");
  }
  const remote = req.socket?.remoteAddress;
  return typeof remote === "string" && remote.length > 0 ? remote.replace(/^::ffff:/, "") : "unknown";
}
