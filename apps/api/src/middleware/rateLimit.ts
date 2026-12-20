// Lightweight sliding-window rate limiter (zero external dependencies).
interface Bucket {
  count: number;
  resetAt: number;
}

export function rateLimit(opts: {
  name: string;
  windowMs: number;
  max: number;
  keyFn?: (req: any) => string;
}) {
  const buckets = new Map<string, Bucket>();

  // Periodic cleanup to keep memory bounded
  const cleanup = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of buckets.entries()) {
      if (b.resetAt <= now) buckets.delete(k);
    }
  }, Math.max(opts.windowMs, 60_000));
  if (typeof cleanup.unref === "function") cleanup.unref();

  return (req: any, res: any, next: any) => {
    const now = Date.now();
    const rawKey = opts.keyFn
      ? opts.keyFn(req)
      : req.auth?.sub || req.admin?.sub || req.ip || req.headers["x-forwarded-for"] || "anon";
    const key = `${opts.name}:${rawKey}`;

    let bucket = buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + opts.windowMs };
      buckets.set(key, bucket);
    }

    bucket.count += 1;
    const remaining = Math.max(0, opts.max - bucket.count);
    res.setHeader("X-RateLimit-Remaining", String(remaining));
    res.setHeader("X-RateLimit-Reset", String(Math.ceil(bucket.resetAt / 1000)));

    if (bucket.count > opts.max) {
      return res.status(429).json({
        error: "Too many requests. Please slow down and try again shortly.",
      });
    }
    next();
  };
}
