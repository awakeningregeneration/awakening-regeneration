import crypto from "crypto";

/**
 * Shared per-IP rate-limiting helpers — the exact pattern already proven
 * in the Online Resources application endpoint, factored out so the
 * public listings / geocode-preview / steward-claim endpoints can reuse
 * it instead of each re-implementing the same ~20 lines.
 *
 * In-memory, per-server-instance — resets on redeploy/restart. This is a
 * modest, human-scale deterrent against scripted abuse, not a hard
 * distributed guarantee. That matches the goal: block machine-scale
 * hammering, never add friction a real person would notice.
 */

export function getClientIp(req: Request): string {
  // x-nf-client-connection-ip is set by Netlify's own edge per
  // connection and cannot be set or overridden by the client — this
  // is the one header on this stack a server can actually trust for
  // visitor identification. x-forwarded-for is attacker-controlled
  // (a request can simply send its own value) unless a proxy is
  // known to strip and reset it, which isn't guaranteed here; kept
  // only as a fallback for local dev, where `netlify dev` doesn't set
  // the Netlify header at all.
  const nfIp = req.headers.get("x-nf-client-connection-ip");
  if (nfIp) return nfIp.trim();

  const forwarded = req.headers.get("x-forwarded-for");
  if (forwarded) return forwarded.split(",")[0].trim();
  const realIp = req.headers.get("x-real-ip");
  if (realIp) return realIp.trim();
  return "unknown";
}

export function hashIp(ip: string): string {
  return crypto.createHash("sha256").update(ip).digest("hex");
}

/**
 * Creates an independent sliding-window rate limiter. Each call site
 * gets its own in-memory log, so limits on one endpoint never interact
 * with another.
 */
export function createRateLimiter(windowMs: number, max: number) {
  const log = new Map<string, number[]>();

  return function isRateLimited(ipHash: string): boolean {
    const now = Date.now();
    const timestamps = (log.get(ipHash) || []).filter(
      (t) => now - t < windowMs
    );
    timestamps.push(now);
    log.set(ipHash, timestamps);
    return timestamps.length > max;
  };
}
