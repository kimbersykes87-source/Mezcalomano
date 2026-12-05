// One-off fix (DECISIONS 2026-12-05: species are always individual agaves, never groups).
// Shop catalogue claims were stored as cuishe_group with no product line, so the karwinskii form they list was lost.
// The cached store reads (.cache/venues/city/stores_*.json, .cache/venues/cc*/cc_verified.json) still hold the product
// names. For each approved group-only catalogue claim on a published venue, this finds the venue's cached product lines,
// reads the form each names (Madrecuixe, Bicuixe, Tobaziche, Barril, Cuishe), adds one approved claim per form with the
// product name as its line, and sets the group claim to rejected (reason form_named). Nothing is deleted.
// Dry run by default; --apply writes. Run from the main checkout (it reads .cache there):
//   node --env-file=.env.local scripts/venues/fix_karwinskii_catalog.mjs [--apply] [--cache <dir>]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { karwinskiiForms } from "./lib/decide.mjs";

const APPLY = process.argv.includes("--apply");
const ci = process.argv.indexOf("--cache");
const CACHE = path.resolve(ci > 0 ? process.argv[ci + 1] : ".cache/venues");
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL || process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false } });

const host = (u) => { try { return new URL(/^https?:/.test(u) ? u : `https://${u}`).hostname.replace(/^www\./, "").toLowerCase(); } catch { return ""; } };
const KW = /karwinsk|cui(x|sh)|barril|toba(z|s)iche/i;
const fold = (t) => (t ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");

// host -> set of karwinskii product lines from every cached store read
const linesByHost = new Map();
const files = [];
const city = path.join(CACHE, "city");
if (fs.existsSync(city)) for (const f of fs.readdirSync(city)) if (/^stores_.*\.json$/.test(f)) files.push(path.join(city, f));
for (const d of fs.existsSync(CACHE) ? fs.readdirSync(CACHE) : []) {
  const f = path.join(CACHE, d, "cc_verified.json");
  if (/^cc/.test(d) && fs.existsSync(f)) files.push(f);
}
for (const f of files) {
  let data; try { data = JSON.parse(fs.readFileSync(f, "utf8")); } catch { continue; }
  if (!Array.isArray(data)) continue;
  for (const r of data) {
    const h = host(r?.host || r?.domain || r?.website || "");
    const lines = (r?.evidence?.lines ?? []).filter((l) => KW.test(fold(l)));
    if (!h || !lines.length) continue;
    if (!linesByHost.has(h)) linesByHost.set(h, new Set());
    for (const l of lines) linesByHost.get(h).add(l.trim());
  }
}

async function readAll(q) {
  const out = [];
  for (let a = 0; ; a += 1000) { const { data, error } = await q(a, a + 999); if (error) throw new Error(error.message); out.push(...data); if (data.length < 1000) return out; }
}
const venues = await readAll((a, b) => db.from("venues").select("id,name,city,region,website").eq("status", "published").order("id").range(a, b));
const vById = new Map(venues.map((v) => [v.id, v]));
const claims = (await readAll((a, b) => db.from("venue_claims").select("*").eq("species_group", "cuishe_group").is("species_slug", null).eq("state", "approved").order("id").range(a, b)))
  .filter((c) => vById.has(c.venue_id) && !karwinskiiForms(c.line_text || c.heading).length);

let fixed = 0, unmatched = [];
const inserts = [], rejects = [];
for (const c of claims) {
  const v = vById.get(c.venue_id);
  const lines = [...(linesByHost.get(host(v.website || "")) ?? [])];
  const byForm = new Map();
  for (const l of lines) for (const f of karwinskiiForms(l)) if (!byForm.has(f)) byForm.set(f, l);
  if (!byForm.size) { unmatched.push(`${v.name} (${v.region}) ${host(v.website || "")} | ${c.line_text}`); continue; }
  fixed++;
  console.log(`${v.name} (${v.region}): ${[...byForm].map(([f, l]) => `${f} <- "${l.slice(0, 70)}"`).join("; ")}`);
  for (const [f, l] of byForm) {
    const { id, created_at, updated_at, ...rest } = c;
    inserts.push({ ...rest, id: crypto.randomUUID(), species_slug: f, species_group: null, line_text: l.slice(0, 300) });
  }
  rejects.push(c.id);
}
console.log(`\n${claims.length} group-only claims with no form in their line; ${fixed} resolved from cached product names, ${unmatched.length} not:`);
for (const u of unmatched) console.log("  " + u);
if (!APPLY) { console.log("\nDry run. Add --apply to write."); process.exit(0); }
for (let i = 0; i < inserts.length; i += 200) { const { error } = await db.from("venue_claims").insert(inserts.slice(i, i + 200)); if (error) throw new Error(error.message); }
for (let i = 0; i < rejects.length; i += 200) {
  const { error } = await db.from("venue_claims").update({ state: "rejected", reject_reason: "form_named" }).in("id", rejects.slice(i, i + 200));
  if (error) throw new Error(error.message);
}
console.log(`Applied: ${inserts.length} claims added, ${rejects.length} group claims rejected.`);
