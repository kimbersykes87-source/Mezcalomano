// What a place's own website says it is called and where it is. Used for leads with no Overture match, which would
// otherwise reach the review queue named by their domain with the search city (Kimber 2026-12-23). Pure, no network.

import { leadsFromJsonLd } from "./stockists.mjs";
import { decodeEntities } from "./text.mjs";

const STATE_NAMES = {
  alabama: "AL", alaska: "AK", arizona: "AZ", arkansas: "AR", california: "CA", colorado: "CO", connecticut: "CT",
  delaware: "DE", "district of columbia": "DC", florida: "FL", georgia: "GA", hawaii: "HI", idaho: "ID", illinois: "IL",
  indiana: "IN", iowa: "IA", kansas: "KS", kentucky: "KY", louisiana: "LA", maine: "ME", maryland: "MD",
  massachusetts: "MA", michigan: "MI", minnesota: "MN", mississippi: "MS", missouri: "MO", montana: "MT", nebraska: "NE",
  nevada: "NV", "new hampshire": "NH", "new jersey": "NJ", "new mexico": "NM", "new york": "NY", "north carolina": "NC",
  "north dakota": "ND", ohio: "OH", oklahoma: "OK", oregon: "OR", pennsylvania: "PA", "rhode island": "RI",
  "south carolina": "SC", "south dakota": "SD", tennessee: "TN", texas: "TX", utah: "UT", vermont: "VT", virginia: "VA",
  washington: "WA", "west virginia": "WV", wisconsin: "WI", wyoming: "WY",
};
const CODES = new Set(Object.values(STATE_NAMES));

/** "KY", "ky" or "Kentucky" to "KY"; anything else is null. */
export function stateCode(value) {
  const s = typeof value === "string" ? value.trim() : "";
  return CODES.has(s.toUpperCase()) ? s.toUpperCase() : STATE_NAMES[s.toLowerCase()] ?? null;
}

const clean = (v) => (typeof v === "string" ? decodeEntities(v).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 120) : "") || null;

function siteName(html) {
  const tag = String(html).match(/<meta\b[^>]*\bproperty=["']og:site_name["'][^>]*>/i)?.[0];
  return clean(tag?.match(/\bcontent=(["'])(.*?)\1/i)?.[2]);
}

/**
 * Name and address from a site's schema.org data, else the name from og:site_name. A site that lists more than one
 * street address (a chain) gives no address: we cannot tell which one the lead is.
 */
export function siteDetails(htmls) {
  const places = htmls.flatMap((h) => leadsFromJsonLd(h ?? ""));
  const located = places
    .map((p) => ({ name: clean(p.name), address: clean(p.address), city: clean(p.city), region: stateCode(p.state) }))
    .filter((p) => p.address && p.city && p.region);
  const streets = new Set(located.map((p) => `${p.address}|${p.city}`.toLowerCase()));
  const one = streets.size === 1 ? located[0] : null;
  const name = one?.name ?? htmls.map(siteName).find(Boolean) ?? (streets.size ? null : clean(places[0]?.name));
  return { name: name ?? null, address: one?.address ?? null, city: one?.city ?? null, region: one?.region ?? null };
}
