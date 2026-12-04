// One-off catch-up for reviews made while Phase 1 only recorded them (approve and reject did not change the place).
// For each place, the latest approved or rejected review sets the status the review page now sets at once:
// approved -> published, rejected -> hidden (never deleted). Closed places are left alone.
//
// Read only by default: prints what would change. --write applies it. Prints counts and names only, no other data.
// The public site's cached venue list refreshes within a day, or straight away after the next approve or reject.
//
//   node scripts/venues/apply_reviews.mjs            # dry run
//   node scripts/venues/apply_reviews.mjs --write    # apply

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const WRITE = process.argv.includes("--write");

/** Status the latest review asks for, or null when nothing needs to change. Mirrors statusAfterReview in venues-admin.ts. */
export function statusFor(reviewState, current) {
  if (current === "closed") return null;
  const next = reviewState === "approved" ? "published" : reviewState === "rejected" ? "hidden" : null;
  return next && next !== current ? next : null;
}

function loadEnv() {
  const file = path.join(root, ".env.local");
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}

async function main() {
  loadEnv();
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: rows, error } = await db.from("venue_decisions")
    .select("venue_id,review_state,reviewed_at,venue:venues(id,name,city,region,status)")
    .in("review_state", ["approved", "rejected"]).order("reviewed_at", { ascending: false }).limit(5000);
  if (error) throw new Error(error.message);

  const seen = new Set(), changes = [];
  for (const r of rows) {
    if (seen.has(r.venue_id)) continue;
    seen.add(r.venue_id);
    const v = Array.isArray(r.venue) ? r.venue[0] : r.venue;
    const next = statusFor(r.review_state, v?.status ?? null);
    if (next) changes.push({ id: r.venue_id, label: `${v.name} (${v.city}, ${v.region})`, from: v.status, to: next });
  }

  console.log(`${seen.size} reviewed places; ${changes.length} need their status changed${WRITE ? "" : " (dry run)"}`);
  for (const c of changes) console.log(`  ${c.from} -> ${c.to}: ${c.label}`);
  if (!WRITE) return;
  for (const c of changes) {
    const { error: e } = await db.from("venues").update({ status: c.to }).eq("id", c.id).eq("status", c.from);
    if (e) throw new Error(`${c.label}: ${e.message}`);
  }
  console.log(`Applied ${changes.length}.`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error("[apply_reviews] failed:", String(err?.message || err).slice(0, 300)); process.exitCode = 1; });
}
