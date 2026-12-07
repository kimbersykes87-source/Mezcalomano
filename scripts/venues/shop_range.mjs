#!/usr/bin/env node
// Dry run: read the whole mezcal range of one or more store shops and print the agaves found, with one
// evidence line per agave (the product title). Reads only; writes nothing to the database.
// --out writes the records to .cache/venues/shop_range_<date>.json (git ignored: never commit venue data).
// Usage: node scripts/venues/shop_range.mjs frootbat.com leonandsonwine.com [--out]

import fs from "node:fs";
import path from "node:path";
import { buildAliasTable } from "./lib/aliases.mjs";
import { politeGet } from "./lib/http.mjs";
import { fetchShopRange, summarizeRange } from "./lib/shop_range.mjs";

const args = process.argv.slice(2);
const sites = args.filter((a) => !a.startsWith("--"));
if (!sites.length) { console.error("usage: shop_range.mjs <site> [<site>...] [--out]"); process.exit(1); }
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));

const out = [];
for (const site of sites) {
  const range = await fetchShopRange(site, politeGet);
  if (!range.ok) {
    console.log(`${site}: skipped (${range.reason})${range.notes?.length ? ` notes: ${range.notes.join(", ")}` : ""}`);
    out.push({ site, ok: false, reason: range.reason, notes: range.notes ?? [] });
    continue;
  }
  const s = summarizeRange(range.products, table);
  console.log(`${site}: ${range.via}, ${s.products} products read, ${s.mezcal_products} agave spirits, ${s.agaves.length} agaves (${s.available_agaves.length} marked available)${s.sold_out_only.length ? `, sold out only: ${s.sold_out_only.join(", ")}` : ""}${range.notes.length ? ` notes: ${range.notes.join(", ")}` : ""}`);
  for (const e of s.evidence) console.log(`  ${e.agave.padEnd(14)} ${e.available === true ? "available " : e.available === false ? "sold out  " : "no flag   "} ${e.title}`);
  out.push({ site, ok: true, platform: range.platform, via: range.via, notes: range.notes, listings: range.listings, ...s });
}
if (args.includes("--out")) {
  const file = path.resolve(".cache/venues", `shop_range_${new Date().toISOString().slice(0, 10)}.json`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`wrote ${file}`);
}
