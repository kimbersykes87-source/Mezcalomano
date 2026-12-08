// Bottles per agave, step 1: read every mezcal product we can see (8 Dec 2026).
// Sources are in data/bottles/sources.json:
//   shops       our curated US shops and producer sites, read through their public product JSON
//               (Shopify /products.json or a collection feed, WooCommerce store API) with image and description
//   venueShops  US stores on the venue map, read with the venue crawler's range reader (titles, prices, stock)
// Shops with neither fall back to their sitemap and the schema.org Product data on each mezcal product page.
// Same manners as the venue crawler: robots.txt obeyed, one request a second per host, bot checks skipped,
// never worked around. Writes .bot/bottles/raw.json (one row per product) and .bot/bottles/harvest-log.json.
//
//   node scripts/bottles/harvest.mjs [--only host1,host2] [--no-venues] [--concurrency 8]

import fs from "node:fs";
import path from "node:path";
import { politeGet } from "../venues/lib/http.mjs";
import { getWithBackoff } from "../venues/lib/catalog.mjs";
import { fetchShopRange } from "../venues/lib/shop_range.mjs";
import { foldAccents } from "../venues/lib/text.mjs";
import { readSitemapShop } from "./lib/sitemap.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const OUT = path.join(ROOT, ".bot", "bottles");
const args = process.argv.slice(2);
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : dflt; };
const ONLY = opt("--only", "") ? new Set(opt("--only").split(",")) : null;
const NO_VENUES = args.includes("--no-venues");
const CONCURRENCY = Number(opt("--concurrency", 8));
const MAX_PAGES = 40;

// Agave spirit words and the agave names we look for; tequila on its own is not a mezcal.
export const KEEP_RE = /mezcal|mescal|raicilla|bacanora|agave|maguey|destilado|pechuga|ensamble|ancestral|artesanal|karwinskii|arroqueno|bicuixe|bicuishe|cuishe|cuixe|espadilla|espadin|jabali|madrecuixe|madrecuishe|masparillo|papalote|salmiana|tepextate|tepeztate|tobala|tobaziche|tobasiche|tepemete|cincoanero|chahuiqui|lamparillo|wocomahi|warash|churique|sierra negra|lyobaa|henequen|largo|sierrudo|tripon/;
export function looksLikeMezcal(p) {
  const hay = foldAccents(`${p.title} ${p.type ?? ""} ${p.tags ?? ""} ${p.vendor ?? ""}`);
  if (!KEEP_RE.test(hay)) return false;
  if (/\btequila\b/.test(hay) && !/mezcal|mescal|raicilla|bacanora/.test(hay)) return false;
  if (/\b(t-?shirt|hoodie|hat|cap|tote|glass(es)?|copita|candle|gift card|sticker|book|poster|apron|socks|salt|sal de|chapulines|bitters|syrup|sauce)\b/.test(foldAccents(p.title))) return false;
  return true;
}

const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;|&#\d+;/g, " ").replace(/\s+/g, " ").trim();

export function shopifyRow(host, p) {
  const v = p.variants ?? [];
  const body = strip(p.body_html);
  return {
    title: String(p.title ?? ""), vendor: String(p.vendor ?? ""), type: String(p.product_type ?? ""),
    tags: Array.isArray(p.tags) ? p.tags.join("|") : String(p.tags ?? ""),
    url: `https://${host}/products/${p.handle}`,
    available: v.some((x) => x.available !== false),
    price: v[0]?.price ? Number(v[0].price) : null,
    sizes: v.map((x) => x.title).filter((t) => t && t !== "Default Title").slice(0, 4),
    image: p.images?.[0]?.src?.split("?")[0] ?? null,
    body: body.slice(0, 1500),
    updated: p.updated_at ?? null,
  };
}

export function wooRow(p) {
  return {
    title: strip(p.name), vendor: "", type: (p.categories ?? []).map((c) => c.name).join(" "),
    tags: (p.tags ?? []).map((t) => t.name).join("|"), url: String(p.permalink ?? ""),
    available: p.is_in_stock !== false,
    price: p.prices?.price ? Number(p.prices.price) / 10 ** (p.prices.currency_minor_unit ?? 2) : null,
    sizes: [], image: p.images?.[0]?.src ?? null, body: strip(p.description || p.short_description).slice(0, 1500), updated: null,
  };
}

async function readJsonPages(urlFor, perPage, toRows) {
  const rows = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const res = await getWithBackoff(urlFor(page), politeGet);
    if (!res.ok) return { rows, failure: page === 1 ? { ...res, url: urlFor(page) } : null };
    let j;
    try { j = JSON.parse(res.text ?? res.body.toString("utf8")); } catch { return { rows, failure: page === 1 ? { reason: "parse_error", status: res.status, error: `not JSON (${res.contentType})`, url: urlFor(page) } : null }; }
    const batch = toRows(j);
    if (!batch) return { rows, failure: page === 1 ? { reason: "parse_error" } : null };
    rows.push(...batch);
    if (batch.length < perPage) break;
  }
  return { rows };
}

async function readShop(shop) {
  const origin = `https://${shop.host}`;
  const feeds = shop.collections?.length ? shop.collections.map((c) => `${origin}/collections/${c}/products.json`) : [`${origin}/products.json`];
  let rows = [], failure = null, platform = "shopify";
  for (const f of feeds) {
    const r = await readJsonPages((n) => `${f}?limit=250&page=${n}`, 250, (j) => (Array.isArray(j?.products) ? j.products.map((p) => shopifyRow(shop.host, p)) : null));
    rows.push(...r.rows);
    failure = failure ?? r.failure;
  }
  if (!rows.length) {
    const w = await readJsonPages((n) => `${origin}/wp-json/wc/store/v1/products?per_page=100&page=${n}`, 100, (j) => (Array.isArray(j) ? j.map(wooRow) : null));
    if (w.rows.length) { rows = w.rows; failure = null; platform = "woocommerce"; }
  }
  if (!rows.length) {
    // No product JSON: the range reader finds the mezcal listing pages (titles, prices) on other platforms.
    const r = await fetchShopRange(origin, politeGet);
    if (r.ok) {
      platform = r.platform;
      rows = r.products.map((p) => ({ title: p.title, vendor: p.vendor ?? "", type: p.type ?? "", tags: p.tags ?? "", url: p.url?.startsWith("http") ? p.url : p.url ? `${origin}${p.url}` : origin, available: p.available !== false, price: p.price ? Number(String(p.price).replace(/[^\d.]/g, "")) || null : null, sizes: [], image: null, body: "", updated: null }));
      failure = null;
    } else failure = failure ?? r;
  }
  if (!rows.length) {
    // Still nothing: the sitemap and each product page's schema.org data (what search engines read).
    const sm = await readSitemapShop(origin, politeGet, { producerSite: shop.kind === "producer" });
    if (sm.rows?.length) { rows = sm.rows; platform = "sitemap"; failure = null; } else failure = { ...failure, sitemap: `${sm.reason}: ${sm.error ?? ""}` };
  }
  const kept = rows.filter(looksLikeMezcal);
  return { kept, read: rows.length, platform, failure };
}

async function pool(items, n, fn) {
  const out = [];
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const k = i++; out[k] = await fn(items[k]); } }));
  return out;
}

async function main() {
  const src = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "sources.json"), "utf8"));
  const usHosts = new Set(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "us-shops.json"), "utf8")).hosts.map((h) => h.replace(/^www\./, "")));
  let list = [
    ...src.shops,
    ...(NO_VENUES ? [] : src.venueShops.map((host) => ({ host, kind: "retailer", us: true, venue: true }))),
  ];
  if (ONLY) list = list.filter((s) => ONLY.has(s.host));
  fs.mkdirSync(OUT, { recursive: true });
  const seenAt = new Date().toISOString();
  const log = {};
  const all = [];
  await pool(list, CONCURRENCY, async (shop) => {
    const t0 = Date.now();
    let r;
    try { r = await readShop(shop); } catch (e) { r = { kept: [], read: 0, failure: { reason: String(e?.message ?? e).slice(0, 80) } }; }
    log[shop.host] = { kind: shop.kind, platform: r.platform ?? null, read: r.read, kept: r.kept.length, failure: r.failure ? (r.failure.reason ?? "failed") : null,
      ...(r.failure ? { status: r.failure.status ?? null, error: r.failure.error ?? null, url: r.failure.url ?? null, sitemap: r.failure.sitemap ?? null } : {}), seconds: Math.round((Date.now() - t0) / 1000) };
    for (const row of r.kept) all.push({ host: shop.host, kind: shop.kind, us: shop.us ?? usHosts.has(shop.host), venue: !!shop.venue, seenAt, ...row });
    console.log(`${shop.host}: ${r.read} read, ${r.kept.length} mezcal${r.failure ? ` (${r.failure.reason ?? "failed"})` : ""}`);
  });
  fs.writeFileSync(path.join(OUT, "raw.json"), JSON.stringify(all));
  fs.writeFileSync(path.join(OUT, "harvest-log.json"), JSON.stringify(log, null, 1));
  console.log(`Total ${all.length} mezcal products from ${Object.values(log).filter((l) => l.kept).length} of ${list.length} shops.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
