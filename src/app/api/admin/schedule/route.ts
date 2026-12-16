import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { act, listPosts, type Action } from "@/lib/social-schedule/server";
import { isReviewer } from "@/lib/social-review/shared";

/** Schedule page actions (logged-in only): sign off, confirm, edit, cancel, retry. */
export const dynamic = "force-dynamic";

const ACTIONS: Action[] = ["siona_ok", "siona_undo", "confirm", "unconfirm", "cancel", "restore", "retry", "edit"];

/** The current posts, for the page's live refresh. */
export async function GET() {
  if (!(await isLoggedIn())) return NextResponse.json({ ok: false, error: "Please log in again." }, { status: 401 });
  try {
    return NextResponse.json({ ok: true, posts: await listPosts() }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Could not load." }, { status: 500 });
  }
}

export async function POST(request: Request) {
  if (!(await isLoggedIn())) return NextResponse.json({ ok: false, error: "Please log in again." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { who?: unknown; action?: unknown; ids?: unknown; patch?: unknown } | null;
  const who = body?.who;
  const action = body?.action as Action;
  const ids = Array.isArray(body?.ids) ? body!.ids.filter((x): x is string => typeof x === "string").slice(0, 200) : [];
  if (!isReviewer(who)) return NextResponse.json({ ok: false, error: "Pick who you are first." }, { status: 400 });
  if (!ACTIONS.includes(action) || !ids.length) return NextResponse.json({ ok: false, error: "Nothing to do." }, { status: 400 });
  const patch = body?.patch && typeof body.patch === "object" ? (body.patch as Record<string, unknown>) : undefined;
  try {
    const result = await act(who, action, ids, patch);
    return NextResponse.json({ ok: true, ...result, posts: await listPosts() });
  } catch (err) {
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : "Could not save." }, { status: 500 });
  }
}
