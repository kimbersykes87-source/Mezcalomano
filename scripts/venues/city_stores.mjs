#!/usr/bin/env node
// Agave in the City: read the online catalogs of independent liquor, wine and spirits stores in one city.
// Store wording stays "Listed on their website on [date]": this reads what a store lists, never stock.
// Input: an Overture places CSV and the city entry from data/aitc_40_cities.json.
// Output: .cache/venues/city/stores_<City>.json, one record per store site with counted species.
// Usage: NODE_USE_ENV_PROXY=1 node scripts/venues/city_stores.mjs places.csv "City"

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { buildAliasTable } from "./lib/aliases.mjs";
import { politeGet } from "./lib/http.mjs";
import { countClaims, fetchShopRange, rangeEvidence, summarizeRange } from "./lib/shop_range.mjs";
import { analyzeSlugs, fetchSitemapUrls } from "./lib/sitemap.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { htmlToText } from "./lib/text.mjs";

const [placesCsv, cityName] = process.argv.slice(2);
// undici can throw an internal assertion on a reset proxied stream under load; one bad socket must not end the run.
let socketErrors = 0;
process.on("uncaughtException", (err) => { socketErrors += 1; if (socketErrors > 200) { console.error(err); process.exit(1); } });
// NATIONAL=<ST>: a state-wide store list (national_jobs.py); each store keeps its own locality as its city.
const NATIONAL = process.env.NATIONAL;
const cfg = NATIONAL ? { city: `nat_${NATIONAL}`, state: NATIONAL, localities: [] }
  : JSON.parse(fs.readFileSync(process.env.AITC_FILE || "data/aitc_40_cities.json", "utf8")).cities.find((c) => c.city === cityName);
if (!cfg) throw new Error(`unknown city ${cityName}`);
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const STORE = /(liquor|wine_store|wine_shop|spirits|beverage_store|bottle_shop|alcohol)/i;
const SKIP = /(supplier|wholesale|distribut|manufactur|distillery|brewery|winery)/i;
const BAD = /(facebook|instagram|yelp|doordash|ubereats|grubhub|linktr|drizly|instacart|minibar|totalwine|bevmo|specsonline|binnys)\./i;
const locs = new Set(cfg.localities.map((l) => l.toLowerCase()));

const rows = process.env.STORES_JSON ? [] : Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data;
const key = (n) => (n ?? "").toLowerCase().replace(/[^a-z ]/g, "").trim();
const counts = new Map();
for (const r of rows) counts.set(key(r.name), (counts.get(key(r.name)) ?? 0) + 1);

const jobs = new Map();
for (const r of rows) {
  if (r.region !== cfg.state || !locs.has((r.city ?? "").trim().toLowerCase()) || !r.website) continue;
  if (!STORE.test(r.category ?? "") || SKIP.test(r.category ?? "") || BAD.test(r.website)) continue;
  if ((counts.get(key(r.name)) ?? 0) >= 4) continue; // chains are read once elsewhere, not per city
  let u;
  try { u = new URL(/^https?:/.test(r.website) ? r.website : `https://${r.website}`); } catch { continue; }
  const host = u.hostname.toLowerCase().replace(/^www\./, "");
  if (!jobs.has(host)) jobs.set(host, { host, site: `https://${u.hostname}`, name: r.name, locality: r.city, category: r.category, place_id: r.id });
}

// Groups (cuishe_group) never count as an agave; karwinskii names count one by one.
const countFrom = countClaims;

// Deep mode: a ready store list from deep_jobs.py (radius sweep), written to stores_<City>_deep.json.
const DEEP = process.env.STORES_JSON;
if (DEEP) { jobs.clear(); for (const j of JSON.parse(fs.readFileSync(DEEP, "utf8"))) jobs.set(j.host, j); }
// Search pages most store platforms answer (WooCommerce, BigCommerce, Shopify, City Hive, generic).
const SEARCH = ["/search?q=mezcal", "/?s=mezcal&post_type=product", "/search.php?search_query=mezcal", "/shop?search=mezcal", "/search?type=product&q=mezcal"];
const list = [...jobs.values()];
const out = [];
let i = 0;
await Promise.all(Array.from({ length: Number(process.env.STORE_CONC || 8) }, async () => {
  while (i < list.length) {
    const j = list[i++];
    const rec = { city: NATIONAL ? j.locality : cfg.city, state: cfg.state, locality: NATIONAL ? j.locality : locs.has((j.locality ?? "").toLowerCase()) ? j.locality : cfg.city, suburb: j.locality, host: j.host, name: j.name, category: j.category, place_id: j.place_id, checked_on: new Date().toISOString().slice(0, 10), evidence: null };
    try {
      // The whole mezcal range of the shop, not only the page it lands on (lib/shop_range.mjs).
      const range = await fetchShopRange(j.site, politeGet);
      if (range.ok) rec.evidence = rangeEvidence(range, summarizeRange(range.products, table));
      else if (range.botCheck) { rec.skipped = "bot_check"; out.push({ ...rec, verified: false }); continue; }
      if (!rec.evidence || rec.evidence.species.length < 2) {
        const s = await fetchSitemapUrls(j.site, politeGet);
        if (s.ok) { const e = { via: "live_sitemap", ...countFrom(analyzeSlugs(s.urls, table).result) }; if (!rec.evidence || e.species.length > rec.evidence.species.length) rec.evidence = e; }
      }
      if (!rec.evidence || rec.evidence.species.length < 2) {
        const texts = [];
        for (const pth of SEARCH) {
          const r = await politeGet(j.site + pth);
          if (r.ok && r.text && /mezcal/i.test(r.text)) { texts.push(htmlToText(r.text)); if (texts.length >= 2) break; }
        }
        if (texts.length) {
          const e = { via: "live_search_page", ...countFrom(analyzeMenu({ text: texts.join("\n"), format: "html" }, table)) };
          if (!rec.evidence || e.species.length > rec.evidence.species.length) rec.evidence = e;
        }
      }
    } catch (err) { rec.error = String(err?.message ?? err).slice(0, 80); }
    rec.verified = Boolean(rec.evidence && rec.evidence.species.length >= 2 && rec.evidence.products >= 2);
    out.push(rec);
  }
}));
const file = path.resolve(".cache/venues/city", `stores_${cfg.city.replace(/[^A-Za-z]+/g, "_")}${DEEP ? "_deep" : ""}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 1));
const withSp = out.filter((r) => r.evidence?.species.length);
console.log(`${cfg.city}: stores ${out.length}, read ${out.filter((r) => r.evidence).length}, 1+ species ${withSp.length}, verified ${out.filter((r) => r.verified).length}`);
