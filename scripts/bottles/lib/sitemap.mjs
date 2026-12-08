// Last resort reader for shops with no product JSON (BigCommerce, Squarespace, headless Shopify, custom sites).
// Reads the shop's sitemap, keeps product URLs whose slug names mezcal or an agave, and reads the schema.org
// Product data each page publishes for search engines (name, brand, price, stock, image, description).
// Same manners as everything else: politeGet obeys robots.txt and throttles per host. (8 Dec 2026)

import { foldAccents } from "../../venues/lib/text.mjs";

const SLUG_RE = /mezcal|mescal|raicilla|bacanora|tobala|espadin|tepextate|tepeztate|cuishe|cuixe|madrecuix|madrecuish|arroquen|jabali|tobaziche|tobasiche|bicuix|bicuish|papalote|salmiana|cenizo|barril|mexicano|coyote|pechuga|ensamble|lumbre|sierra-negra|lamparillo|tepemete|masparillo|espadilla|karwinsk|maguey/;
const MAX_SITEMAPS = 12;
const MAX_PRODUCT_PAGES = 200;

const locs = (xml) => [...String(xml).matchAll(/<loc>\s*(?:<!\[CDATA\[)?([^<\]]+?)(?:\]\]>)?\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, "&").trim());
const textOf = (res) => res.text ?? res.body?.toString("utf8") ?? "";

/** Product JSON-LD objects in a page (top level, arrays and @graph). */
export function productsInPage(html) {
  const out = [];
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    let j;
    try { j = JSON.parse(m[1].trim()); } catch { continue; }
    const walk = (x) => {
      if (!x || typeof x !== "object") return;
      if (Array.isArray(x)) return x.forEach(walk);
      const t = [].concat(x["@type"] ?? []);
      if (t.includes("Product") || t.includes("ProductGroup")) out.push(x);
      if (x["@graph"]) walk(x["@graph"]);
    };
    walk(j);
  }
  return out;
}

const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;|&amp;|&#\d+;/g, " ").replace(/\s+/g, " ").trim();

export function jsonLdRow(p, url) {
  const offers = [].concat(p.offers?.offers ?? p.offers ?? [], ...(p.hasVariant ?? []).map((v) => v.offers ?? [])).filter(Boolean);
  const price = offers.map((o) => Number(o.price ?? o.lowPrice)).find((n) => Number.isFinite(n) && n > 0) ?? null;
  const brand = typeof p.brand === "string" ? p.brand : p.brand?.name ?? "";
  const image = [].concat(p.image ?? [])[0];
  return {
    title: strip(p.name), vendor: strip(brand), type: strip(p.category ?? ""), tags: "",
    url, available: offers.length ? offers.some((o) => /InStock|LimitedAvailability|PreOrder/i.test(String(o.availability ?? ""))) : true,
    price, sizes: [], image: typeof image === "string" ? image : image?.url ?? null,
    body: strip(p.description).slice(0, 1500), updated: null,
  };
}

const meta = (html, prop) => String(html).match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']*)`, "i"))?.[1] ?? null;
/** Open Graph tags when a page has no schema.org Product (only pages that say they are a product). */
export function ogRow(html, url) {
  const type = meta(html, "og:type");
  const price = meta(html, "product:price:amount") ?? meta(html, "og:price:amount");
  if (!/product/i.test(type ?? "") && !price) return null;
  const title = strip(meta(html, "og:title"));
  if (!title) return null;
  return {
    title, vendor: strip(meta(html, "product:brand") ?? ""), type: "", tags: "", url,
    available: !/out of stock|oos/i.test(meta(html, "product:availability") ?? ""), price: price ? Number(price) || null : null,
    sizes: [], image: meta(html, "og:image"), body: strip(meta(html, "og:description")).slice(0, 1500), updated: null,
  };
}

/**
 * A page on a product path with neither schema.org nor Open Graph product tags: its heading and main image.
 * Only for URLs that are plainly product pages, so blog posts and category pages stay out. A producer's own site
 * is the exception (anyPath): its page for an agave or a release is the bottle, even with nothing for sale.
 */
export function plainRow(html, url, anyPath = false) {
  if (!anyPath && !/\/(products?|producto|productos|tienda|shop|store|mezcal(es)?|expresiones|botellas?|p)\//i.test(new URL(url).pathname)) return null;
  const h1 = strip(String(html).match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? "");
  const title = h1 || strip(meta(html, "og:title") ?? "") || strip(String(html).match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "").split(/\s[|–-]\s/)[0];
  if (!title || title.length > 120) return null;
  const price = String(html).match(/["']price["']\s*:\s*["']?(\d+(?:\.\d+)?)/)?.[1];
  return {
    title, vendor: "", type: "", tags: "", url, available: !/sold out|agotado|out of stock/i.test(String(html).slice(0, 200000)),
    price: price ? Number(price) : null, sizes: [], image: meta(html, "og:image"),
    body: strip(meta(html, "og:description") ?? meta(html, "description") ?? "").slice(0, 1500), updated: null,
  };
}

/** Product rows from the sitemap, or { ok:false, reason } when there is no usable sitemap. */
export async function readSitemapShop(origin, politeGet, { producerSite = false } = {}) {
  const get = (u) => politeGet(u, { allowNoindex: /\.xml|\.php|robots\.txt/i.test(u) });
  const roots = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/xmlsitemap.php`];
  const robots = await get(`${origin}/robots.txt`);
  if (robots.ok) for (const m of textOf(robots).matchAll(/^sitemap:\s*(\S+)/gim)) roots.unshift(m[1]);
  const seen = new Set();
  const productUrls = new Set();
  const queue = [...new Set(roots)];
  let read = 0;
  while (queue.length && read < MAX_SITEMAPS) {
    const u = queue.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    const res = await get(u);
    if (!res.ok) continue;
    read++;
    const xml = textOf(res);
    const list = locs(xml);
    if (/<sitemapindex/i.test(xml)) {
      // Product sitemaps first; skip blog, page and image sitemaps.
      const kids = list.filter((x) => !/blog|post|page|image|video|categor|collection|tag|author|news/i.test(x));
      kids.sort((a, c) => /product/i.test(c) - /product/i.test(a));
      queue.unshift(...kids);
      continue;
    }
    for (const x of list) {
      const slug = foldAccents(decodeURIComponent(x.split("/").filter(Boolean).pop() ?? "").toLowerCase());
      if (SLUG_RE.test(slug) && !/tequila(?!.*mezcal)/.test(slug) && !/\b(shirt|hoodie|hat|glass|copita|candle|gift-card|sticker|book|poster|class|tasting|event|ticket|blog)\b/.test(slug)) productUrls.add(x);
    }
  }
  if (!read) return { ok: false, reason: "no_sitemap", error: `tried ${[...seen].slice(0, 4).join(" ")}` };
  const rows = [];
  const why = {};
  for (const url of [...productUrls].slice(0, MAX_PRODUCT_PAGES)) {
    const res = await get(url);
    if (!res.ok) { why[`${res.reason} ${res.status ?? ""}`.trim()] = url; if (res.botCheck) return { ok: rows.length > 0, rows, reason: "blocked" }; continue; }
    const html = textOf(res);
    const p = productsInPage(html)[0];
    const row = p?.name ? jsonLdRow(p, url) : ogRow(html, url) ?? plainRow(html, url, producerSite);
    if (row) rows.push(row); else why.no_product_data = url;
  }
  return { ok: rows.length > 0, rows, reason: rows.length ? null : "sitemap_no_products", error: `${read} sitemaps, ${productUrls.size} mezcal URLs, ${rows.length} with product data${rows.length ? "" : ` ${JSON.stringify(why)}`}` };
}

/** Every page URL a site's sitemaps list (no mezcal filter), for producer sites where any page may be a bottle. */
export async function sitemapUrls(origin, politeGet, { maxSitemaps = 8, maxUrls = 400 } = {}) {
  const get = (u) => politeGet(u, { allowNoindex: true });
  const seen = new Set();
  const queue = [`${origin}/sitemap.xml`, `${origin}/sitemap_index.xml`, `${origin}/wp-sitemap.xml`];
  const robots = await get(`${origin}/robots.txt`);
  if (robots.ok) for (const m of textOf(robots).matchAll(/^sitemap:\s*(\S+)/gim)) queue.unshift(m[1]);
  const urls = [];
  let read = 0;
  while (queue.length && read < maxSitemaps && urls.length < maxUrls) {
    const u = queue.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    const res = await get(u);
    if (!res.ok) continue;
    read++;
    const xml = textOf(res);
    const list = locs(xml);
    if (/<sitemapindex/i.test(xml)) { queue.unshift(...list.filter((x) => !/blog|post|news|image|video|author|tag|categor/i.test(x))); continue; }
    urls.push(...list);
  }
  return [...new Set(urls)].filter((u) => !/\.(jpe?g|png|webp|gif|pdf|xml)(\?|$)/i.test(u) && !/\/(blog|news|category|tag|author|cart|checkout|account|contact|privacy|terms|policies|wp-)/i.test(u));
}

/** Title, main image and price of any page: schema.org Product, else Open Graph, else the heading. */
export function pageInfo(html, url) {
  const p = productsInPage(html)[0];
  if (p?.name) { const r = jsonLdRow(p, url); return { title: r.title, image: r.image, price: r.price }; }
  const og = ogRow(html, url) ?? plainRow(html, url, true);
  if (og) return { title: og.title, image: og.image, price: og.price };
  const title = strip(meta(html, "og:title") ?? "");
  const image = meta(html, "og:image");
  return title && image ? { title, image, price: null } : null;
}
