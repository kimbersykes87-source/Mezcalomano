#!/usr/bin/env node
// Link verified city-sweep venues (found through Overture) to a state licence record, as plan v3 requires.
// Strong: same website domain. Good: name agrees (score 0.67+) and within 100 m. Candidate: a bar or
// restaurant licence within 60 m but the name differs (a person confirms). None: no licence nearby.
// Writes .cache/venues/city/verified_with_licence.json. Usage: node scripts/venues/match_licence.mjs

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { haversineM, nameScore } from "./lib/website_finder.mjs";

// Street number plus first street word, for "same address" checks ("1080 E 10th Ave" -> "1080 10th").
export function addressKey(a) {
  const m = String(a ?? "").toLowerCase().replace(/[.,#]/g, " ").match(/^\s*(\d+[a-z]?)\s+(?:(?:n|s|e|w|north|south|east|west)\s+)?([a-z0-9]+)/);
  return m ? `${m[1]} ${m[2]}` : null;
}
const placesCsv = process.argv[2] || "/tmp/claude-0/ov/places_email.csv";
const placeAddr = new Map();
if (fs.existsSync(placesCsv)) for (const p of Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data) placeAddr.set(p.id, p.address);

const D = path.resolve(".cache/venues/city");
const root = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return null; } };
const lic = Object.fromEntries(["NY", "TX", "CA", "CO"].map((s) => [s, JSON.parse(fs.readFileSync(path.resolve(`.cache/venues/licences/${s}.json`), "utf8"))]));
const verified = new Map();
for (const f of fs.readdirSync(D).filter((x) => x.endsWith("_reanalysed.json"))) {
  for (const r of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) if (r.qualifies || r.counted?.length === 1) verified.set(r.text_id, r);
}
const out = [];
for (const v of verified.values()) {
  const L = lic[v.state];
  let m = L.find((r) => r.website && root(r.website) === root(v.website));
  let how = m ? "website" : null, dist = null;
  if (!m && v.lat) {
    const near = L.filter((r) => r.lat != null && r.venue_type !== "store")
      .map((r) => ({ r, d: haversineM(Number(v.lat), Number(v.lng), r.lat, r.lng), s: nameScore(v.name, r.name) }))
      .filter((x) => x.d <= 100).sort((a, b) => b.s - a.s || a.d - b.d);
    if (near[0] && near[0].s >= 0.67) { m = near[0].r; how = "name_and_distance"; dist = Math.round(near[0].d); }
    else {
      // Same street address as a bar or restaurant licence within 100 m: the licence is under another name (legal or old name).
      const ak = addressKey(placeAddr.get(v.place_id));
      const same = ak ? near.find((x) => addressKey(x.r.address) === ak) : null;
      if (same) { m = same.r; how = "same_address"; dist = Math.round(same.d); }
      else if (near[0] && near[0].d <= 60) { m = near[0].r; how = "candidate"; dist = Math.round(near[0].d); }
    }
  }
  out.push({ ...v, licence_match: m ? { how, distance_m: dist, licence_state: m.licence_state, licence_number: m.licence_number, licence_type: m.licence_type, licence_status: m.licence_status, licence_expires_on: m.licence_expires_on, chain_status: m.chain_status, email: m.overture_email ?? null } : { how: "none" } });
}
fs.writeFileSync(path.join(D, "verified_with_licence.json"), JSON.stringify(out));
const tally = {};
for (const o of out) { const k = `${o.qualifies ? "verified" : "one"} ${o.licence_match.how}`; tally[k] = (tally[k] ?? 0) + 1; }
console.log(tally);
const today = new Date().toISOString().slice(0, 10);
console.log("expired among matched:", out.filter((o) => o.licence_match.licence_expires_on && o.licence_match.licence_expires_on < today).length);
