#!/usr/bin/env node
// Google discovery, free tier only (Kimber 2026-12-08: "Never incur a cost").
//
//   node scripts/venues/google_leads.mjs [--search=140] [--check=25] [--dry-run]
//   node scripts/venues/google_leads.mjs --cities=scripts/venues/seeds/london_areas.csv --region=GB --queries="mezcal bar|tequila bar|mezcal shop"
//     (abroad: --region is the Text Search regionCode; the cities file is city,state with the state column holding the metro, e.g. London)
//
// 1. search: Places API (New) Text Search with the field mask "places.id,nextPageToken" only. That is the
//    Text Search Essentials (IDs Only) SKU, which Google does not charge for. Never add a field to SEARCH_MASK:
//    any other field moves every call to a paid SKU. Cities come from seeds/us_cities.csv, two queries each.
// 2. check: Place Details for at most --check leads a run (Google's free monthly allowance for that SKU is
//    1,000; the project quota is capped at 30 a day as a second guard). Only the website is used, and only to
//    read the place's own site; the evidence (agaves) always comes from that site, never from Google.
//
// Google terms: place IDs may be stored indefinitely; other Google content may not be cached. So venue_leads
// keeps the place ID, the query, the outcome and the site's own domain (read from the site, not shown as
// Google data). Names, addresses and pins for a new place come from its own website and Nominatim later.
//
// Needs GOOGLE_PLACES_KEY, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Table: venue_leads (migration
// 20261208103508_venue_leads.sql).

import fs from "node:fs";
import { buildAliasTable } from "./lib/aliases.mjs";
import { politeGet, pickMenuLinks } from "./lib/http.mjs";
import { fetchShopRange, summarizeRange } from "./lib/shop_range.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { fetchPage } from "./lib/menu_fetch.mjs";
import { websiteDomain, isAggregatorDomain } from "./lib/resolve.mjs";
import { getClient, parseArgs } from "./lib/stage.mjs";

export const SEARCH_MASK = "places.id,nextPageToken"; // IDs Only: the free SKU. Do not add fields.
export const DETAILS_MASK = "websiteUri,types,businessStatus";
export const QUERIES = ["mezcal bar", "mezcal liquor store"];
const API = "https://places.googleapis.com/v1";

export function queriesFor(cities, queries = QUERIES) {
  return cities.flatMap(({ city, state }) => queries.map((q) => ({ key: `${q} in ${city}, ${state}`, city, state })));
}

/** Venues already on the map per "city|ST" (lowercase), so empty cities go first (Kimber 2026-12-08). */
export const cityKey = (city, state) => `${String(city ?? "").trim().toLowerCase()}|${String(state ?? "").trim().toUpperCase()}`;

/** Stable sort: fewest published venues first; ties keep their list order. */
export function byCoverage(items, counts) {
  return items.map((x, i) => ({ x, i, n: counts.get(cityKey(x.city, x.state ?? x.region)) ?? 0 }))
    .sort((a, b) => a.n - b.n || a.i - b.i).map((r) => r.x);
}

/** Check order: states with the fewest published venues first (Ohio and Virginia had none on 14 Dec 2026),
 *  then the emptiest cities, then list order. */
export function byStateCoverage(items, counts) {
  const perState = new Map();
  for (const [k, n] of counts) { const st = k.split("|")[1]; perState.set(st, (perState.get(st) ?? 0) + n); }
  return items.map((x, i) => {
    const st = String(x.state ?? x.region ?? "").trim().toUpperCase();
    return { x, i, s: perState.get(st) ?? 0, n: counts.get(cityKey(x.city, st)) ?? 0 };
  }).sort((a, b) => a.s - b.s || a.n - b.n || a.i - b.i).map((r) => r.x);
}

async function coverage(db) {
  const counts = new Map();
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("venues").select("city, region").eq("status", "published").eq("country_code", "US").range(from, from + 999);
    if (error) throw new Error(error.message);
    for (const v of data ?? []) { const k = cityKey(v.city, v.region); counts.set(k, (counts.get(k) ?? 0) + 1); }
    if (!data || data.length < 1000) return counts;
  }
}

export function readCities(file = "scripts/venues/seeds/us_cities.csv") {
  return fs.readFileSync(file, "utf8").trim().split("\n").slice(1).map((l) => {
    const [city, state] = l.split(",");
    return { city: city.trim(), state: state.trim() };
  });
}

/** Store when Google types it as a liquor store, otherwise a bar or restaurant menu. */
export function leadType(types = []) {
  return types.includes("liquor_store") ? "store" : types.includes("restaurant") && !types.includes("bar") ? "restaurant" : "bar";
}

async function searchText(key, textQuery, pageToken, regionCode = "US") {
  const r = await fetch(`${API}/places:searchText`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Goog-Api-Key": key, "X-Goog-FieldMask": SEARCH_MASK },
    body: JSON.stringify({ textQuery, regionCode, pageSize: 20, ...(pageToken ? { pageToken } : {}) }),
  });
  if (!r.ok) throw new Error(`searchText ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function details(key, id) {
  const r = await fetch(`${API}/places/${encodeURIComponent(id)}`, { headers: { "X-Goog-Api-Key": key, "X-Goog-FieldMask": DETAILS_MASK } });
  if (!r.ok) throw new Error(`details ${r.status}: ${(await r.text()).slice(0, 200)}`);
  return r.json();
}

async function checkSite(url, type, table) {
  if (type === "store") {
    // The shop's whole mezcal range (lib/shop_range.mjs), not only the page it lands on. A bot check is unreadable.
    const range = await fetchShopRange(url, politeGet);
    if (range.ok) { const s = summarizeRange(range.products, table); return { readable: true, species: s.agaves, qualifies: s.agaves.length >= 2 }; }
    if (range.botCheck) return { readable: false, reason: "bot_check", species: [] };
  }
  const home = await politeGet(url);
  if (!home.ok) return { readable: false, reason: home.reason, species: [] };
  const pages = [{ html: home.text }];
  for (const link of pickMenuLinks(home.text ?? "", url, 3)) {
    const p = await fetchPage(link);
    if (p.ok && (p.text || p.html)) pages.push({ html: p.html, text: p.format === "pdf" ? p.text : undefined, format: p.format });
  }
  const species = new Set();
  for (const p of pages) for (const s of analyzeMenu({ html: p.html, text: p.text, format: p.format === "pdf" ? "pdf" : "html" }, table).distinctNonEspadin) species.add(s);
  return { readable: true, species: [...species], qualifies: species.size >= 2 };
}

async function main() {
  const args = parseArgs();
  const maxSearch = Number(args.search ?? 140), maxCheck = Number(args.check ?? 25), dry = Boolean(args["dry-run"]);
  const region = String(args.region ?? "US").toUpperCase();
  if (!/^[A-Z]{2}$/.test(region)) throw new Error(`--region must be a two letter country code, got ${region}`);
  const queries = args.queries ? String(args.queries).split("|").map((q) => q.trim()).filter(Boolean) : QUERIES;
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) throw new Error("GOOGLE_PLACES_KEY is not set");
  const db = getClient();

  // 1. Search: next cities not searched in the last 90 days.
  const { data: done, error: dErr } = await db.from("venue_lead_searches").select("query").gt("searched_at", new Date(Date.now() - 90 * 864e5).toISOString());
  if (dErr) throw new Error(dErr.message);
  const skip = new Set((done ?? []).map((d) => d.query));
  const counts = await coverage(db);
  const todo = queriesFor(byCoverage(readCities(args.cities), counts), queries).filter((q) => !skip.has(q.key));
  let calls = 0, found = 0;
  for (const q of todo) {
    if (calls >= maxSearch) break;
    const ids = [];
    let token;
    do {
      const res = await searchText(key, q.key, token, region);
      calls++;
      for (const p of res.places ?? []) ids.push(p.id);
      token = res.nextPageToken;
      if (token) await new Promise((r) => setTimeout(r, 2000));
    } while (token && calls < maxSearch);
    found += ids.length;
    if (dry) { console.log(q.key, ids.length); continue; }
    if (ids.length) {
      const { error } = await db.from("venue_leads").upsert(ids.map((id) => ({ place_id: id, query: q.key, city: q.city, region: q.state })), { onConflict: "place_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
    }
    await db.from("venue_lead_searches").upsert({ query: q.key, searched_at: new Date().toISOString(), results: ids.length });
  }
  console.log(`search: ${calls} calls, ${found} place ids`);

  // 2. Check: a few unchecked leads read through their own website.
  // Every unchecked lead, not only the oldest 2,000, so an empty state reaches the front however late it was searched.
  const pool = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("venue_leads").select("place_id, city, region").is("checked_at", null).order("found_at").range(from, from + 999);
    if (error) throw new Error(error.message);
    pool.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }
  const leads = byStateCoverage(pool, counts).slice(0, maxCheck);
  const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
  const tally = {};
  for (const l of leads ?? []) {
    let outcome = "no_site", domain = null, venueId = null, species = [];
    const d = await details(key, l.place_id);
    if (d.businessStatus && d.businessStatus !== "OPERATIONAL") outcome = "closed";
    else if (d.websiteUri) {
      domain = websiteDomain(d.websiteUri);
      if (!domain || isAggregatorDomain(domain)) outcome = "no_site";
      else {
        const { data: v } = await db.from("venues").select("id").eq("website_domain", domain).limit(1);
        if (v?.length) { outcome = "already_listed"; venueId = v[0].id; }
        else {
          const r = await checkSite(d.websiteUri, leadType(d.types), table);
          species = r.species ?? [];
          outcome = !r.readable ? "unreadable" : r.qualifies ? "qualifies" : species.length ? "one_agave" : "no_agaves";
        }
      }
    }
    tally[outcome] = (tally[outcome] ?? 0) + 1;
    if (!dry) await db.from("venue_leads").update({ checked_at: new Date().toISOString(), outcome, website_domain: domain, venue_id: venueId, species, lead_type: leadType(d.types) }).eq("place_id", l.place_id);
  }
  console.log("check:", JSON.stringify(tally));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e.message); process.exit(1); });
