#!/usr/bin/env node
// How good is the lead site check? Reads websites, writes nothing to the database.
//   node scripts/venues/site_check_eval.mjs [--known=160] [--none=240]
// known: published places whose own website listed 2+ agaves (how many does the check find again?)
// none:  leads the check called "no agaves" (how many does it find now?)
// The repository is public, so logs show counts and hashed ids only, never venue rows.
import fs from "node:fs";
import { createHash } from "node:crypto";
import { buildAliasTable } from "./lib/aliases.mjs";
import { politeGet, pickMenuLinks } from "./lib/http.mjs";
import { checkSite } from "./lib/site_check.mjs";
import { getClient, parseArgs } from "./lib/stage.mjs";
import { fetchShopRange, summarizeRange } from "./lib/shop_range.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { pdfToText } from "./lib/menu_fetch.mjs";

const args = parseArgs(), db = getClient();
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const id = (s) => createHash("sha1").update(String(s)).digest("hex").slice(0, 8);
const cache = new Map();
const get = (u) => { if (!cache.has(u)) cache.set(u, politeGet(u)); return cache.get(u); };

async function oldCheck(url, type) {
  if (type === "store") {
    const range = await fetchShopRange(url, get);
    if (range.ok) { const s = summarizeRange(range.products, table); return { readable: true, species: s.agaves, qualifies: s.agaves.length >= 2 }; }
    if (range.botCheck) return { readable: false, reason: "bot_check", species: [] };
  }
  const home = await get(url);
  if (!home.ok) return { readable: false, reason: `${home.reason} ${home.status ?? ""}`, species: [] };
  const species = new Set(), add = (i) => analyzeMenu(i, table).distinctNonEspadin.forEach((s) => species.add(s));
  add({ html: home.text });
  for (const l of pickMenuLinks(home.text ?? "", url, 3)) {
    const p = await get(l);
    if (!p.ok) continue;
    if (/pdf/i.test(p.contentType) || /\.pdf($|\?)/i.test(l)) add({ text: pdfToText(p.body), format: "pdf" }); else if (p.text) add({ html: p.text });
  }
  return { readable: true, species: [...species], qualifies: species.size >= 2 };
}

async function page(q) { const out = []; for (let f = 0; ; f += 1000) { const { data, error } = await q().range(f, f + 999); if (error) throw new Error(error.message); out.push(...data); if (data.length < 1000) return out; } }
const pick = (rows, key, n) => [...rows].sort((a, b) => id(a[key]).localeCompare(id(b[key]))).slice(0, n);
const known = pick((await page(() => db.from("venues").select("id, website, venue_type").eq("status", "published").eq("country_code", "US").not("website", "is", null).order("id"))), "id", Number(args.known ?? 160)).map((v) => ({ set: "known", key: v.id, url: v.website, type: v.venue_type }));
const none = pick((await page(() => db.from("venue_leads").select("place_id, website, lead_type").eq("outcome", "no_agaves").not("website", "is", null).order("place_id"))), "place_id", Number(args.none ?? 240)).map((v) => ({ set: "none", key: v.place_id, url: v.website, type: v.lead_type ?? "bar" }));
const jobs = [...known, ...none], tally = {}, reasons = {};
let pages = 0;
const label = (r) => (!r.readable ? "unreadable" : r.qualifies ? "qualifies" : r.species.length ? "one" : "none");
const safe = async (f) => { try { return await f(); } catch (e) { return { readable: false, reason: `error ${String(e?.message ?? e).slice(0, 60)}`, species: [] }; } };
await Promise.all(Array.from({ length: 24 }, async () => {
  for (let j = jobs.shift(); j; j = jobs.shift()) {
    const old = await safe(() => oldCheck(j.url, j.type)), now = await safe(() => checkSite(j.url, j.type, table, { get }));
    const k = `${j.set} ${j.type === "store" ? "store" : "bar"}`;
    ((tally[k] ??= {})[`${label(old)} -> ${label(now)}`] ??= []).push(id(j.key));
    if (!now.readable) { const r = `${k}: ${now.reason}`.replace(/moved to .*/, "moved"); (reasons[r] ??= []).push(id(j.key)); }
    pages += now.pages ?? 0;
  }
}));
for (const [k, v] of Object.entries(tally)) for (const [c, ids] of Object.entries(v).sort((a, b) => b[1].length - a[1].length)) console.log(`${k} | ${c} | ${ids.length} | ${ids.slice(0, 40).join(" ")}`);
for (const [r, ids] of Object.entries(reasons).sort((a, b) => b[1].length - a[1].length)) console.log(`why ${r} | ${ids.length} | ${ids.slice(0, 10).join(" ")}`);
console.log(`pages read by the new check: ${pages}`);
