// Shared helper for licence linking.
// Street number plus first street word, for "same address" checks ("1080 E 10th Ave" -> "1080 10th").
export function addressKey(a) {
  const m = String(a ?? "").toLowerCase().replace(/[.,#]/g, " ").match(/^\s*(\d+[a-z]?)\s+(?:(?:n|s|e|w|north|south|east|west)\s+)?([a-z0-9]+)/);
  return m ? `${m[1]} ${m[2]}` : null;
}

/**
 * A geocoder-friendly form of a US street address: drops suite and unit parts and the ZIP+4 extension, which
 * OpenStreetMap search often fails on ("1765 N Elston Ave Ste 107, Chicago, IL 60642-1501" -> "1765 N Elston Ave, Chicago, IL 60642").
 * The house number stays, so the result is never just a street centroid.
 */
export function geocodeAddress(a) {
  return String(a ?? "")
    .replace(/\s*(?:,\s*)?\b(?:ste|suite|unit|apt|fl|floor|bldg|building|rm|room|space|spc)\b\.?\s*#?\s*[\w-]+/gi, "")
    .replace(/\s*#\s*[\w-]+/g, "")
    .replace(/\b(\d{5})-\d{4}\b/g, "$1")
    .replace(/\s+,/g, ",")
    .replace(/\s{2,}/g, " ")
    .trim();
}

import { nameScore } from "./website_finder.mjs";

/**
 * Is a licence at the same street address really this venue? Shopping centres and office buildings share one
 * address, so a different trading name there is usually a different business (29 Nov audit: a bar matched a
 * Whole Foods and a wedding venue). Accept when the names overlap, or when the licence is a hotel's (bars
 * inside hotels pour under the hotel licence). Everything else goes to a person.
 */
// Trade words that say what a place is, not which place it is ("The Liquor Bros" and "Lenas Liquor" share only "liquor").
const GENERIC = /\b(the|liquors?|wines?|spirits?|beverages?|bottle|shop|store|market|warehouse|express|outlet|depot|world|discount|mart|cellars?|deli|bar|grill|restaurant|cantina|kitchen|cocina|taqueria|tavern|pub|lounge|cafe|co|inc|llc|corp|and)\b/gi;
export const distinctive = (n) => String(n ?? "").replace(GENERIC, " ").replace(/\s+/g, " ").trim();
export function sameAddressOk(venueName, licence) {
  const v = distinctive(venueName);
  if (v && (nameScore(v, distinctive(licence.name)) >= 0.34 || nameScore(v, distinctive(licence.legal_name ?? "")) >= 0.34)) return true;
  return /\b(hotel|inn|resort|suites|lodge)\b/i.test(String(licence.name ?? ""));
}
