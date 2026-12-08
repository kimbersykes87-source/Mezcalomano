import { createClient } from "@supabase/supabase-js";
import { unstable_cache } from "next/cache";

/**
 * Public venue list for "Find it near you" and the species pages' "Where to find it" block.
 *
 * Reads published venues and their approved, unexpired species claims with the service key on the server only.
 * The tables have no public access (RLS, no policies); this is the one place their data leaves the database,
 * so it carries public fields only: never contact emails, licence numbers, reviewer notes or quoted menu lines
 * (menu lines name brands; the site names agaves, not brands). Cached for a day.
 */

export type VenueType = "bar" | "restaurant" | "store";

export interface PublicVenue {
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  region: string | null;
  type: VenueType;
  chain: "independent" | "chain" | "unknown";
  /** "licence": a state licence list confirms the venue; "website": its own website is the only source;
   *  "submitted": a drinker or the venue sent it and we approved it (DECISIONS 2026-12-08);
   *  "sales": state sales data shows the store bought the agaves (DECISIONS 2026-12-07). */
  tier: "licence" | "website" | "submitted" | "sales";
  lat: number;
  lng: number;
  website: string | null;
  /** The page the species were read from, when it is not the home page. */
  menuUrl: string | null;
  /** Date (YYYY-MM-DD) the menu or catalog was last read. */
  checked: string | null;
  /** A shop whose agave list we read from its own online shop. Says nothing about delivery. */
  onlineShop?: boolean;
  /** Species keys: deck slugs (tobala, tepextate) or extended species (x_lechuguilla). Never a group. Espadín is never listed. */
  species: string[];
}

export interface PublicVenueData {
  updated: string;
  venues: PublicVenue[];
}

/** Agaves outside the deck that can appear on a venue, with the deck pages they belong to. No groups: a bare
 *  "karwinskii" or "agave americana" line is never shown (DECISIONS 2026-12-05). */
export const SPECIES_GROUPS: Record<string, { name: string; pages: string[] }> = {
  x_lechuguilla: { name: "Lechuguilla", pages: [] },
};

/**
 * The deck card(s) a karwinskii line names, as the menu wrote it (decided 3 Dec 2026): Madrecuixe, Bicuixe,
 * Tobaziche, Barril or Cuishe. Each is its own agave; a bare "karwinskii" line is never shown (DECISIONS 2026-12-05).
 */
export function karwinskiiNames(line: string): string[] {
  const t = line.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const out = new Set<string>();
  if (/\bmadre\s?cuis?[hx]es?\b/.test(t)) out.add("madrecuixe");
  if (/\bbicuis?[hx]es?\b/.test(t)) out.add("bicuixe");
  if (/\btoba[sz]iches?\b/.test(t)) out.add("tobaziche");
  if (/\bbarril(es)?\b/.test(t)) out.add("barril");
  if (/(^|[^a-z])cuis?[hx]es?\b/.test(t.replace(/\bmadre\s+cuis?[hx]es?\b/g, ""))) out.add("cuishe");
  return [...out];
}

const PAGE = 1000;

async function readAll<T>(query: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>) {
  const out: T[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

type VenueRow = {
  id: string; slug: string; name: string; address: string | null; city: string | null; region: string | null;
  lat: number | null; lng: number | null; website: string | null; venue_type: string | null; chain_status: string | null;
  verification_tier: string | null; last_checked_at: string | null; first_seen_at: string | null;
};
type ClaimRow = { venue_id: string; species_slug: string | null; species_group: string | null; snapshot_id: string | null; line_text: string | null; source_kind: string | null };
type SnapshotRow = { id: string; venue_id: string; url: string; fetched_at: string };

async function load(): Promise<PublicVenueData> {
  // Local development without database keys: VENUES_FIXTURE points at a JSON file in the PublicVenueData shape.
  if (process.env.NODE_ENV !== "production" && process.env.VENUES_FIXTURE) {
    const { readFile } = await import("node:fs/promises");
    return JSON.parse(await readFile(process.env.VENUES_FIXTURE, "utf8")) as PublicVenueData;
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return { updated: new Date().toISOString(), venues: [] };
  const db = createClient(url, key, { auth: { persistSession: false } });
  const now = new Date().toISOString();

  const venues = await readAll<VenueRow>((a, b) => db.from("venues")
    .select("id, slug, name, address, city, region, lat, lng, website, venue_type, chain_status, verification_tier, last_checked_at, first_seen_at")
    .eq("status", "published").eq("country_code", "US").order("id").range(a, b));
  const claims = await readAll<ClaimRow>((a, b) => db.from("venue_claims")
    .select("venue_id, species_slug, species_group, snapshot_id, line_text, source_kind")
    .eq("state", "approved").or(`expires_at.is.null,expires_at.gt.${now}`).order("id").range(a, b));
  const snapshots = await readAll<SnapshotRow>((a, b) => db.from("venue_menu_snapshots")
    .select("id, venue_id, url, fetched_at").eq("status", "ok").order("id").range(a, b));

  const byVenue = new Map<string, ClaimRow[]>();
  for (const c of claims) {
    if (!byVenue.has(c.venue_id)) byVenue.set(c.venue_id, []);
    byVenue.get(c.venue_id)!.push(c);
  }
  const snapById = new Map(snapshots.map((s) => [s.id, s]));

  const out: PublicVenue[] = [];
  for (const v of venues) {
    if (v.lat == null || v.lng == null) continue;
    const mine = byVenue.get(v.id) ?? [];
    const keys = mine.flatMap((c) => {
      if (c.species_group === "cuishe_group") { const named = karwinskiiNames(c.line_text ?? ""); return named.length ? named : ["cuishe_group"]; }
      return [c.species_slug ?? c.species_group];
    });
    let species = [...new Set(keys.filter((s): s is string => !!s && s !== "espadin"))];
    // Species are always individual agaves, never groups (DECISIONS 2026-12-05): a line that only says "karwinskii" or
    // "agave americana" is never shown and never counts.
    species = species.filter((s) => !s.endsWith("_group"));
    // Same rule as the nightly check: at least two non-espadín agaves, the five karwinskii names counting
    // separately (DECISIONS 2026-12-04).
    if (species.length < 2) continue;
    const snaps = mine.map((c) => (c.snapshot_id ? snapById.get(c.snapshot_id) : undefined)).filter((s): s is SnapshotRow => !!s);
    snaps.sort((a, b) => b.fetched_at.localeCompare(a.fetched_at));
    const menu = snaps.find((s) => { try { return new URL(s.url).pathname.replace(/\/$/, "") !== ""; } catch { return false; } });
    const type: VenueType = v.venue_type === "store" ? "store" : v.venue_type === "bar" ? "bar" : "restaurant";
    out.push({
      slug: v.slug, name: v.name, address: v.address, city: v.city, region: v.region, type,
      chain: v.chain_status === "chain" ? "chain" : v.chain_status === "independent" ? "independent" : "unknown",
      tier: v.verification_tier === "licence" ? "licence" : v.verification_tier === "submitted" ? "submitted"
        : v.verification_tier === "sales_data" ? "sales" : "website",
      lat: v.lat, lng: v.lng, website: v.website?.startsWith("http") ? v.website : null,
      menuUrl: menu?.url?.startsWith("http") ? menu.url : null,
      // A submitted place shows the day it was sent ("Submitted on [date]"), never a later re-read. A sales data
      // store shows its latest qualifying purchase (kept in last_checked_at by the import).
      checked: (v.verification_tier === "submitted" ? v.first_seen_at
        : v.verification_tier === "sales_data" ? v.last_checked_at
        : snaps[0]?.fetched_at ?? v.last_checked_at)?.slice(0, 10) ?? null,
      onlineShop: type === "store" && mine.some((c) => c.source_kind === "catalog_product"),
      species,
    });
  }
  out.sort((a, b) => a.name.localeCompare(b.name));
  return { updated: now, venues: out };
}

export const getPublicVenues = unstable_cache(load, ["public-venues-v1"], { revalidate: 86400, tags: ["venues"] });

/** Whether visitors see the venue pages. Off by default; "1" turns it on. */
export function venuesLayerOn(): boolean {
  return process.env.NEXT_PUBLIC_VENUES_LAYER === "1";
}
