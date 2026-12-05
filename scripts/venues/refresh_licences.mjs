#!/usr/bin/env node
// Refresh licence dates on linked venues from the current state lists, so the nightly lapse rule acts on today's list and
// not on the date stored when the venue was linked. Read only by default: prints counts and writes
// .tmp/venues/licence_refresh_<date>.json (venue ids, outcome, old and new dates; no names).
//   node scripts/venues/licences_ingest.mjs --raw CO TX ...     (refresh the lists first; --raw is needed)
//   node scripts/venues/refresh_licences.mjs                   (venues read from Supabase, read only)
//   node scripts/venues/refresh_licences.mjs --from venues.json (venues from a JSON export instead)
//   node scripts/venues/refresh_licences.mjs --write           (writes licence_expires_on and licence_checked_at)
// Env for Supabase (never printed): NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// It never changes licence_status or venues.status: missing licences are listed for a person.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "./lib/licences/index.mjs";
import { buildIndex, refreshOne } from "./lib/licence_refresh.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const f of [".env.local", ".env"]) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const argv = process.argv.slice(2);
const WRITE = argv.includes("--write");
const from = argv.includes("--from") ? argv[argv.indexOf("--from") + 1] : null;
const now = new Date();
const today = now.toISOString().slice(0, 10);
const LIC = path.join(root, ".cache/venues/licences");
const COLS = "id,licence_state,licence_number,licence_expires_on,licence_status,licence_checked_at,status";

let db = null;
if (!from || WRITE) {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) { console.error("Supabase env missing: use --from <export.json> for a read-only run."); process.exit(1); }
  const { createClient } = await import("@supabase/supabase-js");
  db = createClient(url, key, { auth: { persistSession: false } });
}

async function readVenues() {
  if (from) return JSON.parse(fs.readFileSync(from, "utf8"));
  const out = [];
  for (let i = 0; ; i += 1000) {
    const { data, error } = await db.from("venues").select(COLS).not("licence_number", "is", null).range(i, i + 999);
    if (error) throw new Error(error.message);
    out.push(...data);
    if (data.length < 1000) return out;
  }
}

const venues = (await readVenues()).filter((v) => v.licence_state && v.licence_number);
const indexes = new Map();
for (const st of new Set(venues.map((v) => v.licence_state))) {
  const raw = path.join(LIC, "raw", `${st}.json`);
  indexes.set(st, fs.existsSync(raw) && ADAPTERS[st] ? buildIndex(JSON.parse(fs.readFileSync(raw, "utf8")), ADAPTERS[st], today) : null);
}
const at = now.toISOString();
const results = venues.map((v) => ({ v, r: refreshOne(v, indexes.get(v.licence_state), today, at) }));

const tally = {};
for (const { v, r } of results) (tally[v.licence_state] ??= {})[r.outcome] = (tally[v.licence_state][r.outcome] ?? 0) + 1;
for (const [st, t] of Object.entries(tally).sort()) console.log(st, JSON.stringify(t));
const out = path.join(root, ".tmp/venues", `licence_refresh_${today}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(results.map(({ v, r }) => ({ id: v.id, state: v.licence_state, status: v.status, outcome: r.outcome,
  old_expires: v.licence_expires_on ?? null, new_expires: r.set?.licence_expires_on ?? null })), null, 1));
console.log(`written ${out}`);

if (WRITE) {
  let n = 0;
  for (const { v, r } of results.filter(({ r }) => r.set)) {
    const { error } = await db.from("venues").update(r.set).eq("id", v.id);
    if (error) throw new Error(`${v.id}: ${error.message}`);
    n++;
  }
  console.log(`updated ${n} venues`);
} else console.log("read only (pass --write to update licence dates)");
