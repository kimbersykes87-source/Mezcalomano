import { NextResponse } from "next/server";
import { allPlaces, authorise, venuesDb } from "@/lib/venues-admin";

/**
 * GET /api/admin/venues/all-places: every place with its internal details, for the "Venues all places" sheet.
 * Emails appear only when the place publishes them on its own website (with the page), and never after an opt-out.
 * Licensee names from licence lists are never included. Auth: admin login, or Bearer VENUES_SHEET_TOKEN.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  const caller = await authorise(request);
  if (!caller) return NextResponse.json({ error: "Not authorised" }, { status: 401 });
  const db = venuesDb();
  if (!db) return NextResponse.json({ error: "Database not configured" }, { status: 500 });
  try {
    const places = await allPlaces(db);
    return NextResponse.json({ updated: new Date().toISOString(), count: places.length, places }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[venues all-places]", err);
    return NextResponse.json({ error: "Could not read the places" }, { status: 500 });
  }
}
