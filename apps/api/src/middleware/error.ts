import type { ErrorRequestHandler } from "express";

export const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  const code = String(err?.code ?? "");
  if (code === "23505") {
    return res.status(409).json({ error: "Resource already exists." });
  }
  if (code === "42501" || /permission denied/i.test(String(err?.message ?? ""))) {
    console.error("[api] database permission error:", { code, message: err?.message });
    return res.status(500).json({ error: "Database permission error. Please contact support." });
  }
  if (err?.name === "ZodError" && Array.isArray(err?.issues)) {
    const first = err.issues[0];
    const msg = first?.message || "Invalid request data.";
    return res.status(400).json({ error: msg });
  }
  const status = typeof err?.status === "number" ? err.status : 500;
  const message = status >= 500 ? (err?.status ? err.message : "Internal server error") : err?.message ?? "Request failed";
  if (status >= 500) console.error("[api]", err);
  res.status(status).json({ error: message });
};
