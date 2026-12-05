#!/usr/bin/env node
// Second pass (5 Dec 2026): link live places that have no licence yet to the refreshed state lists, and give a reason
// for every place that still does not link. Read only: writes .cache/venues/live/match_<date>.json and prints counts.
// It never writes to Supabase; applying links is a separate step Kimber approves.
//
// Input: a JSON array of live places { id, region, name, address, city, lat, lng, website_domain, venue_type }
// (export it read-only from the venues table). Usage:
//   node scripts/venues/match_live.mjs .cache/venues/live/unlinked.json [--sample 5] [CA TX ...]
// Reasons: outside_coverage (the list covers some cities only), name_or_address_mismatch (a licence is at or near the
// place under another name, or the name is listed at another address), venue_type_mismatch (its own name and address,
// but an off-sale licence for a bar or a by-the-drink licence for a shop), beer_and_wine_only, lapsed_or_pending,
// other_licence_type (found in the raw list under a type we drop), address_only (the one licence at the exact address
// on a list with legal names only), not_on_list, no_licence_source.

import fs from "node:fs";
import path from "node:path";
import { linkPlace, LINKED, findRaw, rawReason, zipOf } from "./lib/licence_link.mjs";

// States whose source covers some cities or counties only (see docs/VENUES_LICENCE_SOURCES_2026-12-05.md).
const SCOPED = new Set(["IL", "MD", "WI", "MA", "NJ", "GA", "AZ", "TN", "LA", "NV", "MN", "IN", "PA", "MI", "RI", "KY", "NM", "HI"]);

// Lists with legal names only, no trading names.
const LEGAL_NAMES_ONLY = new Set(["GA"]);

const args = process.argv.slice(2);
const input = args.find((a) => a.endsWith(".json")) ?? ".cache/venues/live/unlinked.json";
const sampleN = args.includes("--sample") ? Number(args[args.indexOf("--sample") + 1]) : 5;
const only = new Set(args.filter((a) => /^[A-Z]{2}$/.test(a)));
const LIC = path.resolve(".cache/venues/licences");
const today = new Date().toISOString().slice(0, 10);
const places = JSON.parse(fs.readFileSync(input, "utf8")).filter((p) => !only.size || only.has(p.region));
const load = (f) => (fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, "utf8")) : null);

const out = [], byState = {};
for (const st of [...new Set(places.map((p) => p.region))].sort()) {
  // Stores the grocery prefilter dropped still count here: the place itself is a verified mezcal venue.
  const main = load(path.join(LIC, `${st}.json`));
  const lic = main ? [...main, ...(load(path.join(LIC, `${st}.dropped.json`)) ?? [])] : null;
  const raw = load(path.join(LIC, "raw", `${st}.json`));
  const zips = lic ? new Set(lic.map((r) => r.zip).filter(Boolean)) : null;
  const tally = (byState[st] = {});
  for (const p of places.filter((x) => x.region === st)) {
    let res;
    if (!lic) res = { how: "none", reason: "no_licence_source" };
    else {
      res = linkPlace(p, lic, { legalNamesOnly: LEGAL_NAMES_ONLY.has(st) });
      if (!LINKED.has(res.how)) {
        const zip = zipOf(p.address);
        if (SCOPED.has(st) && zip && !zips.has(zip)) res.reason = "outside_coverage";
        else if (res.how === "other_type") res.reason = "venue_type_mismatch";
        else if (res.how === "address_only") res.reason = "address_only";
        else if (res.how === "candidate" || res.how === "name_elsewhere") res.reason = "name_or_address_mismatch";
        else {
          const hit = raw ? findRaw(p, raw) : null;
          res.reason = hit ? rawReason(hit, today) : "not_on_list";
          if (hit) res.raw = hit;
        }
      }
    }
    const k = LINKED.has(res.how) ? `linked_${res.how}` : res.reason;
    tally[k] = (tally[k] ?? 0) + 1;
    const L = res.licence;
    out.push({ id: p.id, region: st, name: p.name, address: p.address, website_domain: p.website_domain, venue_type: p.venue_type,
      how: res.how, reason: res.reason ?? null, note: res.note ?? null, distance_m: res.distance_m ?? null, raw: res.raw ?? null,
      licence: L ? { licence_state: L.licence_state, licence_number: L.licence_number, licence_type: L.licence_type,
        licence_status: L.licence_status, licence_expires_on: L.licence_expires_on, name: L.name, address: L.address,
        city: L.city, zip: L.zip, venue_type: L.venue_type } : null });
  }
}
fs.mkdirSync(path.dirname(input), { recursive: true });
const file = path.join(path.dirname(input), `match_${today}.json`);
fs.writeFileSync(file, JSON.stringify(out, null, 1));
for (const [st, t] of Object.entries(byState)) console.log(st, JSON.stringify(t));
const linked = out.filter((o) => LINKED.has(o.how));
console.log(`linked ${linked.length} of ${out.length}; written ${file}`);
// Hand-check sample: trading names and addresses only (never the legal name, which can be a person).
if (sampleN > 0) for (const st of Object.keys(byState)) for (const o of linked.filter((x) => x.region === st).slice(0, sampleN))
  console.log(`CHECK ${st} | ${o.name} | ${o.address} | ${o.website_domain ?? ""} || ${o.how} | ${o.licence.licence_number} ${o.licence.licence_type} | ${o.licence.name} | ${o.licence.address}, ${o.licence.city} ${o.licence.zip}`);
