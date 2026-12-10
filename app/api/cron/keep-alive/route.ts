import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

import { logError, logInfo } from "@/lib/logger";

export const runtime = "nodejs";

/**
 * Pinged daily by Vercel Cron (see vercel.json). Supabase's free tier
 * auto-pauses a project after a period of inactivity, which breaks every API
 * route with a raw "fetch failed" — a trivial read here keeps the project
 * warm so that can't recur.
 */
export async function GET(request: Request) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const authHeader = request.headers.get("authorization");
    if (authHeader !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
  }

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const supabaseServiceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !supabaseServiceRoleKey) {
    return NextResponse.json(
      { error: "Missing Supabase environment variables." },
      { status: 500 },
    );
  }

  const supabase = createClient(supabaseUrl, supabaseServiceRoleKey);
  const { error } = await supabase.from("documents").select("id").limit(1);

  if (error) {
    logError("cron.keep-alive", error);
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  logInfo("cron.keep-alive", "ok");
  return NextResponse.json({ ok: true });
}
