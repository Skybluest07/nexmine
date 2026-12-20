import { verifyUserJwt } from "../auth/jwt.js";
import { supabaseAdmin } from "../lib/supabase.js";

export async function requireAuth(req: any, res: any, next: any) {
  const header = (req.headers.authorization as string) ?? "";
  const m = /^Bearer\s+(.+)$/i.exec(header);
  if (!m) {
    return res.status(401).json({ error: "Missing Bearer token" });
  }
  try {
    const decoded = verifyUserJwt(m[1]);
    req.auth = decoded;
  } catch {
    return res.status(401).json({ error: "Invalid or expired token" });
  }

  try {
    // Enforce account status on the server so suspended/banned accounts cannot mutate economy state
    const { data: user, error } = await supabaseAdmin
      .from("users")
      .select("id, status, restriction_reason")
      .eq("id", req.auth.sub)
      .maybeSingle();

    if (error) return next(error);

    if (!user) {
      return res.status(401).json({ error: "Account not found" });
    }
    if (user.status && user.status !== "active") {
      return res.status(403).json({
        error:
          user.status === "banned"
            ? "Account has been permanently restricted."
            : "Account is temporarily suspended.",
        reason: user.restriction_reason ?? null,
        status: user.status,
      });
    }
    next();
  } catch (err) {
    return next(err);
  }
}
