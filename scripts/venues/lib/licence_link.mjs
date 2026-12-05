// Link one live place to a state licence record, and say why when nothing links.
// Pure functions, no network. Used by match_live.mjs (second pass, 5 Dec 2026).
//
// A link counts for the licence tier only when the licence sits at the place: website domain, name within 100 m,
// or the same street address (number, street word and ZIP) under a name that agrees. Everything else is a reason.

import { haversineM, nameScore } from "./website_finder.mjs";
import { addressKey, distinctive } from "./address.mjs";

// The ZIP at the end of a one-line address ("..., NY 10018", "..., CA 90706-6221, USA"); a leading street number never counts.
export const zipOf = (a) => (String(a ?? "").match(/[^\d](\d{5})(?:-\d{4})?\s*(?:,?\s*(?:USA|US|United States))?\s*$/i) || [])[1] ?? null;
const root = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return null; } };
// A by-the-drink licence that also allows package sales (Florida plain 4COP) fits a shop too.
const fits = (place, r) => (place.venue_type === "store" ? r.venue_type === "store" || r.package_sales === true : r.venue_type !== "store");

// Names as letters only: apostrophes, hyphens and spaces go, a closing plural s goes ("Don's Liquors" = "DONS LIQUOR",
// "Amster Wine" = "AMSTERWINE", "daydreamer" = "Day Dreamer", "Pogo's" = "PO-GO'S").
const squash = (n) => String(n ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/['’`]s\b/g, "s")
  .replace(/[^a-z0-9 ]+/g, "").replace(/\s+/g, " ").trim();
const compact = (n) => squash(n).split(" ").map((t) => t.replace(/s$/, "")).join("");
/** Do a place name and a licence's trading or legal name name the same business? */
export function namesAgree(placeName, licence) {
  const a = compact(distinctive(squash(placeName)));
  for (const n of [licence.name, licence.legal_name]) {
    const b = compact(distinctive(squash(n)));
    if (a.length < 3 || b.length < 3) continue;
    if (a === b) return true;
    if (a.length < 4 || b.length < 4) continue;
    // One name inside the other counts only when it is most of the longer one ("amster" in "amsterwine", not
    // "chamber" in a pizzeria's long legal name on the same street).
    const [s, l] = a.length <= b.length ? [a, b] : [b, a];
    if (s.length >= 6 && l.includes(s) && s.length / l.length >= 0.6) return true;
  }
  return false;
}
const HOTEL = /\b(hotel|inn|resort|suites|lodge)\b/i;
const streetNo =(a) => (String(a ?? "").match(/^\s*(\d+)/) || [])[1] ?? null;

/**
 * @param {object} place { name, address, lat, lng, website_domain, venue_type }
 * @param {object[]} licences adapted records for the place's state (some with lat/lng)
 * @param {{legalNamesOnly?: boolean}} [opts] legalNamesOnly: the list carries no trading names (Georgia)
 * @returns {{how: string, licence?: object, distance_m?: number}} how is one of
 *   website | name_and_distance | same_address (these link) or other_type | address_only | candidate | name_elsewhere | none.
 */
export function linkPlace(place, licences, opts = {}) {
  const dom = place.website_domain ? place.website_domain.replace(/^www\./, "") : null;
  if (dom) {
    const w = licences.find((r) => r.website && root(r.website) === dom);
    if (w) return { how: "website", licence: w };
  }
  const zip = zipOf(place.address), ak = addressKey(place.address);
  const near = place.lat == null ? [] : licences.filter((r) => r.lat != null && fits(place, r))
    .map((r) => ({ r, d: haversineM(Number(place.lat), Number(place.lng), r.lat, r.lng), s: nameScore(place.name, r.name) }))
    .filter((x) => x.d <= 100).sort((a, b) => b.s - a.s || a.d - b.d);
  const named = near.find((x) => x.s >= 0.67 || namesAgree(place.name, x.r));
  if (named) return { how: "name_and_distance", licence: named.r, distance_m: Math.round(named.d) };
  // Same address, checked on the text (works without a geocode): street number, first street word and ZIP.
  if (ak && zip) {
    const same = licences.filter((r) => fits(place, r) && r.zip === zip && addressKey(r.address) === ak);
    // Names must agree; one shared word is not enough at a shared address ("Beverage Shoppe" is not "Barrel Shoppe").
    // A hotel's licence still covers a bar inside it.
    const ok = same.find((r) => namesAgree(place.name, r) || (place.venue_type !== "store" && HOTEL.test(r.name ?? "")));
    if (ok) return { how: "same_address", licence: ok };
  }
  // Same street number under the same name, street written another way ("N Penn Ave" for "N Pennsylvania Ave") or a
  // neighbouring ZIP in the same area (first three digits).
  const no = streetNo(place.address);
  if (no && zip) {
    const alt = licences.find((r) => fits(place, r) && streetNo(r.address) === no && r.zip?.slice(0, 3) === zip.slice(0, 3)
      && namesAgree(place.name, r));
    if (alt) return { how: "same_address", licence: alt, note: "street or ZIP written differently" };
  }
  if (ak && zip) {
    // The place's own name at its own address, but under a licence of the other kind (a bar holding an off-sale
    // licence, a shop holding a by-the-drink one). Not linked: the venue type or the licence rule needs a person.
    const other = licences.find((r) => !fits(place, r) && r.zip === zip && addressKey(r.address) === ak && namesAgree(place.name, r));
    if (other) return { how: "other_type", licence: other, note: "licence type differs from venue type" };
    const same = licences.filter((r) => fits(place, r) && r.zip === zip && addressKey(r.address) === ak);
    // Lists with no trading name (Georgia: legal names only) cannot agree on names. One licence of the right kind at the
    // exact address is reported apart, as address_only, for a person to accept or not; it does not link.
    if (opts.legalNamesOnly && same.length === 1) return { how: "address_only", licence: same[0], note: "only licence at the address; list has legal names only" };
    if (same[0]) return { how: "candidate", licence: same[0], note: "same address, other name" };
  }
  if (near[0] && near[0].d <= 60) return { how: "candidate", licence: near[0].r, distance_m: Math.round(near[0].d), note: "nearby, other name" };
  // The name is on the list but at another address (moved, second location, mailing address).
  const el = licences.find((r) => fits(place, r) && (!zip || !r.zip || r.zip.slice(0, 3) === zip.slice(0, 3)) && namesAgree(place.name, r));
  if (el) return { how: "name_elsewhere", licence: el };
  return { how: "none" };
}

export const LINKED = new Set(["website", "name_and_distance", "same_address"]);

/**
 * Look for the place in the raw (unfiltered) rows of the state's list, to tell a beer and wine licence or a lapsed one
 * from a place that is simply not on the list. Field names differ by state, so the search runs on the row's text.
 * @returns {object|null} { type, status, expires } fields of the best raw row, or null.
 */
export function findRaw(place, rawRows) {
  const zip = zipOf(place.address), ak = addressKey(place.address);
  const toks = distinctive(squash(place.name)).split(" ").filter((t) => t.length > 2);
  if (!toks.length) return null;
  let best = null, bestScore = 0;
  for (const row of rawRows) {
    const text = squash(Object.values(row).filter((v) => typeof v === "string" || typeof v === "number").join(" | "));
    if (zip && !text.includes(zip)) continue;
    // The name must be there: an address alone can be another business in the same building.
    if (!toks.every((t) => new RegExp(`\\b${t}s?\\b`).test(text))) continue;
    const s = 2 + (ak && new RegExp(`\\b${ak.split(" ")[0]}\\b.{0,12}\\b${ak.split(" ")[1]}\\b`).test(text) ? 2 : 0);
    if (s > bestScore) { best = row; bestScore = s; }
  }
  if (!best) return null;
  const pick = (re, not = /^$/) => Object.entries(best).filter(([k]) => re.test(k) && !not.test(k)).map(([, v]) => String(v ?? "").trim()).filter(Boolean).join(" / ");
  return { type: pick(/type|class|description|privilege|series|credential|_list/i, /status|date/i), status: pick(/status|expired/i),
    expires: pick(/expir/i), at_address: bestScore === 4 };
}

/** Sort a raw hit into a reason. */
export function rawReason(hit, today) {
  if (!hit) return "not_on_list";
  const t = hit.type.toLowerCase(), st = hit.status.toLowerCase();
  if (/(inactive|expired|cancel|revok|surrender|closed|suspend|pending|^no$)/.test(st)) return "lapsed_or_pending";
  const exp = (hit.expires.match(/\d{4}-\d{2}-\d{2}/) || [])[0];
  if (exp && exp < today) return "lapsed_or_pending";
  if (/beer|wine|\bbw\b|\bb&w\b|malt|\b(2cop|1cop|2aps|2ps|40|41|20)\b/.test(t)) return "beer_and_wine_only";
  return "other_licence_type";
}
