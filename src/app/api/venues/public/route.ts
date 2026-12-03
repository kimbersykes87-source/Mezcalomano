import { NextResponse } from "next/server";
import { getPublicVenues, SPECIES_GROUPS, venuesLayerOn } from "@/lib/venues-public";

/**
 * GET /api/venues/public: the published venue list (public fields only; see src/lib/venues-public.ts).
 * ?species=tobala narrows it to venues that list that agave (or its group). While the venue layer is
 * switched off, the list is served only with ?preview=venues, so it stays out of sight before launch.
 */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  if (!venuesLayerOn() && params.get("preview") !== "venues") {
    return NextResponse.json({ updated: null, venues: [] }, { headers: { "Cache-Control": "public, s-maxage=300" } });
  }
  const data = await getPublicVenues();
  const species = (params.get("species") ?? "").toLowerCase().replace(/[^a-z_]/g, "");
  let venues = data.venues;
  if (species) {
    const groups = Object.entries(SPECIES_GROUPS).filter(([, g]) => g.pages.includes(species)).map(([k]) => k);
    venues = venues.filter((v) => v.species.includes(species) || groups.some((g) => v.species.includes(g)));
  }
  return NextResponse.json(
    { updated: data.updated, venues },
    { headers: { "Cache-Control": "public, s-maxage=3600, stale-while-revalidate=86400" } }
  );
}
