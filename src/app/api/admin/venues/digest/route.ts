import { NextResponse } from "next/server";
import { authorise, digest, venuesDb } from "@/lib/venues-admin";

/**
 * GET /api/admin/venues/digest: last 7 days of the venues automation, for the weekly email the review sheet sends to
 * hola@. Counts plus up to 25 new place names. Auth: admin login, or Bearer VENUES_SHEET_TOKEN.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const caller = await authorise(request);
  if (!caller) return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  const db = venuesDb();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  try {
    return NextResponse.json(await digest(db), { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[venues digest]", err);
    return NextResponse.json({ error: "Could not build the digest" }, { status: 500 });
  }
}
