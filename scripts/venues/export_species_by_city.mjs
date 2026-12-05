#!/usr/bin/env node
// Agave in the City export: one row per city and non-espadín species from the 29 Nov city sweeps, re-analysed
// offline from saved menu text with the current matcher. No venue names or URLs in the output.
//   venues_counted    distinct venues with a line that counted on its own
//   venues_listed     venues whose only counted line was a bare name inside a counted list
//   venues_mentioned  venues that only named the species without a countable line
//   stores_listing    of the counted venues, stores whose website lists a product of that species (never "in stock")
// Cities also roll up into the 40 Agave in the City cities (data/aitc_40_cities.json) as "<City> (metro)" rows.
// Each venue is placed once per species, in its strongest column. Dropped: tequila lines and sections, wine and
// sherry regions, venue names and page titles, and the other false-match rules. Ensembles count once per species.
// Usage: node scripts/venues/export_species_by_city.mjs out.csv   (NODE_USE_ENV_PROXY=1 to date PDFs)

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { buildAliasTable, toSlug } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { politeGet } from "./lib/http.mjs";

const out = process.argv[2] || ".cache/venues/species_by_city.csv";
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const D = path.resolve(".cache/venues/city");
const TEXT = path.resolve(".cache/venues/menu_text");
const NOW = new Date();
const DROP = new Set(["tequila_line", "tequila_section", "venue_name_or_title", "weber_azul_without_mezcal_listing",
  "strict_word_needs_mezcal_on_line", "verde_is_salmiana_here"]);
const WINE = /(la\s*mancha|castilla\s*y\s*le[oó]n|\bspain\b|\besp\b|tempranillo|\bcava\b|manzanilla|sherry|\bvino\b|\bwine\b|rioja|ribera|bodega)/i;
const LIFTABLE = new Set(["ambiguous_word_no_context", "no_listing_signal"]);
const NYC = new Set(["New York", "Brooklyn", "Bronx", "Astoria", "Long Island City", "Queens"]);
const BAY = new Set(["San Francisco", "Berkeley", "Oakland", "San Jose"]);

// Overture's region codes are not unique worldwide (WA is also Western Australia, NH Noord-Holland, SC Santa Catarina),
// so the national extract pulled in foreign places. Those are dropped here by place id, or by a city name that only
// occurs outside the US (Common Crawl records carry a city, not a place id).
const NON_US_IDS = new Set(fs.existsSync(".cache/venues/non_us_place_ids.json") ? JSON.parse(fs.readFileSync(".cache/venues/non_us_place_ids.json", "utf8")) : []);
const NON_US_CITY = new Set(fs.existsSync(".cache/venues/non_us_city_keys.json") ? JSON.parse(fs.readFileSync(".cache/venues/non_us_city_keys.json", "utf8")) : []);
const foreign = (placeId, city, state) => NON_US_IDS.has(placeId) || NON_US_CITY.has(`${(city ?? "").trim().toLowerCase()}|${state}`);

// One record per venue (pass 1 and pass 2 runs; a site seen twice is one venue).
const venues = new Map();
for (const f of fs.readdirSync(D).filter((x) => /^run_.*_reanalysed\.json$/.test(x))) {
  for (const v of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) {
    if (!v.text_id || venues.has(v.text_id) || foreign(v.place_id, v.city, v.state)) continue;
    venues.set(v.text_id, { id: v.text_id, city: v.city, state: v.state, name: v.name ?? "", verified: Boolean(v.qualifies) });
  }
}

// PDF dates are cached between runs (a week) so re-exports do not re-ask every host.
const PDF_CACHE = ".cache/venues/pdf_fresh.json";
const pdfFresh = new Map();
const pdfCached = fs.existsSync(PDF_CACHE) ? JSON.parse(fs.readFileSync(PDF_CACHE, "utf8")) : {};
for (const [u, v] of Object.entries(pdfCached)) if ((NOW - new Date(v.at)) / 86400000 <= 7) pdfFresh.set(u, v.ok);
async function fresh(url, kind) {
  if (kind !== "pdf_text") return true;
  if (pdfFresh.has(url)) return pdfFresh.get(url);
  let ok = true;
  const r = await politeGet(url);
  if (r.ok && r.lastModified) ok = (NOW - new Date(r.lastModified)) / 86400000 <= 365;
  pdfFresh.set(url, ok);
  pdfCached[url] = { ok, at: NOW.toISOString() };
  return ok;
}

// Agave karwinskii goes by five deck names, each its own agave; the name the line used picks it. A line that only says
// "karwinskii" names no agave and is left out (DECISIONS 2026-12-05: species are always individual, never groups).
const KARWINSKII = [
  [/madre\s*-?\s*cui(x|sh)e/i, "madrecuixe", "Madrecuixe"], [/bicui(x|sh)e/i, "bicuixe", "Bicuixe"],
  [/toba(z|s)iche/i, "tobaziche", "Tobaziche"], [/\bbarril(es)?\b/i, "barril", "Barril"], [/\bcui(x|sh)es?\b/i, "cuishe", "Cuishe"],
];
function karwinskiiForm(text) {
  const t = (text ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  for (const [re, key, label] of KARWINSKII) if (re.test(t)) return { key, label };
  return null;
}

// rank: counted 3, listed 2, mentioned 1
const hits = []; // { venue, label, rank, line, url, kind }
for (const v of venues.values()) {
  const file = path.join(TEXT, `${v.id}.json`);
  if (!fs.existsSync(file)) continue;
  const nameRe = v.name ? new RegExp(v.name.replace(/[^\p{L}\p{N} ]/gu, " ").trim().split(/\s+/).filter((w) => w.length > 3).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") || "^$", "i") : /^$/;
  for (const s of JSON.parse(fs.readFileSync(file, "utf8"))) {
    if (!s.text) continue;
    const r = analyzeMenu({ text: s.text, format: s.kind === "pdf_text" ? "pdf" : "html" }, table);
    for (const c of r.claims) {
      if (c.angustifolia_variant && !c.counts && c.species_slug !== "castilla") continue;
      if (c.reasons.some((x) => DROP.has(x)) || WINE.test(c.line_text)) continue;
      let rank;
      if (c.counts && c.lifted_by) rank = 2;
      else if (c.counts) rank = 3;
      else if (c.reasons.length && c.reasons.every((x) => LIFTABLE.has(x) || x === "multi_species_line" || x === "marketing_or_prose" || x === "cocktail_mention")) rank = 1;
      else continue;
      // Castilla is an angustifolia variant: it never verifies a venue, but a real pour is still a counted line here.
      if (c.species_slug === "castilla" && rank === 1 && c.features?.price) rank = 3;
      const form = c.species_group === "cuishe_group" ? karwinskiiForm(c.matched_alias || c.line_text) : null;
      if (!form && !c.species_slug && String(c.species_group ?? "").endsWith("_group")) continue;   // bare shared name: no agave
      hits.push({ v, label: form ? form.label : c.species_name, key: form ? form.key : c.species_slug || c.species_group, rank, line: c.line_text, url: s.url, kind: s.kind, nameInLine: nameRe.test(c.line_text) });
    }
  }
}

const groups = new Map();
function addTo(city, state, h) {
  const k = `${city}|${state}|${h.key}`;
  if (!groups.has(k)) groups.set(k, { city, state, species: h.label, key: h.key, best: new Map(), lines: [] });
  const g = groups.get(k);
  g.best.set(h.v.id, Math.max(g.best.get(h.v.id) ?? 0, h.rank));
  if (h.rank >= 2) g.lines.push(h);
}
// Stores: catalog and sitemap reads (city_stores.mjs, cc_verify.mjs). A store's counted listing is rank 3;
// store wording is "Listed on their website", never stock. Venue ids are prefixed so they never clash with bars.
const LABEL = new Map();
for (const r of Papa.parse(fs.readFileSync("data/Species_Final - Website.csv", "utf8"), { header: true, skipEmptyLines: true }).data) LABEL.set(toSlug(r.common_name), r.common_name);
for (const h of hits) LABEL.set(h.key, h.label);
const storeRecs = [];
for (const f of fs.readdirSync(D).filter((x) => /^stores_.*\.json$/.test(x))) for (const r of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) if (!foreign(r.place_id, r.locality, r.state)) storeRecs.push({ id: `store:${r.host}`, city: r.locality, state: r.state, lines: r.evidence?.lines ?? [], species: r.evidence?.species ?? [], verified: r.verified });
const ccFiles = fs.readdirSync(".cache/venues").filter((d) => /^cc(\d+|_\d{4}_\d{2})?$/.test(d)).map((d) => `.cache/venues/${d}/cc_verified.json`).filter((f) => fs.existsSync(f));
for (const ccFile of ccFiles) for (const r of JSON.parse(fs.readFileSync(ccFile, "utf8"))) {
  if (r.type !== "store" || !r.where) continue;
  const [city, state] = r.where.split(";")[0].split(",").map((x) => x.trim());
  if (foreign(null, city, state)) continue;
  storeRecs.push({ id: `store:${r.domain}`, city, state, lines: r.evidence?.lines ?? [], species: r.evidence?.species ?? [], verified: r.verified });
}
const seenStore = new Set();
for (const s of storeRecs) {
  if (seenStore.has(s.id) || !s.species.length) continue;
  seenStore.add(s.id);
  venues.set(s.id, { id: s.id, city: s.city, state: s.state, name: "", verified: Boolean(s.verified), store: true });
  for (const key of s.species) {
    if (key === "espadin") continue;
    if (key === "cuishe_group") {
      // One store hit per karwinskii form its listed products name.
      const forms = new Map();
      for (const l of s.lines) {
        if (!/karwinsk|cui(x|sh)|barril|toba(z|s)iche/i.test(l.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) continue;
        const f = karwinskiiForm(l); if (f && !forms.has(f.key)) forms.set(f.key, { ...f, line: l });
      }
      for (const f of forms.values()) hits.push({ v: venues.get(s.id), label: f.label, key: f.key, rank: 3, line: f.line.replace(/\s+p\d{6,}$/, "").replace(/^buy /, ""), url: "", kind: "store", nameInLine: false });
      continue;
    }
    if (key.endsWith("_group")) continue;   // bare shared name: no agave
    const line = s.lines.find((l) => new RegExp(key.replace(/_group$/, "").replace(/_/g, ".?"), "i").test(l.normalize("NFD").replace(/[\u0300-\u036f]/g, ""))) ?? "";
    hits.push({ v: venues.get(s.id), label: LABEL.get(key) ?? key, key, rank: 3, line: line.replace(/\s+p\d{6,}$/, "").replace(/^buy /, ""), url: "", kind: "store", nameInLine: false });
  }
}

// The 40 campaign cities: each city row set also rolls up its localities.
const AITC = JSON.parse(fs.readFileSync(process.env.AITC_FILE || "data/aitc_40_cities.json", "utf8")).cities;
const rollup = (city, state) => AITC.filter((c) => c.state === state && c.localities.some((l) => l.toLowerCase() === (city ?? "").toLowerCase()) && !(c.localities.length === 1 && c.city === city));
for (const h of hits) {
  addTo(h.v.city, h.v.state, h);
  if (NYC.has(h.v.city)) addTo("New York City (all boroughs)", "NY", h);
  if (BAY.has(h.v.city)) addTo("San Francisco Bay Area", "CA", h);
  for (const c of rollup(h.v.city, h.v.state)) if (c.city !== "New York" && c.city !== "San Francisco Bay Area") addTo(`${c.city} (metro)`, c.state, h);
}

const rows = [];
for (const g of groups.values()) {
  const ranks = [...g.best.entries()];
  const counted = ranks.filter(([, r]) => r === 3).length;
  const listed = ranks.filter(([, r]) => r === 2).length;
  if (counted + listed === 0) continue; // only species the matcher counted in that city
  const mentioned = ranks.filter(([, r]) => r === 1).length;
  const verified = ranks.filter(([id, r]) => r >= 2 && venues.get(id).verified).length;
  const stores = ranks.filter(([id, r]) => r >= 2 && venues.get(id).store).length;
  const sample = g.lines.filter((l) => !l.nameInLine && !/https?:|www\./i.test(l.line)).filter((l) => l.line).sort((a, b) => (a.kind === "store") - (b.kind === "store") || b.rank - a.rank || a.line.length - b.line.length)[0];
  let menuFresh = false;
  for (const l of g.lines) if (l.kind === "store" || await fresh(l.url, l.kind)) { menuFresh = true; break; }
  rows.push({ city: g.city, state: g.state, species: g.species, venues_counted: counted, venues_listed: listed, venues_mentioned: mentioned,
    verified_venues: verified, stores_listing: stores, example_evidence_line: sample ? sample.line.replace(/\s+/g, " ").slice(0, 140) : "", menu_fresh: menuFresh ? "yes" : "no" });
}
rows.sort((a, b) => a.state.localeCompare(b.state) || a.city.localeCompare(b.city) || (b.venues_counted + b.venues_listed) - (a.venues_counted + a.venues_listed) || a.species.localeCompare(b.species));
fs.writeFileSync(out, Papa.unparse(rows));
fs.writeFileSync(PDF_CACHE, JSON.stringify(pdfCached));
console.log(`rows ${rows.length}; no example line for ${rows.filter((r) => !r.example_evidence_line).length}; PDFs dated ${pdfFresh.size}`);
console.log("cities:", [...new Set(rows.map((r) => `${r.city}, ${r.state}`))].join(" | "));
