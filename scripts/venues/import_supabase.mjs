#!/usr/bin/env node
/**
 * Load the reviewed venues into Supabase: data/venues_import.json -> venues, venue_sources, venue_menu_snapshots, venue_claims.
 * Built by scripts/venues/import_sql.mjs from the staged and reviewed data (3 Dec 2026: 650 venues, 4,600 claims).
 * Ids are stable, so running it again updates the same rows instead of adding copies.
 *
 * Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY (read from .env.local, never printed).
 * Run from the repo root:  node scripts/venues/import_supabase.mjs          (dry run: counts only)
 *                          node scripts/venues/import_supabase.mjs --write  (writes)
 */
import { createClient } from "@supabase/supabase-js";
import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const f of [".env.local", ".env"]) {
  const p = join(root, f);
  if (!existsSync(p)) continue;
  for (const line of readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}
const data = JSON.parse(readFileSync(join(root, "data", "venues_import.json"), "utf-8"));
const write = process.argv.includes("--write");
const order = [["venues", "id"], ["venue_sources", "source,source_id"], ["venue_menu_snapshots", "id"], ["venue_claims", "id"]];
for (const [t] of order) console.log(`${t}: ${data[t].length} rows`);
if (!write) { console.log("Dry run. Add --write to load them."); process.exit(0); }

const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) { console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (in .env.local)."); process.exit(1); }
const db = createClient(url, key, { auth: { persistSession: false } });
for (const [table, onConflict] of order) {
  const rows = data[table];
  for (let i = 0; i < rows.length; i += 300) {
    const { error } = await db.from(table).upsert(rows.slice(i, i + 300), { onConflict });
    if (error) { console.error(`${table} rows ${i}-${i + 299}: ${error.message}`); process.exit(1); }
  }
  console.log(`${table}: loaded ${rows.length}`);
}
const { count } = await db.from("venues").select("id", { count: "exact", head: true }).eq("status", "published");
console.log(`Published venues now in Supabase: ${count}`);
