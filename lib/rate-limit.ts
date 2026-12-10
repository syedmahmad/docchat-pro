import type { SupabaseClient } from "@supabase/supabase-js";

import { logError } from "@/lib/logger";

type RateLimitOptions = {
  windowSeconds: number;
  maxRequests: number;
};

/**
 * Fixed-window rate limit backed by the same Supabase project (see
 * supabase/migrations/0002_rate_limits.sql) — avoids standing up Upstash/Redis
 * for a demo app. Fails OPEN: if Supabase itself can't be reached, we log and
 * allow the request rather than taking the whole app down over a rate-limit
 * check.
 */
export async function checkRateLimit(
  supabase: SupabaseClient,
  key: string,
  { windowSeconds, maxRequests }: RateLimitOptions,
): Promise<boolean> {
  const { data, error } = await supabase.rpc("check_rate_limit", {
    p_key: key,
    p_window_seconds: windowSeconds,
    p_max_requests: maxRequests,
  });

  if (error) {
    logError("rate-limit", error, { key });
    return true;
  }

  return Boolean(data);
}

/** Best-effort client IP from standard proxy headers (Vercel sets x-forwarded-for). */
export function getClientIp(request: Request): string {
  const forwardedFor = request.headers.get("x-forwarded-for");
  if (forwardedFor) {
    const first = forwardedFor.split(",")[0]?.trim();
    if (first) return first;
  }

  const realIp = request.headers.get("x-real-ip");
  if (realIp) return realIp.trim();

  return "unknown";
}
