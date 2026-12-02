import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { pressDb } from "@/lib/press-links";

/**
 * Called by the Press Link Watch script in the launch tracker sheet after each check, to
 * send the "Link Watch" tab to the dashboard.
 * Auth: header Authorization: Bearer <PRESS_LINKS_SECRET>, the same secret the sheet already
 * uses for "Tracked links" (Vercel env var, also in the sheet script's Script Properties).
 *
 * Body: { rows: [{ promo_id, name, outlet, result, link_target, followed, page_with_link,
 *                  first_seen, last_checked, note }], replace?: boolean }  (at most 300 rows)
 * With replace: true, rows no longer in the sheet are removed, so the dashboard mirrors the tab.
 * Never emails anyone and never reads contact addresses.
 */

export const dynamic = "force-dynamic";

type In = Record<string, unknown>;
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const when = (v: unknown): string | null => {
  const s = typeof v === "string" ? v.trim() : "";
  if (!s) return null;
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
};

function authorised(request: Request): boolean {
  const secret = process.env.PRESS_LINKS_SECRET?.trim();
  if (!secret || secret.length < 24) return false;
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  const a = Buffer.from(given);
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}

export async function POST(request: Request) {
  if (!authorised(request)) return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  const db = pressDb();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 500 });

  let body: { rows?: In[]; replace?: boolean };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: "Body must be JSON" }, { status: 400 });
  }
  const items = Array.isArray(body.rows) ? body.rows.slice(0, 300) : [];

  const seen = new Map<string, Record<string, unknown>>();
  for (const it of items) {
    const promoId = str(it.promo_id, 40);
    const name = str(it.name, 120);
    const key = promoId || name;
    if (!key) continue;
    seen.set(key, {
      key,
      promo_id: promoId || null,
      name: name || null,
      outlet: str(it.outlet, 120) || null,
      result: str(it.result, 30) || "Not yet",
      link_target: str(it.link_target, 500) || null,
      followed: str(it.followed, 30) || null,
      page_with_link: str(it.page_with_link, 500) || null,
      first_seen: when(it.first_seen),
      last_checked: when(it.last_checked),
      note: str(it.note, 300) || null,
      updated_at: new Date().toISOString(),
    });
  }
  if (!seen.size) return NextResponse.json({ error: "No usable rows" }, { status: 400 });

  const { error } = await db.from("press_watch").upsert([...seen.values()], { onConflict: "key" });
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  let removed = 0;
  if (body.replace === true) {
    const { data: existing, error: readErr } = await db.from("press_watch").select("key");
    if (readErr) return NextResponse.json({ ok: true, saved: seen.size, removed: 0, warning: readErr.message });
    const stale = (existing ?? []).map((r) => r.key as string).filter((k) => !seen.has(k));
    if (stale.length) {
      const { error: delErr } = await db.from("press_watch").delete().in("key", stale);
      if (!delErr) removed = stale.length;
    }
  }
  return NextResponse.json({ ok: true, saved: seen.size, removed });
}
