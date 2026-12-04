import { NextResponse } from "next/server";
import { authorise, reviewQueue, venuesDb } from "@/lib/venues-admin";

/**
 * GET /api/admin/venues/review-queue: open review items (queue rows, and published places the rule would hide).
 * Used by /admin/venues/review and by the Apps Script that rebuilds the "Venues review" sheet each week.
 * Auth: admin login, or Bearer VENUES_SHEET_TOKEN. Internal data, never cached.
 */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const caller = await authorise(request);
  if (!caller) return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  const db = venuesDb();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  try {
    const items = await reviewQueue(db);
    return NextResponse.json({ updated: new Date().toISOString(), count: items.length, items }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[venues review-queue]", err);
    return NextResponse.json({ error: "Could not read the queue" }, { status: 500 });
  }
}
