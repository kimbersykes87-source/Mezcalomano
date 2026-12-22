import { NextResponse } from "next/server";
import { bizUrlProperty } from "@/lib/metrics/tiktok-business";
import { cronAuthorised } from "@/lib/social-schedule/cron-auth";

/**
 * Proves to TikTok that media.mezcalomano.com/social/ is ours, which it requires before it will post a video from there.
 * Run by hand, not on a schedule: ?step=add, publish the signature file, then ?step=verify. ?step=list (default) reports.
 * Same Bearer token as /api/cron/publish.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await cronAuthorised(request.headers.get("authorization")))) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }
  const step = new URL(request.url).searchParams.get("step") ?? "list";
  if (step !== "list" && step !== "add" && step !== "verify") {
    return NextResponse.json({ ok: false, error: "step is list, add or verify" }, { status: 400 });
  }
  try {
    return NextResponse.json({ ok: true, properties: await bizUrlProperty(step) });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : String(err) }, { status: 500 });
  }
}
