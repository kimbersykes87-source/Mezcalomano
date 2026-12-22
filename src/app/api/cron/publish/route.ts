import { NextResponse } from "next/server";
import { cronAuthorised } from "@/lib/social-schedule/cron-auth";
import { runPublisher } from "@/lib/social-schedule/publish";

/**
 * Social scheduler tick. Supabase pg_cron calls this every 5 minutes (migration 20261216120000_social_schedule.sql)
 * with the same Bearer token as the weekly email; CRON_SECRET also works for a manual run.
 * Posts every confirmed row that is due (see src/lib/social-schedule/publish.ts).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!(await cronAuthorised(request.headers.get("authorization")))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  try {
    return NextResponse.json({ ok: true, ...(await runPublisher()) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
