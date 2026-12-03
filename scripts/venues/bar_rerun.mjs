#!/usr/bin/env node
// Bar and restaurant re-run (bar research Step 3). Reads menus with menu reader v2 for:
//   baseline: the bars and restaurants in the last pilot file (same venues as before), plus up to 40
//             Texas mixed beverage venues (bar or restaurant unknown);
//   discovery: licence or Overture venues whose name says mezcal, agave or maguey (discovery only).
// Records readable share, kinds of menu sources, platforms, species named, and evidence lines for the
// four species cleared for social content. Writes .cache/venues/bar_rerun_<date>.json.
// Usage: node scripts/venues/bar_rerun.mjs [baseline.json] [concurrency=10] [overture_places.csv]   (NODE_USE_ENV_PROXY=1)
// Menu text is saved to .cache/venues/menu_text/<id>.json so later audits re-analyse without fetching again.

import fs from "node:fs";
import path from "node:path";
import { buildAliasTable } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { politeGet } from "./lib/http.mjs";
import { readVenueMenus } from "./lib/menu_reader.mjs";
import Papa from "papaparse";
import crypto from "node:crypto";

const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const baselineFile = process.argv[2] || ".cache/venues/pilot_2026-11-15.json";
const conc = Number(process.argv[3] || 10);
const DIR = path.resolve(".cache/venues/licences");
const SOCIAL = { castilla: /\bcastilla\b/i, madrecuixe: /madre[\s-]?cui[sx]he/i, sierra_negra: /sierra\s+negra/i, pulquero: /\bpulquero\b/i };
const NAME_RE = /\b(mezcal|mezcaler[ií]a|agave|maguey)/i;

const jobs = [];
const seenSites = new Set();
if (!process.env.JOBS_FILE) {
const licence = Object.fromEntries(["NY", "TX", "CA", "CO"].map((s) => [s, JSON.parse(fs.readFileSync(path.join(DIR, `${s}.json`), "utf8"))]));
for (const v of JSON.parse(fs.readFileSync(baselineFile, "utf8")).filter((x) => x.type !== "store")) {
  jobs.push({ group: "baseline", state: v.state, type: v.type, name: v.name, website: v.website });
}
const tx = licence.TX.filter((r) => r.licence_type === "MB" && r.website && r.chain_status === "independent").sort(() => Math.random() - 0.5).slice(0, 40);
for (const r of tx) jobs.push({ group: "baseline", state: "TX", type: "bar_or_restaurant", name: r.name, website: r.website });
for (const j of jobs) seenSites.add(j.website);
for (const [st, rows] of Object.entries(licence)) {
  for (const r of rows) {
    if (r.venue_type === "store" || !r.website || !NAME_RE.test(`${r.name} ${r.legal_name ?? ""}`) || seenSites.has(r.website)) continue;
    seenSites.add(r.website);
    jobs.push({ group: "discovery_name", state: st, type: r.venue_type ?? "bar_or_restaurant", name: r.name, website: r.website, city: r.city });
  }
}
}
// Overture places whose name says mezcal, agave or maguey and that are not already in the sample (discovery only).
const placesCsv = process.argv[4];
if (!process.env.JOBS_FILE && placesCsv && fs.existsSync(placesCsv)) {
  const rootOf = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
  const seenRoots = new Set([...seenSites].map(rootOf));
  for (const p of Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data) {
    if (!["NY", "TX", "CA", "CO"].includes(p.region) || !p.website || !NAME_RE.test(p.name ?? "")) continue;
    if (/liquor|beverage_store|wine_store/.test(p.category ?? "")) continue;
    let site;
    try { site = new URL(/^https?:/.test(p.website) ? p.website : `https://${p.website}`).origin; } catch { continue; }
    if (/(facebook|instagram|yelp|doordash|ubereats|grubhub|linktr)\./.test(site) || seenRoots.has(rootOf(site))) continue;
    seenRoots.add(rootOf(site));
    jobs.push({ group: "discovery_overture", state: p.region, type: /bar|pub|lounge|tavern/.test(p.category ?? "") ? "bar" : "restaurant", name: p.name, website: site, city: p.city });
  }
}
// City sweeps pass a prepared job list instead (JOBS_FILE), so the same reader runs city by city.
if (process.env.JOBS_FILE) jobs.push(...JSON.parse(fs.readFileSync(process.env.JOBS_FILE, "utf8")));
const TEXT_DIR = path.resolve(".cache/venues/menu_text");
fs.mkdirSync(TEXT_DIR, { recursive: true });
console.log(`${jobs.length} venues: baseline ${jobs.filter((j) => j.group === "baseline").length}, discovery ${jobs.filter((j) => j.group !== "baseline").length}`);

async function home(website) {
  const u = new URL(/^https?:/.test(website) ? website : `https://${website}`);
  const bare = u.host.replace(/^www\./, "");
  let last = null;
  for (const v of [...new Set([u.origin, `https://${u.host}`, `https://${bare}`, `https://www.${bare}`])]) {
    const r = await politeGet(v);
    if (r.ok) return { url: v };
    last = r;
    if (["robots", "noindex", "blocked"].includes(r.reason)) break;
  }
  return { url: null, reason: last?.reason };
}

const results = [];
let next = 0;
await Promise.all(Array.from({ length: conc }, async () => {
  while (next < jobs.length) {
    const j = jobs[next++];
    const out = { ...j };
    try {
      const h = await home(j.website);
      if (!h.url) { out.readable = false; out.reason = h.reason; results.push(out); continue; }
      const m = await readVenueMenus(h.url);
      out.text_id = crypto.createHash("sha1").update(j.website).digest("hex").slice(0, 12);
      fs.writeFileSync(path.join(TEXT_DIR, `${out.text_id}.json`), JSON.stringify(m.sources.map((s) => ({ url: s.url, kind: s.kind, text: s.text }))));
      const species = new Set(), counted = new Set(), social = [];
      let mezcalSeen = false;
      for (const s of m.sources) {
        if (!s.text) continue;
        const r = analyzeMenu({ text: s.text, format: s.kind === "pdf_text" ? "pdf" : "html" }, table);
        if (/mezcal/i.test(s.text)) mezcalSeen = true;
        for (const c of r.claims) {
          species.add(c.species_slug || c.species_group);
          if (c.counts && !c.angustifolia_variant) counted.add(c.species_slug || c.species_group);
        }
        for (const [k, re] of Object.entries(SOCIAL)) {
          for (const line of s.text.split(/\n/)) if (re.test(line) && /mezcal|agave|maguey|\$|\d{2,3}\s?(ml|%|pf)/i.test(line + s.text.slice(0, 0))) social.push({ species: k, line: line.trim().slice(0, 160), url: s.url, kind: s.kind });
        }
      }
      const textKinds = m.sources.filter((s) => ["html_text", "pdf_text"].includes(s.kind) && s.text.replace(/\s+/g, " ").length > 300);
      Object.assign(out, {
        readable: textKinds.length > 0, kinds: m.kinds, platforms: m.platforms, mezcal_seen: mezcalSeen,
        named: [...species], counted: [...counted], qualifies: counted.size >= 2, social: social.slice(0, 8),
      });
    } catch (e) { out.readable = false; out.reason = `error ${e?.message ?? ""}`.slice(0, 80); }
    results.push(out);
    if (results.length % 50 === 0) console.log(`${results.length}/${jobs.length}`);
  }
}));
const file = path.resolve(process.env.OUT_FILE || `.cache/venues/bar_rerun_${new Date().toISOString().slice(0, 10)}.json`);
fs.writeFileSync(file, JSON.stringify(results));
console.log(`wrote ${file}`);
