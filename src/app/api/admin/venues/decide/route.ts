import { NextResponse } from "next/server";
import { revalidateTag } from "next/cache";
import { authorise, decide, venuesDb, type DecideItem } from "@/lib/venues-admin";

/**
 * POST /api/admin/venues/decide: approve, reject (with a reason) or edit the pin of review items.
 * Body: { items: [{ decision_id, action: "approve" | "reject" | "edit_pin", reason?, lat?, lng? }] } (at most 500),
 * or one item on its own. The sheet's "Publish approved" and "Remove rejected" menu items send their rows here.
 *
 * Approve puts the place live, reject hides it (never deleted). applied: true when the place's status changed.
 * Any change refreshes the public site's cached venue list.
 * Auth: admin login, or Bearer VENUES_SHEET_TOKEN.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const caller = await authorise(request);
  if (!caller) return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  const db = venuesDb();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 500 });

  let body: { items?: DecideItem[] } & DecideItem;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const items = (Array.isArray(body.items) ? body.items : [body]).slice(0, 500);
  const results = [];
  for (const item of items) {
    const r = await decide(db, item, caller).catch((err) => ({ ok: false, error: String(err?.message ?? err).slice(0, 200) }));
    results.push({ decision_id: item.decision_id ?? null, action: item.action ?? null, ...r });
  }
  const failed = results.filter((r) => !r.ok).length;
  if (results.some((r) => "applied" in r && r.applied)) revalidateTag("venues", "max");
  return NextResponse.json({ ok: failed === 0, done: results.length - failed, failed, phase: 2, results });
}
