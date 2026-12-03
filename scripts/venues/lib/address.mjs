// Shared helper for licence linking.
// Street number plus first street word, for "same address" checks ("1080 E 10th Ave" -> "1080 10th").
export function addressKey(a) {
  const m = String(a ?? "").toLowerCase().replace(/[.,#]/g, " ").match(/^\s*(\d+[a-z]?)\s+(?:(?:n|s|e|w|north|south|east|west)\s+)?([a-z0-9]+)/);
  return m ? `${m[1]} ${m[2]}` : null;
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
