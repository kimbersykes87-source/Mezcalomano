#!/usr/bin/env node
// Stage one venue dataset (plan v3) from local results, with the auto-publish decision for each venue.
// Sources: city sweeps (.cache/venues/city), the 29 Nov bar re-run, and verified stores. Nothing is written
// to the database. Outputs in .cache/venues/staging/:
//   staged_venues.json  every candidate with decision, reasons, evidence and licence (internal)
//   venues_public.geojson  only "publish" venues, public fields only (no email, no licence number)
//   review.csv  one row per venue for a person to check
// Menu PDFs are dated by their Last-Modified header; a PDF older than 12 months stops counting.
// Usage: node scripts/venues/stage_dataset.mjs   (NODE_USE_ENV_PROXY=1 behind a proxy)

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { decideVenue } from "./lib/autopublish.mjs";
import { politeGet } from "./lib/http.mjs";
import { haversineM, nameScore } from "./lib/website_finder.mjs";
import { addressKey, distinctive, sameAddressOk } from "./lib/address.mjs";
import { newestYearInText } from "./lib/freshness.mjs";

const C = path.resolve(".cache/venues");
const OUT = path.join(C, "staging");
fs.mkdirSync(OUT, { recursive: true });
const NOW = new Date();
const root = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, ""); } catch { return null; } };
const licByState = Object.fromEntries(fs.readdirSync(path.join(C, "licences")).filter((f) => /^[A-Z]{2}\.json$/.test(f)).map((f) => f.slice(0, 2)).map((s) => [s, JSON.parse(fs.readFileSync(path.join(C, `licences/${s}.json`), "utf8"))]));
const licByNumber = new Map();
const licBySite = new Map();
for (const rows of Object.values(licByState)) for (const r of rows) {
  licByNumber.set(`${r.licence_state}|${r.licence_number}`, r);
  if (r.website) { const k = root(r.website); if (!licBySite.has(k)) licBySite.set(k, []); licBySite.get(k).push(r); }
}

// Overture street address by place id (for same-address licence checks).
const placeAddr = new Map();
const placesCsv = process.env.PLACES_CSV || "/tmp/claude-0/ov/places_email.csv";
const placeZip = new Map();
if (fs.existsSync(placesCsv)) for (const p of Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data) { placeAddr.set(p.id, p.address); placeZip.set(p.id, String(p.zip ?? "").slice(0, 5)); }

// Claims by venue_ref from every claims CSV.
const claimsByRef = new Map();
const claimFiles = [...fs.readdirSync(path.join(C, "city")).filter((f) => f.endsWith("_claims.csv")).map((f) => path.join(C, "city", f))];
if (fs.existsSync(path.join(C, "bar_rerun_2026-11-29_claims.csv"))) claimFiles.push(path.join(C, "bar_rerun_2026-11-29_claims.csv"));
for (const f of claimFiles) for (const c of Papa.parse(fs.readFileSync(f, "utf8"), { header: true, skipEmptyLines: true }).data) {
  if (c.counts !== "yes") continue;
  if (!claimsByRef.has(c.venue_ref)) claimsByRef.set(c.venue_ref, []);
  claimsByRef.get(c.venue_ref).push(c);
}

// Candidate venues: anything that counted at least one species.
const cand = new Map();
// One venue per website host and place: a store group with several shops is several venues.
const add = (v) => { const h = root(v.website); const k = h && `${h}|${v.place_id ?? v.city ?? ""}`; if (k && !cand.has(k)) cand.set(k, { ...v, address: placeAddr.get(v.place_id) ?? null, zip: placeZip.get(v.place_id) ?? null }); };
for (const v of JSON.parse(fs.readFileSync(path.join(C, "city/verified_with_licence.json"), "utf8"))) add(v);
const rerun = path.join(C, "bar_rerun_2026-11-29_reanalysed.json");
if (fs.existsSync(rerun)) for (const v of JSON.parse(fs.readFileSync(rerun, "utf8")).filter((x) => x.counted?.length >= 1)) add(v);

// Date each PDF source once.
const pdfDate = new Map();
const pdfByYear = new Set();
async function sourceDate(url, kind) {
  if (kind !== "pdf_text") return NOW.toISOString();
  if (pdfDate.has(url)) return pdfDate.get(url);
  let iso = NOW.toISOString();
  const r = await politeGet(url);
  if (r.ok && r.lastModified) iso = new Date(r.lastModified).toISOString();
  else if (r.ok) { const y = newestYearInText(r.body?.toString("latin1") ?? ""); if (y && y < NOW.getUTCFullYear()) { iso = `${y}-12-31T00:00:00Z`; pdfByYear.add(url); } }
  pdfDate.set(url, iso);
  return iso;
}

const staged = [];
for (const v of cand.values()) {
  const lm = v.licence_match;
  let lic = lm && lm.how !== "none" ? licByNumber.get(`${lm.licence_state}|${lm.licence_number}`) : null;
  let how = lm?.how ?? "none";
  const vlat = Number(v.lat) || null, vlng = Number(v.lng) || null;
  // A group with several locations shares one website: take the licence nearest this venue's point,
  // and if that is still over 100 m, look for a licence at this point by name or street address.
  const siteLics = licBySite.get(root(v.website)) ?? [];
  if ((how === "website" || !lic) && siteLics.length) {
    const near = vlat ? [...siteLics].filter((r) => r.lat != null).sort((a, b) => haversineM(vlat, vlng, a.lat, a.lng) - haversineM(vlat, vlng, b.lat, b.lng)) : siteLics;
    lic = near[0] ?? siteLics[0]; how = "website";
  }
  if (vlat && (!lic || (lic.lat != null && haversineM(vlat, vlng, lic.lat, lic.lng) > 100))) {
    const fits = (r) => (v.type === "store" ? r.venue_type === "store" : r.venue_type !== "store");
    const here = (licByState[v.state] ?? []).filter((r) => r.lat != null && fits(r) && haversineM(vlat, vlng, r.lat, r.lng) <= 100);
    const byName = here.filter((r) => nameScore(v.name, r.name) >= 0.67)[0];
    const ak = addressKey(v.address);
    // Shopping centres share one street address: a different trading name at the same address only counts when
    // the licence is held under a company name (LLC, Inc, Corp) or the names overlap.
    const sameBiz = (r) => sameAddressOk(v.name, r);
    const byAddr = ak ? here.find((r) => addressKey(r.address) === ak && sameBiz(r)) : null;
    // Census geocodes can land a few hundred meters off: the same strong name in the same zip, or within 1 km, is the
    // same business (2 Dec hand check: Keg N Bottle, Richard's Liquors).
    const wide = !byName && !byAddr ? (licByState[v.state] ?? []).filter((r) => fits(r) && nameScore(v.name, r.name) >= 0.8
      && ((v.zip && r.zip === v.zip) || (r.lat != null && haversineM(vlat, vlng, r.lat, r.lng) <= 1000)))[0] : null;
    // 3 Dec: names compared without trade words ("Albatross Wines" and "Albatross Wine Company") within 300 m.
    const dn = distinctive(v.name);
    const near300 = !byName && !byAddr && !wide && dn ? (licByState[v.state] ?? []).filter((r) => r.lat != null && fits(r)
      && haversineM(vlat, vlng, r.lat, r.lng) <= 300
      && Math.max(nameScore(dn, distinctive(r.name)), nameScore(dn, distinctive(r.legal_name ?? ""))) >= 0.8)[0] : null;
    if (byName) { lic = byName; how = "name_and_distance"; }
    else if (byAddr) { lic = byAddr; how = "same_address"; }
    else if (wide) { lic = wide; how = "name_and_zip"; }
    else if (near300) { lic = near300; how = "name_within_300m"; }
    else if (v.zip) {
      // Licences that could not be geocoded: same zip and same street address, or same zip and a strong name match.
      const zipped = (licByState[v.state] ?? []).filter((r) => r.lat == null && r.zip === v.zip && fits(r));
      const z = (ak && zipped.find((r) => addressKey(r.address) === ak && sameBiz(r))) || zipped.find((r) => nameScore(v.name, r.name) >= 0.8);
      if (z) { lic = z; how = "zip_and_address_or_name"; }
    }
  }
  const lat = vlat || lic?.lat || null, lng = vlng || lic?.lng || null;
  const pin = lic?.lat != null && lat ? Math.round(haversineM(lat, lng, lic.lat, lic.lng)) : null;
  const claims = [];
  for (const c of claimsByRef.get(v.text_id) ?? []) {
    claims.push({ species_slug: c.species, counts: true, line_text: c.evidence_line, source_kind: c.source_kind, source_url: c.source_url, observed_at: await sourceDate(c.source_url, c.source_kind) });
  }
  // Store catalogs and Common Crawl checks carry their product or menu lines, not a claims CSV row.
  const ev = v.store_evidence ?? v.cc_evidence;
  if (!claims.length && ev) {
    const when = `${ev.checked_on ?? NOW.toISOString().slice(0, 10)}T00:00:00Z`;
    const fold = (t) => (t ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    for (const sp of (v.counted ?? []).filter((k) => !k.endsWith("_group"))) {   // never groups (DECISIONS 2026-12-05)
      const word = sp.replace(/^x_/, "").replace(/_group$/, "").replace(/_/g, " ");
      const line = (ev.lines ?? []).find((l) => fold(l).includes(word.split(" ")[0].slice(0, 5))) ?? `${sp} (${ev.via})`;
      claims.push({ species_slug: sp, counts: true, line_text: line, source_kind: v.type === "store" ? "catalog_product" : "menu_line", source_url: v.website, observed_at: when });
    }
  }
  const venue = {
    venue_type: v.type === "bar" ? "bar" : v.type === "store" ? "store" : "restaurant",
    chain_status: lic?.chain_status ?? "independent", licence_status: lic?.licence_status ?? null,
    licence_expires_on: lic?.licence_expires_on ?? null, website: v.website,
    // Overture-found venues: the pin is the Overture point; it must sit within 100 m of the licence address.
    pin_distance_m: lic ? (["zip_and_address_or_name", "name_and_zip", "name_within_300m"].includes(how) ? 0 : pin ?? 0)
      // Fallback tier (decided 3 Dec): states with no licence list publish on their own website's evidence.
      : !licByState[v.state] ? 0 : null, closed_signals: [],
  };
  const d = decideVenue({ venue, claims }, NOW);
  const reasons = [...d.reasons];
  // Overture sometimes gives a place another business's website (2 Dec hand check: a Spec's store on fatdogbeverages.com).
  // When no 4-letter piece of the name appears in the host, a person checks before it publishes.
  const host = (root(v.website) ?? "").replace(/\.[a-z]+$/, "").replace(/[^a-z0-9]/g, "");
  const all = String(v.name ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " ").replace(/[^a-z0-9 ]/g, " ").split(/\s+/).filter(Boolean);
  const words = all.filter((w) => w.length >= 3 && !["the", "and", "bar", "inc", "llc"].includes(w));
  const initials = all.filter((w) => !["the", "and", "of"].includes(w)).map((w) => w[0]).join("");
  // Short names and abbreviations count (Everson Royce Bar on erbla.com, H Street Beverage Warehouse on hstliquors.com).
  const siteMatchesName = !words.length || words.some((w) => host.includes(w.slice(0, Math.min(4, w.length))))
    || (initials.length >= 2 && host.includes(initials.slice(0, Math.min(3, initials.length))));
  if (!siteMatchesName) reasons.push("website_may_belong_to_another_business");
  // Partial lists (Chicago only, Milwaukee only, two Maryland counties): a venue with no licence of any kind within 15 km
  // lies outside the list's area, which is a missing source, not a failed match.
  const covered = licByState[v.state] && (!vlat || licByState[v.state].some((r) => r.lat != null && haversineM(vlat, vlng, r.lat, r.lng) <= 15000));
  if (!lic) reasons.push(!licByState[v.state] ? "no_licence_source" : covered ? "no_licence_match" : "outside_licence_coverage");
  if (how === "candidate") reasons.push("licence_match_needs_person");
  if (lic && pin != null && pin > 100 && how === "website") reasons.push("licence_is_another_location");
  let decision = d.decision === "publish" && ((!lic && licByState[v.state]) || how === "candidate" || !siteMatchesName) ? "hold" : d.decision;
  // A PDF dated only by the years printed in it is a weaker signal than a Last-Modified header: hold, do not hide.
  if (decision === "hide" && reasons.includes("evidence_expired") && claims.every((c) => c.source_kind !== "pdf_text" || pdfByYear.has(c.source_url))) {
    decision = "hold"; reasons.push("pdf_may_be_old");
  }
  staged.push({
    name: v.name, city: v.city ?? lic?.city ?? "", state: v.state, venue_type: venue.venue_type, chain_status: venue.chain_status,
    tier: lic ? "licence" : !licByState[v.state] ? "website_only" : null,
    website: v.website, lat, lng, decision, reasons: decision === "publish" ? [] : reasons, species: d.distinct, badge: d.badge,
    needs_audit: d.needs_audit, licence: lic ? { how, number: lic.licence_number, type: lic.licence_type, status: lic.licence_status, expires: lic.licence_expires_on, pin_m: pin } : null,
    evidence: claims.map((c) => ({ species: c.species_slug, line: c.line_text, kind: c.source_kind, url: c.source_url, dated: c.observed_at.slice(0, 10) })),
    checked: NOW.toISOString().slice(0, 10), sources: v.sources ?? [], listed_on: d.listed_on ?? null,
  });
}

// Verified stores from the directory shops route.
const storesFile = path.join(C, "verified_stores.json");
if (fs.existsSync(storesFile)) for (const s of JSON.parse(fs.readFileSync(storesFile, "utf8"))) {
  if (!s.evidence?.species?.length || cand.has(root(s.website))) continue;
  staged.push({
    name: s.name, city: s.city, state: s.licence_state, venue_type: "store", chain_status: s.chain_status, website: s.website,
    lat: s.lat, lng: s.lng, decision: s.decision.decision, reasons: s.decision.reasons, species: s.evidence.species,
    badge: s.decision.badge ?? null, needs_audit: s.decision.needs_audit, licence: { how: "licence_list", number: s.licence_number, type: s.licence_type, status: s.licence_status, expires: s.licence_expires_on, pin_m: s.website_match?.distance_m ?? null },
    evidence: s.evidence.claims.map((c) => ({ species: c.species, line: c.line, kind: s.evidence.via, url: s.website, dated: "2026-11-15" })),
    checked: "2026-11-15", listed_on: "2026-11-15",
  });
}

// One website carried by differently named places, or by places in several states, is usually Overture giving
// a site to the wrong business (3 Dec check: grandliquors.com on a Grover Beach store and an Astoria, NY store).
// A branch chain keeps one name in one state; anything else waits for a person.
{
  const G = /\b(the|liquors?|wines?|spirits?|beverages?|bottle|shop|store|market|deli|bar|grill|restaurant|cantina|kitchen|cocina|taqueria|tavern|pub|lounge|cafe|co|inc|llc|corp|and)\b/gi;
  const key = (n) => (String(n ?? "").toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(G, " ").trim().split(/\s+/)[0] || "").replace(/s$/, "");
  const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; } };
  const byHost = new Map();
  for (const s of staged) { const h = host(s.website); if (!byHost.has(h)) byHost.set(h, []); byHost.get(h).push(s); }
  for (const group of byHost.values()) {
    if (new Set(group.map((s) => s.state)).size < 2 && new Set(group.map((s) => key(s.name))).size < 2) continue;
    // Keep the places whose name is in the website address, when they are all in one state; hold the rest.
    const h = host(group[0].website).replace(/[^a-z0-9]/g, "");
    const own = group.filter((s) => key(s.name).length >= 3 && h.includes(key(s.name)));
    const ownOk = new Set(own.map((s) => s.state)).size === 1;
    for (const s of group) if (s.decision === "publish" && !(ownOk && own.includes(s))) { s.decision = "hold"; s.reasons = ["website_shared_by_different_businesses"]; }
  }
}
// A person's review answers (data/venues_review_*.json, from the review page) come last and win.
// "publish" with licence "drop" publishes on the website tier without the licence the matcher proposed.
{
  const files = fs.readdirSync("data").filter((f) => /^venues_review_.*\.json$/.test(f)).sort();
  const review = new Map();
  // Two places can share a rounded point (a store and its licence name): an answer names its place, so match the name too.
  for (const f of files) for (const o of JSON.parse(fs.readFileSync(path.join("data", f), "utf8"))) { review.set(`${o.key}|${o.name}`, o); if (!review.has(o.key) || f === files.at(-1)) review.set(o.key, o); }
  const keyOf = (s) => { let h = s.website; try { h = new URL(s.website).hostname.replace(/^www\./, ""); } catch {}
    return `${h}:${Number(s.lat).toFixed(4)}:${Number(s.lng).toFixed(4)}`.replace(/[^A-Za-z0-9_-]/g, "_"); };
  let applied = 0;
  for (const s of staged) {
    const o = review.get(`${keyOf(s)}|${s.name}`) ?? review.get(keyOf(s));
    if (!o) continue;
    applied++;
    if (o.rename) s.name = o.rename;
    if (o.state_fix) s.state = o.state_fix;
    s.reviewed = { answer: o.answer, action: o.action, on: files.at(-1).match(/\d{4}-\d{2}-\d{2}/)?.[0] ?? null };
    if (o.action === "no") { s.decision = "hold"; s.reasons = [o.reason ?? "reviewed_do_not_publish"]; }
    else if (o.action === "hold") { s.decision = "hold"; s.reasons = [o.reason ?? "reviewed_hold"]; }
    else if (o.action === "publish" && s.decision !== "hide") {
      if (o.licence === "drop") s.licence = null;
      s.tier = s.licence ? "licence" : "website_only";
      s.decision = "publish"; s.reasons = [];
    }
  }
  console.log("review answers applied", applied, "of", review.size);
}
fs.writeFileSync(path.join(OUT, "staged_venues.json"), JSON.stringify(staged, null, 1));
const pub = staged.filter((s) => s.decision === "publish" && s.lat && s.lng);
fs.writeFileSync(path.join(OUT, "venues_public.geojson"), JSON.stringify({
  type: "FeatureCollection",
  features: pub.map((s) => ({ type: "Feature", geometry: { type: "Point", coordinates: [s.lng, s.lat] },
    properties: { name: s.name, type: s.venue_type, chain: s.chain_status, city: s.city, state: s.state, species: s.species, badge: s.badge, tier: s.tier, website: s.website, checked: s.checked } })),
}));
fs.writeFileSync(path.join(OUT, "review.csv"), Papa.unparse(staged.map((s) => ({
  decision: s.decision, reasons: s.reasons.join(";"), name: s.name, city: s.city, state: s.state, type: s.venue_type, chain: s.chain_status,
  species_count: s.species.length, species: s.species.join(", "), badge: s.badge ?? "", needs_audit: s.needs_audit ? "yes" : "", licence_link: s.licence?.how ?? "none",
  licence_pin_m: s.licence?.pin_m ?? "", website: s.website, first_evidence: s.evidence[0]?.line ?? "", evidence_url: s.evidence[0]?.url ?? "",
}))));
const t = {};
for (const s of staged) { const k = `${s.decision}`; t[k] = (t[k] ?? 0) + 1; }
const r = {};
for (const s of staged.filter((x) => x.decision !== "publish")) for (const x of s.reasons) r[x] = (r[x] ?? 0) + 1;
console.log("staged", staged.length, JSON.stringify(t), "| hold and hide reasons", JSON.stringify(r));
const by = {};
for (const s of pub) by[`${s.state} ${s.venue_type}`] = (by[`${s.state} ${s.venue_type}`] ?? 0) + 1;
console.log("publish by state and type", JSON.stringify(by));
console.log("stale PDFs:", [...pdfDate.values()].filter((d) => (NOW - new Date(d)) / 86400000 > 365).length, "of", pdfDate.size);
