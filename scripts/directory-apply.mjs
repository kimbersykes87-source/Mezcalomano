#!/usr/bin/env node
/**
 * Puts Keep/Drop decisions from the admin Directory page live (run by .github/workflows/directory-apply.yml).
 *
 * The admin page only records decisions in public.directory_reviews (kind 'suggestion', applied_at null), so
 * Vercel never needs a GitHub token. This job, which can write to the repository, does the rest:
 *
 *   node scripts/directory-apply.mjs --prepare [--out .bot]
 *       Reads waiting decisions. Writes kept links into data/Species_Final - Website.csv (add, or replace the
 *       failing link for a swap) and any missing shop host into data/us-shops.json. Writes .bot/apply.json
 *       (ids, summary) and prints "pending=N" for the workflow. Changes nothing when N is 0.
 *   node scripts/directory-apply.mjs --mark [--out .bot]
 *       After the commit is on main: sets applied_at on the decisions listed in .bot/apply.json.
 *
 * Env: NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY. Node 20+, no dependencies.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const CSV_PATH = path.join(ROOT, "data", "Species_Final - Website.csv");
const SHOPS_PATH = path.join(ROOT, "data", "us-shops.json");
const args = process.argv.slice(2);
const OUT = args.includes("--out") ? args[args.indexOf("--out") + 1] : path.join(ROOT, ".bot");

const SB = (process.env.NEXT_PUBLIC_SUPABASE_URL || "").replace(/\/$/, "");
const KEY = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
if (!SB || !KEY) {
  console.error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required");
  process.exit(2);
}
const sb = (p, init = {}) =>
  fetch(`${SB}/rest/v1/${p}`, { ...init, headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, "Content-Type": "application/json", ...(init.headers || {}) } });

const norm = (s) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const toSlug = (n) => norm(n).trim().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
const cleanUrl = (u) => { try { const x = new URL(u); return `${x.origin}${x.pathname}`.replace(/\/$/, ""); } catch { return u; } };
const host = (u) => { try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return ""; } };
// The seeder's duplicate_producer rule: one producer twice on an agave only with links on different shops.
const shopKey = (producer, url) => `${norm(producer).replace(/\s+/g, " ").trim()}|${host(url).toLowerCase()}`;

// Same CSV handling as scripts/directory-weekly.mjs, so the file comes back byte for byte apart from the edits.
function parseCsv(text) {
  const rows = []; let row = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; } else field += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && text[i + 1] === "\n") i++; row.push(field); rows.push(row); row = []; field = ""; }
    else field += c;
  }
  if (field.length || row.length) { row.push(field); rows.push(row); }
  return rows.filter((r) => r.some((v) => v !== ""));
}
const csvField = (v) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

async function prepare() {
  const r = await sb("directory_reviews?kind=eq.suggestion&applied_at=is.null&select=id,species_slug,species,producer,url,result,from_url&order=created_at.asc");
  if (!r.ok) throw new Error(`reading decisions: HTTP ${r.status}`);
  const rows = await r.json();
  fs.mkdirSync(OUT, { recursive: true });
  if (!rows.length) {
    console.log("pending=0");
    return;
  }

  const raw = fs.readFileSync(CSV_PATH, "utf8");
  const nl = raw.includes("\r\n") ? "\r\n" : "\n";
  const table = parseCsv(raw);
  const h = table[0], iN = h.indexOf("common_name"), iP = h.indexOf("producers"), iL = h.indexOf("producer_links");
  const species = table.slice(1).map((row) => {
    const quoted = row[iP].startsWith('"') && row[iP].endsWith('"');
    const names = row[iP].replace(/^"+|"+$/g, "").split(",").map((s) => s.trim()).filter(Boolean);
    const links = row[iL].split(",").map((s) => s.trim()).filter(Boolean);
    return { row, quoted, slug: toSlug(row[iN]), pairs: names.map((n, i) => ({ producer: n, url: links[i] || "" })) };
  });
  const shops = JSON.parse(fs.readFileSync(SHOPS_PATH, "utf8"));
  const hostSet = new Set(shops.hosts.map((x) => x.replace(/^www\./, "")));

  const live = [], skipped = [], newHosts = [];
  for (const d of rows.filter((x) => x.result === "kept")) {
    const sp = species.find((s) => s.slug === d.species_slug);
    if (!sp) { skipped.push(`${d.species}, ${d.producer}: species not found`); continue; }
    if (sp.pairs.some((p) => cleanUrl(p.url) === cleanUrl(d.url))) { skipped.push(`${d.species}, ${d.producer}: already listed`); continue; }
    // Never write what the seeder refuses: it would stop every other kept link going live too.
    const clash = sp.pairs.find((p) => p.url !== d.from_url && shopKey(p.producer, p.url) === shopKey(d.producer, d.url));
    if (clash) { skipped.push(`${d.species}, ${d.producer}: already listed at ${host(d.url)} (${clash.url}), one link per shop`); continue; }
    const old = d.from_url ? sp.pairs.find((p) => p.url === d.from_url) : null;
    if (old) old.url = d.url;
    else sp.pairs.push({ producer: d.producer, url: d.url });
    live.push(`${d.species}, ${d.producer}: ${d.url}`);
    const hh = host(d.url);
    if (hh && !hostSet.has(hh)) { hostSet.add(hh); newHosts.push(hh); }
  }

  if (live.length) {
    for (const s of species) {
      const p = s.pairs.map((x) => x.producer).join(",");
      s.row[iP] = s.quoted ? `"${p}"` : p;
      s.row[iL] = s.pairs.map((x) => x.url).join(",");
    }
    fs.writeFileSync(CSV_PATH, table.map((r) => r.map(csvField).join(",")).join(nl) + nl);
  }
  if (newHosts.length) {
    shops.hosts = [...new Set([...shops.hosts, ...newHosts])].sort();
    fs.writeFileSync(SHOPS_PATH, JSON.stringify(shops, null, 2) + "\n");
  }

  const dropped = rows.filter((x) => x.result === "dropped").length;
  const summary = { ids: rows.map((x) => x.id), live, skipped, dropped, newHosts };
  fs.writeFileSync(path.join(OUT, "apply.json"), JSON.stringify(summary, null, 2));
  const msg = [
    `Directory: ${live.length} US listing(s) approved in admin`,
    "",
    ...live.map((l) => `- ${l}`),
    ...(skipped.length ? ["", "Skipped:", ...skipped.map((s) => `- ${s}`)] : []),
    "",
    `Dropped in admin: ${dropped} (never suggested again).`,
  ].join("\n");
  fs.writeFileSync(path.join(OUT, "apply-commit.txt"), msg + "\n");
  console.log(`pending=${rows.length}`);
  console.error(msg);
}

async function mark() {
  const { ids } = JSON.parse(fs.readFileSync(path.join(OUT, "apply.json"), "utf8"));
  if (!ids?.length) return;
  const r = await sb(`directory_reviews?id=in.(${ids.join(",")})`, { method: "PATCH", body: JSON.stringify({ applied_at: new Date().toISOString() }), headers: { Prefer: "return=minimal" } });
  if (!r.ok) throw new Error(`marking applied: HTTP ${r.status}`);
  console.error(`marked ${ids.length} decision(s) applied`);
}

(args.includes("--mark") ? mark() : prepare()).catch((e) => { console.error(e.message); process.exit(1); });
