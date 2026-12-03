#!/usr/bin/env node
// Turn the staged venues (decision "publish") into SQL for public.venues, venue_sources, venue_menu_snapshots and
// venue_claims. Ids are derived from stable keys (website host and map point), so a re-run updates rows in place
// instead of adding copies. Writes chunk files to OUT_DIR (default .cache/venues/import) for the Supabase SQL runner.
// Also writes data/venues_import.json (the same rows as JSON) for scripts/venues/import_supabase.mjs.
// Usage: node scripts/venues/import_sql.mjs [staged_venues.json] [places_verified.csv]
// Nothing here connects to a database; the SQL is applied separately after review.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import Papa from "papaparse";

const C = ".cache/venues";
const staged = JSON.parse(fs.readFileSync(process.argv[2] || path.join(C, "staging/staged_venues.json"), "utf8"));
const placesCsv = process.argv[3] || path.join(C, "places/places_verified.csv");
const OUT = process.env.OUT_DIR || path.join(C, "import");
const RELEASE = "2026-11-18.0";
const SPECIES_SLUGS = new Set(["alto", "arroqueno", "barril", "bicuixe", "castilla", "cenizo", "chahuiqui", "chuparrosa", "churique",
  "cimarron", "cincoanero", "coyote", "cuishe", "espadilla", "espadin", "henequen", "jabali", "lamparillo", "lumbre", "lyobaa_coyote",
  "madrecuixe", "manso_sahuayo", "masparillo", "mexicano", "montana", "pacifica", "papalote", "pulque_chino", "pulquero", "rayo",
  "salmiana", "sierra_negra", "tepemete", "tepextate", "tobala", "tobaziche", "verde", "warash", "weber_azul", "wocomahi"]);

const uuid = (key) => { const h = crypto.createHash("sha1").update(`mezcalomano-venues:${key}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${((parseInt(h[16], 16) & 3) | 8).toString(16)}${h.slice(17, 20)}-${h.slice(20, 32)}`; };
const q = (v) => (v === null || v === undefined || v === "" ? "null" : `'${String(v).replace(/'/g, "''")}'`);
const slugify = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60);
const norm = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return null; } };
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString();

// Overture place id and street address for each staged venue (same name, same point).
const places = [];
for (const p of Papa.parse(fs.readFileSync(placesCsv, "utf8"), { header: true, skipEmptyLines: true }).data) places.push(p);
const placeFor = (v) => places.find((p) => p.name === v.name && Math.abs(Number(p.lat) - v.lat) < 1e-5 && Math.abs(Number(p.lng) - v.lng) < 1e-5)
  ?? places.find((p) => Math.abs(Number(p.lat) - v.lat) < 1e-5 && Math.abs(Number(p.lng) - v.lng) < 1e-5 && host(p.website) === host(v.website));

const pub = staged.filter((v) => v.decision === "publish");
const slugs = new Set();
const rows = { venues: [], sources: [], snapshots: [], claims: [] };
const objs = { venues: [], venue_sources: [], venue_menu_snapshots: [], venue_claims: [] };
const GH = "0123456789bcdefghjkmnpqrstuvwxyz";
const geohash = (lat, lng, len = 7) => { let a = [-90, 90], b = [-180, 180], bit = 0, ch = 0, even = true, out = "";
  while (out.length < len) { const r = even ? b : a, v = even ? lng : lat, mid = (r[0] + r[1]) / 2;
    if (v >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; } even = !even;
    if (++bit === 5) { out += GH[ch]; bit = 0; ch = 0; } } return out; };
let noPlace = 0;
for (const v of pub) {
  const h = host(v.website);
  const id = uuid(`venue:${h}:${v.lat.toFixed(5)}:${v.lng.toFixed(5)}`);
  let slug = [slugify(v.name), slugify(v.city), (v.state ?? "").toLowerCase()].filter(Boolean).join("-");
  for (let n = 2; slugs.has(slug); n++) slug = `${slug.replace(/-\d+$/, "")}-${n}`;
  slugs.add(slug);
  const p = placeFor(v);
  if (!p) noPlace++;
  const address = p ? [p.address, p.city, [p.region, p.zip].filter(Boolean).join(" ")].filter(Boolean).join(", ") : null;
  const L = v.licence;
  const lastChecked = v.checked ?? v.evidence.map((e) => e.dated).filter(Boolean).sort().at(-1) ?? null;
  const reviewed = v.reviewed ? "kimber" : "auto";
  rows.venues.push(`(${q(id)}, ${q(slug)}, ${q(v.name)}, ${q(norm(v.name))}, ${q(address)}, ${q(v.city)}, ${q(v.state)}, 'US', ${v.lat}, ${v.lng}, `
    + `extensions.st_setsrid(extensions.st_makepoint(${v.lng}, ${v.lat}), 4326)::extensions.geography, `
    + `extensions.st_geohash(extensions.st_setsrid(extensions.st_makepoint(${v.lng}, ${v.lat}), 4326), 7), `
    + `${q(v.website)}, ${q(h)}, 'published', ${q(lastChecked)}, ${q(v.venue_type === "store" ? "store" : v.venue_type === "bar" ? "bar" : "restaurant")}, `
    + `${q(["independent", "chain"].includes(v.chain_status) ? v.chain_status : "unknown")}, `
    + `${L ? q(v.state) : "null"}, ${L ? q(L.number) : "null"}, ${L ? q(L.type) : "null"}, `
    + `${L ? q(["active", "expired", "suspended", "surrendered"].includes(L.status) ? L.status : "unknown") : "null"}, ${L ? q(L.expires) : "null"}, `
    + `${L ? q(lastChecked) : "null"}, now(), ${q(v.tier === "licence" && L ? "licence" : "website_only")}, `
    + `${q(`Import 2026-12-03 (${reviewed}). Sources: ${(v.sources ?? []).join(", ")}.`)})`);
  objs.venues.push({ id, slug, name: v.name, name_normalized: norm(v.name), address, city: v.city, region: v.state, country_code: "US",
    lat: v.lat, lng: v.lng, geom: `SRID=4326;POINT(${v.lng} ${v.lat})`, geohash7: geohash(v.lat, v.lng), website: v.website, website_domain: h,
    status: "published", last_checked_at: lastChecked, venue_type: v.venue_type === "store" ? "store" : v.venue_type === "bar" ? "bar" : "restaurant",
    chain_status: ["independent", "chain"].includes(v.chain_status) ? v.chain_status : "unknown",
    licence_state: L ? v.state : null, licence_number: L?.number ?? null, licence_type: L?.type ?? null,
    licence_status: L ? (["active", "expired", "suspended", "surrendered"].includes(L.status) ? L.status : "unknown") : null,
    licence_expires_on: L?.expires ?? null, licence_checked_at: L ? lastChecked : null, auto_published_at: "2026-12-03T17:00:00Z",
    verification_tier: v.tier === "licence" && L ? "licence" : "website_only", notes: `Import 2026-12-03 (${reviewed}). Sources: ${(v.sources ?? []).join(", ")}.` });
  if (p?.id) objs.venue_sources.push({ id: uuid(`source:overture:${p.id}`), venue_id: id, source: "overture", source_id: p.id,
    raw: { name: p.name, category: p.category, website: p.website }, licence: "CDLA-Permissive-2.0", release_id: RELEASE });
  if (p?.id) rows.sources.push(`(${q(uuid(`source:overture:${p.id}`))}, ${q(id)}, 'overture', ${q(p.id)}, ${q(JSON.stringify({ name: p.name, category: p.category, website: p.website }))}::jsonb, 'CDLA-Permissive-2.0', ${q(RELEASE)})`);
  const byUrl = new Map();
  for (const e of v.evidence) { if (!byUrl.has(e.url)) byUrl.set(e.url, []); byUrl.get(e.url).push(e); }
  for (const [url, list] of byUrl) {
    const sid = uuid(`snapshot:${id}:${url}`);
    const fetched = list.map((e) => e.dated).filter(Boolean).sort().at(-1) ?? lastChecked;
    const format = list.some((e) => e.kind === "pdf_text") ? "pdf" : "html";
    objs.venue_menu_snapshots.push({ id: sid, venue_id: id, url, format, fetched_at: fetched, status: "ok", mezcal_lines: list.map((e) => e.line.slice(0, 300)) });
    rows.snapshots.push(`(${q(sid)}, ${q(id)}, ${q(url)}, '${format}', ${q(fetched)}, 'ok', ${q(JSON.stringify(list.map((e) => e.line.slice(0, 300))))}::jsonb)`);
    for (const e of list) {
      const store = e.kind === "catalog_product" || v.venue_type === "store";
      const slugOk = SPECIES_SLUGS.has(e.species);
      objs.venue_claims.push({ id: uuid(`claim:${id}:${url}:${e.species}:${e.line}`), venue_id: id, snapshot_id: sid, kind: "species_listed",
        species_slug: slugOk ? e.species : null, species_group: slugOk ? null : e.species, line_text: e.line.slice(0, 300), confidence: "normal",
        state: "approved", reviewed_by: reviewed, reviewed_at: "2026-12-03T17:00:00Z", expires_at: addDays(e.dated ?? lastChecked, store ? 60 : 365),
        source_kind: store ? "catalog_product" : "menu_line" });
      rows.claims.push(`(${q(uuid(`claim:${id}:${url}:${e.species}:${e.line}`))}, ${q(id)}, ${q(sid)}, 'species_listed', ${slugOk ? q(e.species) : "null"}, `
        + `${slugOk ? "null" : q(e.species)}, ${q(e.line.slice(0, 300))}, 'normal', 'approved', ${q(reviewed)}, now(), `
        + `${q(addDays(e.dated ?? lastChecked, store ? 60 : 365))}, ${q(store ? "catalog_product" : "menu_line")})`);
    }
  }
}

const VCOLS = "id, slug, name, name_normalized, address, city, region, country_code, lat, lng, geom, geohash7, website, website_domain, status, last_checked_at, venue_type, chain_status, licence_state, licence_number, licence_type, licence_status, licence_expires_on, licence_checked_at, auto_published_at, verification_tier, notes";
const upd = (cols) => cols.split(", ").filter((c) => c !== "id").map((c) => `${c} = excluded.${c}`).join(", ");
// One row per id: the same line can appear twice on a page, and ON CONFLICT cannot touch a row twice in one statement.
const uniq = (a) => [...new Map(a.map((r) => [r.slice(2, 38), r])).values()];
for (const k of Object.keys(rows)) rows[k] = uniq(rows[k]);
for (const k of Object.keys(objs)) objs[k] = [...new Map(objs[k].map((o) => [o.id, o])).values()];
fs.writeFileSync(process.env.JSON_OUT || "data/venues_import.json", JSON.stringify(objs));
const chunk = (a, n) => Array.from({ length: Math.ceil(a.length / n) }, (_, i) => a.slice(i * n, i * n + n));
fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) fs.rmSync(path.join(OUT, f));
let n = 0;
const write = (sql) => fs.writeFileSync(path.join(OUT, `${String(++n).padStart(2, "0")}.sql`), sql);
for (const c of chunk(rows.venues, 150)) write(`insert into public.venues (${VCOLS}) values\n${c.join(",\n")}\non conflict (id) do update set ${upd(VCOLS).replace(/auto_published_at = excluded.auto_published_at, /, "")};`);
for (const c of chunk(rows.sources, 300)) write(`insert into public.venue_sources (id, venue_id, source, source_id, raw, licence, release_id) values\n${c.join(",\n")}\non conflict (source, source_id) do update set venue_id = excluded.venue_id, raw = excluded.raw, release_id = excluded.release_id;`);
for (const c of chunk(rows.snapshots, 400)) write(`insert into public.venue_menu_snapshots (id, venue_id, url, format, fetched_at, status, mezcal_lines) values\n${c.join(",\n")}\non conflict (id) do update set fetched_at = excluded.fetched_at, mezcal_lines = excluded.mezcal_lines;`);
for (const c of chunk(rows.claims, 800)) write(`insert into public.venue_claims (id, venue_id, snapshot_id, kind, species_slug, species_group, line_text, confidence, state, reviewed_by, reviewed_at, expires_at, source_kind) values\n${c.join(",\n")}\non conflict (id) do update set state = excluded.state, expires_at = excluded.expires_at, line_text = excluded.line_text;`);
console.log(`venues ${rows.venues.length} (no Overture match ${noPlace}), sources ${rows.sources.length}, snapshots ${rows.snapshots.length}, claims ${rows.claims.length}; ${n} files in ${OUT}`);
