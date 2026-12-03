import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

/**
 * Returns the visitor's country (two-letter code) from Vercel's IP lookup, or null when
 * unknown (local dev, previews without geo). Used by the international delivery banner.
 * Also returns the region (US state code) and an approximate city-level point, so "Find it
 * near you" can sort by distance before anyone shares a location. Nothing is stored.
 * Never cached, because the answer differs per visitor.
 */
export function GET(request: Request) {
  const raw = (request.headers.get("x-vercel-ip-country") ?? "").trim().toUpperCase();
  const country = /^[A-Z]{2}$/.test(raw) ? raw : null;
  const regionRaw = (request.headers.get("x-vercel-ip-country-region") ?? "").trim().toUpperCase();
  const region = /^[A-Z0-9]{1,3}$/.test(regionRaw) ? regionRaw : null;
  const lat = Number(request.headers.get("x-vercel-ip-latitude"));
  const lng = Number(request.headers.get("x-vercel-ip-longitude"));
  const point = Number.isFinite(lat) && Number.isFinite(lng) && (lat !== 0 || lng !== 0)
    ? { lat: Math.round(lat * 100) / 100, lng: Math.round(lng * 100) / 100 }
    : null;
  return NextResponse.json(
    { country, region, point },
    { headers: { "Cache-Control": "private, no-store, max-age=0" } }
  );
}
