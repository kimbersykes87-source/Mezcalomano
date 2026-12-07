import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { applySuggestions, saveLinkCheck } from "@/lib/directory-admin";
import { venuesDb } from "@/lib/venues-admin";

/**
 * POST /api/admin/directory: every write on the admin Directory page. Admin login required.
 *   { action: "check", slug, url, result: "ok" | "sold_out" | "gone", note? }  a link opened by hand
 *   { action: "apply", keep: string[], drop: string[] }                       the suggestions batch
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function POST(request: Request) {
  if (!(await isLoggedIn())) return bad("Please log in again.", 401);
  const db = venuesDb();
  if (!db) return bad("Database not configured.", 500);
  let b: { action?: string; slug?: string; url?: string; result?: string; note?: string; keep?: unknown; drop?: unknown };
  try {
    b = await request.json();
  } catch {
    return bad("Body must be JSON");
  }
  try {
    if (b.action === "check") {
      if (!b.slug || !b.url || !b.result) return bad("slug, url and result are required");
      const r = await saveLinkCheck(db, { slug: b.slug, url: b.url, result: b.result, note: b.note });
      return NextResponse.json({ ok: true, on: r.on });
    }
    if (b.action === "apply") {
      const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
      const r = await applySuggestions(db, list(b.keep), list(b.drop));
      return NextResponse.json({ ok: true, ...r });
    }
    return bad("Unknown action");
  } catch (e) {
    return bad(String((e as Error)?.message ?? e).slice(0, 300), 500);
  }
}
