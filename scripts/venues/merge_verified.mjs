#!/usr/bin/env node
// Merge every source into one deduplicated venue list (rebuild of 2 Dec 2026). A venue is one website host at one place:
// the same site found by the national sweep, a deep city run, a store read, Common Crawl or a bar guide counts once.
// Sources: .cache/venues/city/run_*_reanalysed.json (bars and restaurants, menu claims), stores_*.json (store catalogs,
// sitemaps, search pages), .cache/venues/cc*/cc_verified.json (Common Crawl leads checked live).
// Keeps venues with at least one counted non-espadin species; "qualifies" marks 2+ species from 2+ products.
// Foreign places are dropped by place id and by city key (non_us_*.json). Common Crawl sites take every Overture place
// that carries the same website host (a group with several shops is several venues).
// Writes .cache/venues/city/verified_all.json. Usage: node scripts/venues/merge_verified.mjs places_all.csv
import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";

const C = ".cache/venues";
const D = path.join(C, "city");
const placesCsv = process.argv[2] || path.join(C, "places/places_all.csv");
const root = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.toLowerCase().replace(/^www\./, ""); } catch { return null; } };
const NON_US_IDS = new Set(fs.existsSync(path.join(C, "non_us_place_ids.json")) ? JSON.parse(fs.readFileSync(path.join(C, "non_us_place_ids.json"), "utf8")) : []);
const NON_US_CITY = new Set(fs.existsSync(path.join(C, "non_us_city_keys.json")) ? JSON.parse(fs.readFileSync(path.join(C, "non_us_city_keys.json"), "utf8")) : []);
const foreign = (id, city, st) => NON_US_IDS.has(id) || NON_US_CITY.has(`${(city ?? "").trim().toLowerCase()}|${st}`);
const nonEsp = (list) => (list ?? []).filter((s) => s && s !== "espadin");

// Places by id and by website host (streamed: the US extract is about two million rows).
const byId = new Map(), byHost = new Map();
await new Promise((resolve) => Papa.parse(fs.createReadStream(placesCsv), {
  header: true, skipEmptyLines: true,
  step: ({ data: p }) => {
    const slim = { id: p.id, name: p.name, category: p.category, website: p.website, address: p.address, city: p.city, state: p.region, zip: p.zip, lat: p.lat, lng: p.lng };
    if (p.website) { const h = root(p.website); if (h) { if (!byHost.has(h)) byHost.set(h, []); const a = byHost.get(h); if (a.length < 25) a.push(slim); } }
    byId.set(p.id, slim);
  },
  complete: resolve,
}));

const out = new Map(); // key: host|place_id
const tally = {};
// A US place can carry a foreign website (2 Dec hand check: a Tulsa restaurant linked to a .ca site): its menu is not this venue's.
const FOREIGN_TLD = /\.(ca|mx|uk|au|nz|de|fr|es|it|nl|ie|br|ar|jp|cn|in|za)$/;
const put = (rec) => {
  if (!rec.host || FOREIGN_TLD.test(rec.host) || !nonEsp(rec.counted).length || foreign(rec.place_id, rec.city, rec.state)) return;
  const key = `${rec.host}|${rec.place_id ?? rec.city}`;
  const prev = out.get(key);
  if (!prev) { out.set(key, rec); tally[rec.source] = (tally[rec.source] ?? 0) + 1; return; }
  // Keep the stronger record, remember every source.
  prev.sources = [...new Set([...prev.sources, ...rec.sources])];
  if (rec.qualifies && !prev.qualifies) Object.assign(prev, { ...rec, sources: prev.sources });
};

for (const f of fs.readdirSync(D).filter((x) => /^run_.*_reanalysed\.json$/.test(x))) {
  const source = f.replace(/^run_/, "").replace(/_reanalysed\.json$/, "").replace(/_[A-Z][A-Za-z_]*$/, "") || "city";
  for (const v of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) {
    if (!v.counted?.length) continue;
    put({ host: root(v.website), place_id: v.place_id, name: v.name, website: v.website, type: v.type === "bar" ? "bar" : "restaurant",
      city: v.locality || v.city, state: v.state, lat: v.lat, lng: v.lng, text_id: v.text_id, counted: nonEsp(v.counted), qualifies: Boolean(v.qualifies),
      source: `bars_${source}`, sources: [`bars_${source}`] });
  }
}
for (const f of fs.readdirSync(D).filter((x) => /^stores_.*\.json$/.test(x))) {
  for (const s of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) {
    const sp = nonEsp(s.evidence?.species);
    if (!sp.length) continue;
    const p = byId.get(s.place_id) ?? {};
    put({ host: s.host, place_id: s.place_id, name: s.name ?? p.name, website: `https://${s.host}`, type: "store", city: p.city ?? s.locality, state: p.state ?? s.state,
      lat: p.lat, lng: p.lng, counted: sp, qualifies: Boolean(s.verified), store_evidence: { via: s.evidence.via, lines: s.evidence.lines, products: s.evidence.products, checked_on: s.checked_on },
      source: "stores", sources: ["stores"] });
  }
}
for (const dir of fs.readdirSync(C).filter((d) => /^cc/.test(d))) {
  const f = path.join(C, dir, "cc_verified.json");
  if (!fs.existsSync(f)) continue;
  const checked = fs.statSync(f).mtime.toISOString().slice(0, 10);
  for (const r of JSON.parse(fs.readFileSync(f, "utf8"))) {
    const sp = nonEsp(r.evidence?.species);
    if (!sp.length) continue;
    const places = (byHost.get(r.domain) ?? []).filter((p) => p.lat);
    const type = r.type === "store" ? "store" : "restaurant";
    const base = { host: r.domain, website: `https://${r.domain}`, type, counted: sp, qualifies: Boolean(r.verified), source: dir, sources: [dir],
      store_evidence: type === "store" ? { via: r.evidence.via, lines: r.evidence.lines, products: r.evidence.products, checked_on: checked } : undefined,
      cc_evidence: type !== "store" ? { via: r.evidence.via, lines: r.evidence.lines } : undefined };
    if (!places.length) {
      const [city, state] = (r.where ?? "").split(";")[0].split(",").map((x) => x?.trim());
      put({ ...base, place_id: null, name: r.domain, city, state });
    } else for (const p of places) put({ ...base, place_id: p.id, name: p.name, city: p.city, state: p.state, lat: p.lat, lng: p.lng });
  }
}

const list = [...out.values()];
fs.writeFileSync(path.join(D, "verified_all.json"), JSON.stringify(list));
const q = list.filter((v) => v.qualifies);
const hosts = (a) => new Set(a.map((v) => v.host)).size;
console.log(`venues with a counted line ${list.length} (sites ${hosts(list)}); verified ${q.length} (sites ${hosts(q)})`);
console.log(`verified bars and restaurants ${q.filter((v) => v.type !== "store").length}, stores ${q.filter((v) => v.type === "store").length}, states ${new Set(q.map((v) => v.state)).size}`);
console.log("first source per record", JSON.stringify(tally));
