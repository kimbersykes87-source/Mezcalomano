// Whole mezcal range of a store's online shop (7 Dec 2026). The 3 Dec import read store home pages only, so
// shops with big catalogs landed in the review queue as "one agave" (Frootbat lists 25 agaves across about
// 450 products; the import saw 1). This reads every listing page of the shop's mezcal range instead:
//   shopify, woocommerce  the public product JSON, every page (catalog.mjs, with 429 backoff)
//   lightspeed            the mezcal category (or /search/mezcal/) as ?format=json, every page
//   varietals             /varietals/<id>/mezcal?page=N (frootbat.com), product data embedded in the page
//   bigcommerce           /search.php?search_query=mezcal, unless robots.txt disallows it or the search is
//                         client rendered (Klevu at hitimewine.net): then noted and read like a generic shop
//   wix, generic          /search?q=mezcal, /search/mezcal/ and same-site links that mention mezcal
// Titles go through the shared matcher (analyzeCatalog, findMatches) and karwinskiiForms. A group such as
// cuishe_group is never an agave. One evidence line per agave quotes the product title, preferring a product
// the shop marks as available. Site wording stays "Listed on their website on [date]", never "in stock".
// Robots.txt, noindex and bot checks (Cloudflare) are obeyed: the site is skipped, never worked around.

import { analyzeCatalog, fetchCatalog, getWithBackoff, normalizeProducts } from "./catalog.mjs";
import { karwinskiiForms } from "./decide.mjs";
import { ESPADIN_SLUG } from "./aliases.mjs";
import { htmlToText, safeDecode } from "./text.mjs";

export const MAX_LISTING_PAGES = 15;
export const MAX_LISTINGS = 3;
const RANGE_WORD = /mezcal|mescal|raicilla|agave[-_ ]spirits?|destilados?[-_ ]de[-_ ]agave/i;
const NOT_A_LISTING = /\/(blogs?|news|recipes?|cocktails?|events?|articles?|journal|stories|pages)\b|\/(products?|product-page|p)\/[^/]+$|\.html?$/i;
const PRODUCT_HREF = /\/(products?|product-page|p|item|items)\/[^/?#]+|\/[a-z0-9-]+-(mezcal|mescal|raicilla)[a-z0-9-]*\.html?$/i;
const NOT_A_TITLE = /^(add to (cart|bag)|quick (view|shop)|view( product| details)?|shop now|buy now|read more|sold out|out of stock|sale|new)$/i;

const textOf = (res) => res.text ?? res.body?.toString("utf8") ?? "";
const clean = (s) => htmlToText(String(s ?? "")).replace(/\s+/g, " ").trim();

/** Same-site listing pages whose address or link text mentions mezcal (category pages first, product pages skipped). */
export function rangeLinks(html, baseUrl, limit = MAX_LISTINGS) {
  const base = new URL(baseUrl), found = new Map();
  const re = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html)))) {
    let href;
    try { href = new URL(m[1].replace(/&amp;/g, "&"), base); } catch { continue; }
    if (href.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "") || !/^https?:$/.test(href.protocol)) continue;
    const label = clean(m[2]);
    if (!RANGE_WORD.test(safeDecode(href.pathname)) && !RANGE_WORD.test(label)) continue;
    if (NOT_A_LISTING.test(href.pathname)) continue;
    // Country copies of the same listing (/uk/..., /au/...) add nothing.
    if (/^\/[a-z]{2}\//.test(href.pathname) && !/^\/(p|c)\//.test(href.pathname)) continue;
    const last = href.pathname.split("/").filter(Boolean).pop() ?? "";
    const score = (/^(mezcal(es)?|mescal|raicilla|agave-spirits?)$/i.test(last) ? 2 : 0) + (/collections|categor|shop|varietals|liquor|spirits/i.test(href.pathname) ? 1 : 0);
    const key = `${href.origin}${href.pathname}${href.search}`;
    if (!found.has(key) || found.get(key) < score) found.set(key, score);
  }
  return [...found.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([u]) => u);
}

/** Varietal listing pages for agave spirits (frootbat.com: /varietals/9/mezcal). */
export function varietalListings(html, baseUrl) {
  const base = new URL(baseUrl), out = new Set();
  for (const m of String(html).matchAll(/href=["']((?:https?:\/\/[^"'/]+)?\/varietals\/\d+\/([a-z-]+))["'?]/gi)) {
    if (!RANGE_WORD.test(m[2])) continue;
    try { const u = new URL(m[1], base); if (u.hostname.replace(/^www\./, "") === base.hostname.replace(/^www\./, "")) out.add(`${base.origin}${u.pathname}`); } catch { /* skip */ }
  }
  return [...out];
}

/** Products embedded in a varietal listing page: each listing object carries brandProductName and canAddToCart. */
export function parseVarietalsPage(html, type = "mezcal") {
  const out = [];
  for (const part of String(html).split(/"brandProductName":/).slice(1)) {
    const m = part.match(/^"((?:[^"\\]|\\.)*)"/);
    if (!m) continue;
    let title;
    try { title = JSON.parse(`"${m[1]}"`); } catch { continue; }
    const can = part.match(/"canAddToCart":(true|false)/);
    out.push({ title, type, tags: "", vendor: "", available: can ? can[1] === "true" : null, price: "", url: "" });
  }
  return out;
}

/** BigCommerce (Stencil) search result cards. */
export function parseBigCommerceCards(html) {
  const out = [];
  for (const card of String(html).match(/<article[^>]+class=["'][^"']*\bcard\b[\s\S]*?<\/article>/gi) ?? []) {
    const t = card.match(/class=["'][^"']*card-title[^"']*["'][^>]*>\s*(?:<a[^>]*href=["']([^"']*)["'][^>]*>)?([\s\S]*?)<\/(?:a|h\d)>/i);
    if (!t) continue;
    const title = clean(t[2]);
    if (title) out.push({ title, type: "", tags: "", vendor: "", available: !/out of stock|sold out/i.test(card), price: "", url: t[1] ?? "" });
  }
  return out;
}

/** schema.org Product entries (JSON-LD), with their offer availability when given. */
export function productsFromJsonLd(html) {
  const out = [];
  const avail = (offers) => {
    const list = [].concat(offers ?? []).flatMap((o) => [].concat(o?.availability ?? o?.offers?.availability ?? []));
    if (!list.length) return null;
    return list.some((a) => /InStock|LimitedAvailability|PreOrder|OnlineOnly/i.test(String(a)));
  };
  const walk = (node) => {
    if (Array.isArray(node)) return node.forEach(walk);
    if (!node || typeof node !== "object") return;
    const t = [].concat(node["@type"] ?? []).join(" ");
    if (/\bProduct\b/.test(t) && node.name) out.push({ title: clean(node.name), type: "", tags: "", vendor: clean(node.brand?.name ?? ""), available: avail(node.offers), price: "", url: String(node.url ?? "") });
    else Object.values(node).forEach((v) => typeof v === "object" && walk(v));
  };
  for (const m of String(html).matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    try { walk(JSON.parse(m[1])); } catch { /* broken block */ }
  }
  return out;
}

/** Product links on a listing page: the link text is the product title. */
export function productsFromLinks(html, baseUrl) {
  const base = new URL(baseUrl), out = [], seen = new Set();
  for (const m of String(html).matchAll(/<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    let href;
    try { href = new URL(m[1].replace(/&amp;/g, "&"), base); } catch { continue; }
    if (href.hostname.replace(/^www\./, "") !== base.hostname.replace(/^www\./, "") || !PRODUCT_HREF.test(href.pathname)) continue;
    const title = clean(m[2]);
    if (title.length < 6 || title.length > 160 || NOT_A_TITLE.test(title) || seen.has(title)) continue;
    seen.add(title);
    out.push({ title, type: "", tags: "", vendor: "", available: null, price: "", url: href.pathname });
  }
  return out;
}

/** rel="next" pagination link, if the page has one. */
export function nextPageLink(html, baseUrl) {
  const m = String(html).match(/<(?:link|a)\s+[^>]*rel=["']next["'][^>]*href=["']([^"']+)["']|<(?:link|a)\s+[^>]*href=["']([^"']+)["'][^>]*rel=["']next["']/i);
  if (!m) return null;
  try { return new URL((m[1] ?? m[2]).replace(/&amp;/g, "&"), baseUrl).toString(); } catch { return null; }
}

/** Lightspeed eCom page N of a listing as JSON: /liquor/mezcal/ then /liquor/mezcal/page2.html. */
export function lightspeedPageUrl(listingUrl, page) {
  const u = new URL(listingUrl);
  const dir = u.pathname.replace(/page\d+\.html$/, "").replace(/\/?$/, "/");
  return `${u.origin}${dir}${page > 1 ? `page${page}.html` : ""}?format=json`;
}

const rankAvail = (a) => (a === true ? 2 : a == null ? 1 : 0);
/** Merge product lists, one per title, keeping the copy that can be bought. */
export function dedupeProducts(products) {
  const by = new Map();
  for (const p of products) {
    const k = p.title.toLowerCase().replace(/\s+/g, " ").trim();
    if (!k) continue;
    if (!by.has(k) || rankAvail(p.available) > rankAvail(by.get(k).available)) by.set(k, p);
  }
  return [...by.values()];
}

async function readListing(firstUrl, politeGet, parse, nextUrl, { sleep, maxPages = MAX_LISTING_PAGES } = {}) {
  const products = [], urls = [];
  let url = firstUrl;
  for (let page = 1; url && page <= maxPages; page++) {
    const res = await getWithBackoff(url, politeGet, sleep);
    if (!res.ok) return { products, urls, failure: res, page };
    urls.push(url);
    const body = textOf(res);
    const batch = parse(body, url);
    const before = new Set(products.map((p) => p.title));
    const fresh = batch.filter((p) => !before.has(p.title));
    products.push(...fresh);
    if (fresh.length === 0) break;
    url = nextUrl(body, url, page);
  }
  return { products, urls };
}

/**
 * Read the shop's whole mezcal range.
 * @returns {{ok:true, platform, via, products, listings:string[], notes:string[], truncated?:boolean} | {ok:false, reason, botCheck?:boolean, notes?:string[]}}
 */
export async function fetchShopRange(siteUrl, politeGet, { sleep } = {}) {
  const c = await fetchCatalog(siteUrl, politeGet, sleep ? { sleep } : {});
  if (c.ok && c.truncated && c.platform === "shopify") {
    // Past the page cap: the shop's own mezcal collections (/collections/<handle>/products.json) fill the gap.
    // Their products keep their own type (a tequila-mezcal collection also holds tequila).
    const extra = [], listings = [];
    for (const l of rangeLinks(textOf(c.home ?? {}), c.origin).filter((u) => /\/collections\/[^/]+$/.test(new URL(u).pathname))) {
      const page = (n) => `${new URL(l).origin}${new URL(l).pathname}/products.json?limit=250&page=${n}`;
      const r = await readListing(page(1), politeGet, (b) => { try { return normalizeProducts(JSON.parse(b), "shopify"); } catch { return []; } }, (_b, _u, n) => page(n + 1), { sleep });
      extra.push(...r.products);
      listings.push(...r.urls);
    }
    return { ok: true, platform: c.platform, via: "shopify_catalog", products: dedupeProducts([...c.products, ...extra]), listings, notes: ["catalog_page_cap", ...(listings.length ? ["mezcal_collections_read"] : [])], truncated: true };
  }
  if (c.ok) return { ok: true, platform: c.platform, via: `${c.platform}_catalog`, products: c.products, listings: [], notes: [], truncated: false };
  if (c.botCheck) return { ok: false, reason: "bot_check", botCheck: true };
  if (!c.home?.ok) return { ok: false, reason: c.reason };
  const origin = c.origin, home = textOf(c.home), platform = c.platform ?? "generic", notes = [];
  if (c.platform === "shopify" || c.platform === "woocommerce") notes.push(`${c.platform}_catalog_${c.reason}`);
  const products = [], listings = [];
  const take = (r) => { products.push(...r.products); listings.push(...r.urls); if (r.failure?.botCheck) notes.push("bot_check"); if (r.failure?.reason === "robots") notes.push("listing_disallowed_by_robots"); };
  const opts = { sleep };

  if (platform === "varietals") {
    for (const l of varietalListings(home, origin).slice(0, MAX_LISTINGS)) {
      const type = l.split("/").pop();
      take(await readListing(l, politeGet, (b) => parseVarietalsPage(b, type), (_b, _u, page) => `${l}?page=${page + 1}`, opts));
      if (notes.includes("bot_check")) break;
    }
  } else if (platform === "lightspeed") {
    const cats = rangeLinks(home, origin);
    for (const l of cats.length ? cats : [`${origin}/search/mezcal/`]) {
      let pages = 1;
      const parse = (b) => { try { const j = JSON.parse(b); pages = Number(j?.collection?.pages ?? 1); return normalizeProducts(j, "lightspeed").map((p) => ({ ...p, type: "mezcal" })); } catch { return []; } };
      take(await readListing(lightspeedPageUrl(l, 1), politeGet, parse, (_b, _u, page) => (page < pages ? lightspeedPageUrl(l, page + 1) : null), opts));
      if (notes.includes("bot_check")) break;
    }
  } else if (platform === "bigcommerce") {
    const search = (page) => `${origin}/search.php?search_query=mezcal&section=product&page=${page}`;
    const r = await readListing(search(1), politeGet, (b) => parseBigCommerceCards(b), (_b, _u, page) => search(page + 1), opts);
    take(r);
    if (r.failure?.reason === "robots" && r.urls.length === 0) notes.push("bigcommerce_search_disallowed_by_robots");
    if (!r.failure && r.products.length === 0 && /klevu/i.test(home)) notes.push("bigcommerce_search_client_rendered_klevu");
  }

  if (products.length === 0 && !notes.includes("bot_check")) {
    // Generic: search pages and same-site mezcal listings; titles from JSON-LD products and product links.
    const parse = (b, u) => [...productsFromJsonLd(b), ...productsFromLinks(b, u)].map((p) => ({ ...p, type: "mezcal" }));
    const tried = new Set();
    for (const l of [`${origin}/search?q=mezcal`, `${origin}/search/mezcal/`, ...rangeLinks(home, origin)]) {
      if (tried.has(l)) continue;
      tried.add(l);
      const r = await readListing(l, politeGet, parse, (b, u) => nextPageLink(b, u), opts);
      take(r);
      if (notes.includes("bot_check")) break;
    }
    if (/klevu|searchspring|algolia|doofinder|boost-?commerce|searchanise/i.test(home) && products.length === 0) notes.push("search_client_rendered");
  }
  if (notes.includes("bot_check") && products.length === 0) return { ok: false, reason: "bot_check", botCheck: true, notes };
  if (products.length === 0) return { ok: false, reason: "no_menu_found", platform, notes };
  return { ok: true, platform, via: `${platform}_listing`, products: dedupeProducts(products), listings, notes };
}

/** Agave slugs a counted claim stands for: its species, or the karwinskii names in the title. Never a group. */
export function claimAgaves(claim) {
  if (!claim.counts || claim.angustifolia_variant) return [];
  if (claim.species_slug) return claim.species_slug === ESPADIN_SLUG || claim.species_slug.endsWith("_group") ? [] : [claim.species_slug];
  if (claim.species_group === "cuishe_group") return karwinskiiForms(claim.product_title || claim.line_text || claim.heading);
  return [];
}

/**
 * Species summary of a product list. One evidence line per agave quoting the product title; a product the
 * shop marks as available wins over one with no flag, which wins over a sold out one. Agaves listed only
 * as sold out are recorded in sold_out_only and not counted.
 */
export function summarizeRange(products, table) {
  const r = analyzeCatalog(products, table);
  const per = new Map();
  for (const c of r.claims) {
    for (const agave of claimAgaves(c)) {
      const ev = { agave, title: c.product_title || c.line_text, available: c.product_available ?? null, url: c.product_url ?? null };
      if (!per.has(agave) || rankAvail(ev.available) > rankAvail(per.get(agave).available)) per.set(agave, ev);
    }
  }
  const evidence = [...per.values()].sort((a, b) => a.agave.localeCompare(b.agave));
  const counted = evidence.filter((e) => e.available !== false);
  return {
    status: r.status, products: products.length, mezcal_products: r.catalog?.mezcal_products ?? 0,
    agaves: counted.map((e) => e.agave),
    available_agaves: evidence.filter((e) => e.available === true).map((e) => e.agave),
    sold_out_only: evidence.filter((e) => e.available === false).map((e) => e.agave),
    evidence: counted, lines: counted.map((e) => `${e.agave}: "${e.title}"`),
  };
}

/** Species tally from any analyzeMenu result (search pages, sitemaps): karwinskii names split, groups never counted. */
export function countClaims(result) {
  const counted = result.claims.filter((c) => claimAgaves(c).length);
  const species = new Set(counted.flatMap(claimAgaves));
  const lines = new Set(counted.map((c) => c.line_text));
  return { species: [...species], products: lines.size, lines: [...lines].slice(0, 8) };
}

/** The evidence record city_stores.mjs and cc_verify.mjs keep for a store read through its shop range. */
export function rangeEvidence(range, summary) {
  return {
    via: `live_${range.via}`, species: summary.agaves, products: new Set(summary.evidence.map((e) => e.title)).size,
    lines: summary.lines, per_agave: summary.evidence, sold_out_only: summary.sold_out_only,
    mezcal_products: summary.mezcal_products, notes: range.notes,
  };
}
