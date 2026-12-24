import { getPublicVenues, venuesLayerOn, type PublicVenue } from "@/lib/venues-public";
import { STATE_NAMES, cityKey, placeLine } from "@/lib/venues-shared";

/**
 * Venue facts printed in the page's own HTML, so AI assistants and search engines that do not run JavaScript
 * can read where an agave is poured or sold. The browser then swaps in the places nearest the visitor.
 */

export type CityCount = { key: string; label: string; city: string; n: number };
export type VenuePick = Pick<PublicVenue, "slug" | "name" | "type" | "city" | "region">;
export type VenueSummary = { total: number; states: number; cities: CityCount[]; picks: VenuePick[] };

/** Published venues, or none when the layer is off or the list cannot be read. Never throws. */
async function venuesOrNone(): Promise<PublicVenue[]> {
  if (!venuesLayerOn()) return [];
  try {
    return (await getPublicVenues()).venues;
  } catch (err) {
    console.error("[venue-summary]", err instanceof Error ? err.message : err);
    return [];
  }
}

/** Places per city page, most first. */
export function countCities(venues: PublicVenue[]): CityCount[] {
  const by = new Map<string, CityCount>();
  for (const v of venues) {
    const key = cityKey(v);
    if (!key) continue;
    const c = by.get(key) ?? { key, label: placeLine(v), city: v.city ?? "", n: 0 };
    c.n++;
    by.set(key, c);
  }
  return [...by.values()].sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

/** The first places on the list in different states, for when we do not know where the visitor is. */
export function pickAcrossStates(venues: PublicVenue[], max = 3): PublicVenue[] {
  const seen = new Set<string | null>();
  const picks: PublicVenue[] = [];
  for (const v of venues) {
    if (seen.has(v.region)) continue;
    seen.add(v.region);
    picks.push(v);
    if (picks.length === max) break;
  }
  return picks;
}

export function summarize(venues: PublicVenue[]): VenueSummary | null {
  if (venues.length === 0) return null;
  return {
    total: venues.length,
    states: new Set(venues.map((v) => v.region)).size,
    cities: countCities(venues).slice(0, 6),
    picks: pickAcrossStates(venues).map(({ slug, name, type, city, region }) => ({ slug, name, type, city, region })),
  };
}

/** Where one agave is listed, or null when no place lists it. */
export async function venueSummaryFor(slug: string): Promise<VenueSummary | null> {
  return summarize((await venuesOrNone()).filter((v) => v.species.includes(slug)));
}

/** Every city page, grouped by state in A to Z order, for the link list on Find it near you. */
export async function citiesByState(): Promise<{ state: string; cities: CityCount[] }[]> {
  const by = new Map<string, CityCount[]>();
  for (const c of countCities(await venuesOrNone())) {
    const code = c.key.slice(-2).toUpperCase();
    const state = STATE_NAMES[code] ?? code;
    by.set(state, [...(by.get(state) ?? []), c]);
  }
  return [...by]
    .map(([state, cities]) => ({ state, cities: cities.sort((a, b) => a.city.localeCompare(b.city)) }))
    .sort((a, b) => a.state.localeCompare(b.state));
}

const list = (items: string[]) => (items.length <= 1 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`);

/**
 * "Where can I find Tobalá mezcal?" for the agave page, answered from our own venue list and producer links.
 * Null when we know of nowhere. DRAFT copy, pending Siona's sign-off.
 */
export function whereToFindFaq(name: string, venues: VenueSummary | null, usProducers: number): { q: string; a: string } | null {
  const parts: string[] = [];
  if (venues) {
    parts.push(
      venues.total === 1
        ? `One place on our US map lists ${name}.`
        : `${venues.total} bars, restaurants and shops on our US map list ${name}${venues.states > 1 ? `, across ${venues.states} states` : ""}.`,
    );
    const top = venues.cities.filter((c) => c.n > 1).slice(0, 3).map((c) => c.city);
    if (top.length > 1) parts.push(`${list(top)} have the most.`);
  }
  if (usProducers > 0) {
    parts.push(`${usProducers} ${usProducers === 1 ? "producer sells" : "producers sell"} ${name} mezcal in the US, with links on this page.`);
  }
  return parts.length ? { q: `Where can I find ${name} mezcal?`, a: parts.join(" ") } : null;
}
