#!/usr/bin/env node
// Turn Common Crawl URL hits (cc_url_search.py) into venue leads. Keeps addresses that look like a mezcal
// product or menu (species word plus a shop, product, bottle size or mezcal word), drops encyclopedias, news,
// blogs and Latin names of animals, reads the species from the address with the shared matcher, and links each
// site to a pilot-state licence by website domain. Leads only: nothing here proves a venue pours anything.
// Usage: node scripts/venues/cc_postprocess.mjs .cache/venues/cc

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { buildAliasTable } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { slugTitle } from "./lib/sitemap.mjs";

const dir = process.argv[2] || ".cache/venues/cc";
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const rows = [];
for (const f of fs.readdirSync(dir).filter((x) => /^hits_\d+\.csv$/.test(x))) {
  rows.push(...Papa.parse(fs.readFileSync(path.join(dir, f), "utf8"), { header: true, skipEmptyLines: true }).data.filter((r) => r.url && r.url !== "url"));
}
const NOISE = /(wikipedia|wiki|blogspot|wordpress\.com|news|gov|\.edu|tripadvisor|yelp|facebook|instagram|pinterest|amazon|ebay|etsy|youtube|reddit|imdb|immobil|realtor|zillow|flickr|inaturalist|gbif|plantsoftheworld|pfaf|seeds?|nursery|garden|succulent|cactus|kew)/i;
const SHOP = /(\/products?\/|\/shop\/|\/p\/|\/item|\/spirits?\/|\/mezcal|\/liquor|\/store\/|\/catalog|-750|750-?ml|-1l\b|bottle)/i;
const MEZ = /(mezcal|maguey|agave)/i;
// US venues: generic and US top-level domains only (country domains like .mx or .co.uk are other markets).
const US_TLD = /\.(com|net|org|us|co|shop|store|wine|bar|biz|info|nyc|la|liquor|beer|restaurant|menu|kitchen|cafe|club|io|site|online)$/i;
// Registered domain: "shop.example.com" -> "example.com", "example.com.mx" -> "example.com.mx".
const root = (w) => {
  try {
    const p = new URL(/^https?:/.test(w) ? w : `https://${w}`).hostname.toLowerCase().replace(/^www\./, "").split(".");
    if (/(myshopify|square|wixsite|business|godaddysites|weebly)$/.test(p.at(-2) ?? "")) return p.join(".");
    const twoLevel = p.length > 2 && p.at(-1).length === 2 && /^(co|com|gob|gov|org|net|edu|ac)$/.test(p.at(-2));
    return p.slice(twoLevel ? -3 : -2).join(".");
  } catch { return null; }
};
const leads = new Map();
let kept = 0;
for (const r of rows) {
  const u = r.url;
  if (NOISE.test(r.url_host_name) || NOISE.test(u)) continue;
  if (!US_TLD.test(r.url_host_name)) continue;
  const lower = decodeURIComponent(u.toLowerCase().replace(/%(?![0-9a-f]{2})/g, ""));
  if (r.kind === "species" && !(MEZ.test(lower) || SHOP.test(lower))) continue;
  const title = slugTitle(u);
  const a = analyzeMenu({ text: `## Mezcal\n${title} $1`, format: "html" }, table);
  const species = a.claims.filter((c) => !c.angustifolia_variant).map((c) => c.species_slug || c.species_group);
  if (r.kind === "species" && species.length === 0) continue;
  kept++;
  const dom = root(r.url_host_name);
  if (!leads.has(dom)) leads.set(dom, { domain: dom, hosts: new Set(), species: new Set(), product_urls: 0, menu_urls: 0, examples: [] });
  const l = leads.get(dom);
  l.hosts.add(r.url_host_name);
  for (const s of species) l.species.add(s);
  if (r.kind === "species") l.product_urls++; else l.menu_urls++;
  if (l.examples.length < 3) l.examples.push(u.slice(0, 160));
}

// Link to pilot-state licences by website domain.
const lic = new Map();
for (const s of ["NY", "TX", "CA", "CO"]) for (const r of JSON.parse(fs.readFileSync(`.cache/venues/licences/${s}.json`, "utf8"))) {
  if (r.website) { const k = root(r.website); if (!lic.has(k)) lic.set(k, []); lic.get(k).push(r); }
}
// Overture places (all four pilot states) by website domain, for sites the licence lists have no website for.
const ov = new Map();
const placesCsv = process.env.PLACES_CSV || "/tmp/claude-0/ov/places_email.csv";
if (fs.existsSync(placesCsv)) for (const p of Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data) {
  if (!p.website) continue;
  const k = root(p.website);
  if (!ov.has(k)) ov.set(k, []);
  ov.get(k).push(p);
}
const known = new Set();
for (const f of fs.readdirSync(".cache/venues/city").filter((x) => /^jobs_.*\.json$/.test(x))) for (const j of JSON.parse(fs.readFileSync(`.cache/venues/city/${f}`, "utf8"))) known.add(root(j.website));
for (const f of [".cache/venues/verified_stores.json"]) if (fs.existsSync(f)) for (const s of JSON.parse(fs.readFileSync(f, "utf8"))) known.add(root(s.website));

const out = [...leads.values()].map((l) => {
  const L = lic.get(root(l.domain)) ?? [];
  const O = ov.get(root(l.domain)) ?? [];
  return {
    overture_places: O.length, overture_where: [...new Set(O.map((p) => `${p.city}, ${p.region}`))].slice(0, 3).join("; "), overture_category: [...new Set(O.map((p) => p.category))].slice(0, 2).join(" "),
    domain: l.domain, species_count: l.species.size, species: [...l.species].sort().join("; "), product_urls: l.product_urls, menu_urls: l.menu_urls,
    pilot_licences: L.length, pilot_states: [...new Set(L.map((x) => x.licence_state))].join(" "), licence_types: [...new Set(L.map((x) => x.venue_type ?? x.licence_type))].join(" "),
    already_checked: known.has(root(l.domain)) ? "yes" : "no", examples: l.examples.join(" | "),
  };
}).sort((a, b) => (b.pilot_licences + b.overture_places > 0) - (a.pilot_licences + a.overture_places > 0) || b.species_count - a.species_count);
fs.writeFileSync(path.join(dir, "cc_leads.csv"), Papa.unparse(out));
const pilot = out.filter((o) => o.pilot_licences > 0 || o.overture_places > 0);
console.log(`raw hits ${rows.length}, kept ${kept}, sites ${out.length}`);
console.log(`sites with 2+ species in addresses: ${out.filter((o) => o.species_count >= 2).length}`);
console.log(`linked to a pilot-state licence: ${pilot.length} (new, not checked before: ${pilot.filter((o) => o.already_checked === "no").length}); with 2+ species: ${pilot.filter((o) => o.species_count >= 2).length}`);
console.log(`by state: ${JSON.stringify(pilot.reduce((m, o) => { for (const s of new Set([...o.pilot_states.split(" "), ...o.overture_where.split("; ").map((x) => x.split(", ")[1])].filter(Boolean))) m[s] = (m[s] ?? 0) + 1; return m; }, {}))}`);
