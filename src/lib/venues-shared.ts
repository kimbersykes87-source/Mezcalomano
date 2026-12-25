import type { PublicVenue } from "@/lib/venues-public";

/** Helpers shared by Find it near you, the place and city pages, and the species pages. Safe on server and client. */

export type Point = { lat: number; lng: number };

export const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "Washington, DC", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

export function miles(a: Point, b: Point): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}
export const fmtMiles = (m: number) => (m < 10 ? `${m.toFixed(1)} mi` : `${Math.round(m).toLocaleString("en-US")} mi`);
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export const typeLabel = (v: Pick<PublicVenue, "type">) => (v.type === "store" ? "Shop" : v.type === "bar" ? "Bar" : "Restaurant");
export const placeLine = (v: Pick<PublicVenue, "city" | "region">) => [v.city, v.region].filter(Boolean).join(", ");
export const hostOf = (u: string) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };

/** URL key for a city page: "chicago-il". Null when the venue has no city or state. */
export function cityKey(v: Pick<PublicVenue, "city" | "region">): string | null {
  if (!v.city || !v.region) return null;
  const c = fold(v.city).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return c ? `${c}-${v.region.toLowerCase()}` : null;
}

/** URL key for a whole state: "arizona", "new-mexico". */
const stateSlug = (name: string) => fold(name).replace(/[^a-z0-9]+/g, "-");
/** The state code a key such as "arizona" stands for, or null. City keys always end in a state code, so the two never mix. */
export const stateFromKey = (key: string): string | null =>
  Object.entries(STATE_NAMES).find(([, name]) => stateSlug(name) === key.toLowerCase())?.[0] ?? null;

/** Is a place inside a search scope: a state code ("AZ") or a city key ("chicago-il")? */
export const inScope = (v: Pick<PublicVenue, "city" | "region">, scope: string): boolean =>
  scope in STATE_NAMES ? v.region === scope : cityKey(v) === scope;

/** Same business in more than one place: same name, ignoring case, accents and punctuation. */
export const chainKey = (v: Pick<PublicVenue, "name">) => fold(v.name).replace(/[^a-z0-9]+/g, "");

/** Apple Maps on iPhones and iPads, Google Maps everywhere else. */
export function isAppleDevice(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}
export function directionsUrl(v: Pick<PublicVenue, "name" | "address" | "city" | "region" | "lat" | "lng">, apple: boolean): string {
  const q = `${v.name} ${v.address ?? placeLine(v)}`;
  return apple
    ? `https://maps.apple.com/?q=${encodeURIComponent(v.name)}&daddr=${v.lat},${v.lng}`
    : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(q)}`;
}

export function checkedLine(v: Pick<PublicVenue, "checked" | "type"> & { tier?: PublicVenue["tier"]; region?: string | null }): string | null {
  if (!v.checked) return null;
  const dt = new Date(`${v.checked}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  // DRAFT wording (Kimber 2026-12-08), pending Siona's sign-off.
  if (v.tier === "sales") {
    // DECISIONS 2026-12-07 wording. Iowa publishes store purchases; Ohio sent stock on hand per store (records
    // request, 2026-12-24), so its line says in stock rather than bought.
    const month = dt.toLocaleDateString("en-US", { month: "long", year: "numeric", timeZone: "UTC" });
    if (v.region === "OH") return `In stock at this store in ${month}, Ohio state stock data`;
    const state = v.region === "IA" ? "Iowa" : "State";
    return `Bought by this store in ${month}, ${state} state sales data`;
  }
  if (v.tier === "submitted") return `Submitted on ${dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`;
  return v.type === "store"
    ? `Listed on their website on ${dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`
    : `Menu checked ${dt.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`;
}

/** A shop whose agave list came from its own online shop (every shop so far). Older data without the flag: shops. */
export const hasOnlineShop = (v: Pick<PublicVenue, "type" | "onlineShop">) => v.type === "store" && v.onlineShop !== false;

/** An agave as Find it near you shows it: its deck name, card image and one line about it. */
/** What the map and place pages show for an agave: deck name, card image, nickname and the deck's three tasting words. */
export type AgaveInfo = { name: string; img: string | null; nickname: string | null; taste: string[]; page: boolean };

/** Saved places: kept in this browser only (localStorage), shared by the map and the place pages. */
export const SAVED_KEY = "mz-find-saved";
export function readSaved(): string[] {
  try { const v = JSON.parse(localStorage.getItem(SAVED_KEY) ?? "[]"); return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []; } catch { return []; }
}
export function writeSaved(list: string[]) {
  try { localStorage.setItem(SAVED_KEY, JSON.stringify(list)); } catch { /* storage off */ }
}

/** Few enough places that we call it out ("Only 6 places in the US"). */
export const RARE_MAX = 10;
