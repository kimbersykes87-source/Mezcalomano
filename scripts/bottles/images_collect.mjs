// Bottles per agave, images step 2: one saved picture per bottle (8 Dec 2026).
// Candidates per bottle, best source first:
//   producer     the producer's own pages (shop feeds of producer sites, plus images_producers.mjs pages)
//   mezcalistas  images on the brand's Mezcalistas page (brand supplied, hosted by Mezcalistas)
//   retailer     the photo a shop uses for the very listing of this bottle
// Each candidate is downloaded, checked (size, shape, not a placeholder used by many bottles) and the first good one
// is saved as a 640 x 800 webp. Everything is collected; data/bottles/images.json decides which tier the site SHOWS.
// Output: .bot/bottles/images/<bottle id>.webp and manifest.json.
//
//   node scripts/bottles/images_collect.mjs --raw path/raw.json [--only producer-name] [--limit 200]

import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import sharp from "sharp";
import { politeGet } from "../venues/lib/http.mjs";
import { buildAliasTable } from "../venues/lib/aliases.mjs";
import { agavesIn, fold } from "./build.mjs";
import { pageInfo } from "./lib/sitemap.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const RAW = opt("--raw", path.join(ROOT, ".bot", "bottles", "raw.json"));
const ONLY = opt("--only", "");
const LIMIT = Number(opt("--limit", 0));
// --retry: keep the pictures already in .bot/bottles/images, and for bottles without one also read each listing's own
// page (some shops give no image in their feed) and accept wider shapes.
const RETRY = args.includes("--retry");
const OUT = path.join(ROOT, ".bot", "bottles", "images");
const UA = "Mozilla/5.0 (compatible; MezcalomanoBottleBot/1.0; +https://mezcalomano.com)";
const MAX_TRIES = 6;

const bottles = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "bottles.json"), "utf8")).bottles;
const raw = JSON.parse(fs.readFileSync(RAW, "utf8"));
const readJson = (p, d) => (fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, "utf8")) : d);
const MZ = readJson(path.join(ROOT, ".bot", "bottles", "mezcalistas.json"), { brands: {} }).brands;
const PAGES = readJson(path.join(ROOT, ".bot", "bottles", "producer-pages.json"), {});
const PRODUCERS = readJson(path.join(ROOT, "data", "bottles", "producers.json"), { producers: [] }).producers;
const table = buildAliasTable(fs.readFileSync(path.join(ROOT, "data", "Species_Final - Website.csv"), "utf8"));

const rowByUrl = new Map(raw.map((r) => [r.url, r]));
const mzSlugOf = new Map(PRODUCERS.map((p) => [p.name, p.mezcalistas?.match(/brand\/([^/]+)/)?.[1] ?? null]));
const STOP = new Set(("mezcal mescal de del la el los las y joven blanco anejo reposado artesanal ancestral destilado agave spirit spirits 750ml 700ml 375ml ml l oaxaca mexico edition limited batch").split(" "));
const strongTokens = (name, producer) => {
  const p = new Set(fold(producer).split(" "));
  return [...new Set(fold(name).split(" ").filter((w) => w.length > 2 && !STOP.has(w) && !p.has(w) && !/^\d+$/.test(w)))];
};
const slugText = (u) => { try { return fold(decodeURIComponent(new URL(u).pathname)); } catch { return ""; } };

/** How well a page or image describes this bottle: 0 to 1, needs the agave to agree when we know it. */
function match(b, text) {
  const strong = strongTokens(b.name, b.producer);
  const t = ` ${fold(text)} `;
  const hit = strong.filter((w) => t.includes(` ${w} `) || t.includes(w)).length;
  const ag = b.agaves.length ? agavesIn(text, table) : [];
  const agreeAgave = !b.agaves.length || (ag.length && b.agaves.every((a) => ag.includes(a)) );
  if (b.agaves.length && !agreeAgave) return 0;
  if (!strong.length) return b.agaves.length ? 0.6 : 0;
  return hit / strong.length;
}

function candidates(b) {
  const c = [];
  const add = (tier, url, page, why) => { if (url && /^https?:/.test(url)) c.push({ tier, url, page, why }); };
  if (b.image) add("producer", b.image, b.imageSource, "producer shop feed");
  for (const l of b.listings) {
    const r = rowByUrl.get(l.url);
    if (r?.image) add(r.kind === "producer" ? "producer" : "retailer", r.image, l.url, `listing at ${l.host}`);
  }
  const pp = PAGES[b.producer];
  if (pp) for (const p of pp.pages) { const m = match(b, `${p.title} ${slugText(p.url)}`); if (m >= 0.6) add("producer", p.image, p.url, `producer site page (${m.toFixed(2)})`); }
  const mz = MZ[mzSlugOf.get(b.producer)];
  if (mz?.images) for (const im of mz.images) { const m = match(b, `${im.alt} ${im.src.split("/").pop()}`); if (m >= 0.6) add("mezcalistas", im.src, `https://www.mezcalistas.com/brand/${mz.slug}/`, `Mezcalistas image (${m.toFixed(2)})`); }
  const rank = { producer: 0, mezcalistas: 1, retailer: 2 };
  const seen = new Set();
  return c.filter((x) => !seen.has(x.url) && seen.add(x.url)).sort((a, z) => rank[a.tier] - rank[z.tier]);
}

const hostLoad = new Map();
async function download(cand) {
  const host = new URL(cand.url).host;
  while ((hostLoad.get(host) ?? 0) >= 4) await new Promise((r) => setTimeout(r, 150));
  hostLoad.set(host, (hostLoad.get(host) ?? 0) + 1);
  try {
    if (cand.tier !== "retailer") {
      const res = await politeGet(cand.url);
      return res.ok && res.body ? res.body : null;
    }
    const res = await fetch(cand.url, { headers: { "User-Agent": UA, Accept: "image/*" }, signal: AbortSignal.timeout(20000), redirect: "follow" });
    if (!res.ok || !/^image\//.test(res.headers.get("content-type") ?? "")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.length > 6e6 ? null : buf;
  } catch { return null; } finally { hostLoad.set(host, hostLoad.get(host) - 1); }
}

const hashes = new Map(); // picture hash -> producers using it (placeholders show up under many)
async function prepare(buf, loose = false) {
  const meta = await sharp(buf).metadata();
  const w = meta.width ?? 0, h = meta.height ?? 0;
  if (loose ? Math.max(w, h) < 300 || w / h > 2 || w / h < 0.15 : Math.max(w, h) < 400 || w / h > 1.35 || w / h < 0.2) return null;
  const out = await sharp(buf).rotate().resize({ width: 640, height: 800, fit: "inside", withoutEnlargement: true }).webp({ quality: 80 }).toBuffer();
  return { out, w, h, hash: crypto.createHash("sha1").update(await sharp(out).resize(16, 16, { fit: "fill" }).grayscale().raw().toBuffer()).digest("hex").slice(0, 16) };
}

/** Retry only: the picture each listing page names (Open Graph or schema.org), best US listings first. */
async function pageCandidates(b) {
  const out = [];
  for (const l of b.listings.slice(0, 3)) {
    try {
      const res = await politeGet(l.url);
      if (!res.ok) continue;
      const info = pageInfo(res.text ?? res.body.toString("utf8"), l.url);
      if (info?.image) out.push({ tier: l.kind === "producer" ? "producer" : "retailer", url: new URL(info.image, l.url).toString(), page: l.url, why: `listing page at ${l.host}` });
    } catch { /* next listing */ }
  }
  return out;
}

async function one(b, manifest) {
  const tried = [];
  let list = candidates(b).slice(0, MAX_TRIES);
  if (RETRY) { const have = new Set(list.map((c) => c.url)); list = [...list, ...(await pageCandidates(b)).filter((c) => !have.has(c.url))]; }
  for (const cand of list) {
    const buf = await download(cand);
    if (!buf) { tried.push(`${cand.tier}: no download`); continue; }
    let p;
    try { p = await prepare(buf, RETRY); } catch { p = null; }
    if (!p) { tried.push(`${cand.tier}: unusable`); continue; }
    const users = hashes.get(p.hash) ?? new Set();
    users.add(b.producer);
    hashes.set(p.hash, users);
    if (users.size > 2) { tried.push(`${cand.tier}: same picture on many producers (placeholder)`); continue; }
    fs.writeFileSync(path.join(OUT, `${b.id}.webp`), p.out);
    manifest[b.id] = { file: `${b.id}.webp`, tier: cand.tier, src: cand.url, page: cand.page, why: cand.why, host: new URL(cand.url).host, w: p.w, h: p.h, hash: p.hash, producer: b.producer };
    return true;
  }
  if (tried.length) manifest[b.id] = { none: true, tried: tried.slice(0, 4) };
  return false;
}

async function main() {
  fs.mkdirSync(OUT, { recursive: true });
  let list = bottles.filter((b) => !ONLY || b.producer === ONLY);
  if (LIMIT) list = list.slice(0, LIMIT);
  let manifest = {};
  if (RETRY) {
    const prev = JSON.parse(fs.readFileSync(path.join(OUT, "manifest.json"), "utf8")).manifest;
    manifest = prev;
    list = list.filter((b) => !prev[b.id]?.file);
    for (const m of Object.values(prev)) if (m.hash) hashes.set(m.hash, new Set([...(hashes.get(m.hash) ?? []), m.producer]));
    console.log(`Retry: ${list.length} bottles without a picture`);
  }
  let i = 0, done = 0;
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (i < list.length) {
      const b = list[i++];
      try { await one(b, manifest); } catch (e) { manifest[b.id] = { none: true, tried: [String(e?.message ?? e).slice(0, 80)] }; }
      if (++done % 200 === 0) console.log(`${done}/${list.length} bottles, ${Object.values(manifest).filter((m) => m.file).length} pictures`);
    }
  }));
  // Placeholders that only showed up as duplicates after the first producer took them.
  const tiers = {};
  for (const m of Object.values(manifest)) if (m.file) tiers[m.tier] = (tiers[m.tier] ?? 0) + 1;
  const have = Object.values(manifest).filter((m) => m.file).length;
  const report = { builtAt: new Date().toISOString(), bottles: bottles.length, pictures: have, tiers, withoutPicture: bottles.length - have };
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify({ report, manifest }, null, 1));
  console.log(JSON.stringify(report));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
