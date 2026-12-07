// Store catalog reader (plan v3). Reads a shop's public product list (Shopify products.json or the
// WooCommerce store API) and runs the same deterministic species matcher used for bar menus.
// A store qualifies at 2 or more distinct non-espadín species in product titles. Wording on the site
// is "Listed on their website on [date]", never "in stock". No network in the pure functions.

import { analyzeMenu } from "./extract.mjs";
import { aliasNeedsContext } from "./aliases.mjs";
import { foldAccents } from "./text.mjs";

// Big shops list thousands of products (Leon & Son: over 2,000); 40 pages of 250 reads up to 10,000.
export const MAX_CATALOG_PAGES = 40;
// 429 backoff: wait Retry-After (or these defaults, in seconds), at most this many times per page.
export const BACKOFF_SECONDS = [5, 15, 45];
const MEZCAL_RE = /\bmezcal(es)?\b|\bmescal\b|\braicilla\b|\bagave spirit|\bdestilado de agave\b/;
const TEQUILA_ONLY_RE = /\btequila\b/;

// Brand names that contain a species word. Removed from the title before matching. Extend by editing.
export const BRAND_PHRASES = ["rayo seco", "verde momento", "coyote cielo", "el jabali", "alto mezcal brand"];
// An everyday word (verde, coyote, rayo...) only counts when the title also shows a spirit signal.
const SPIRIT_SIGNAL_RE = /mezcal|agave|maguey|ensamble|ensemble|ancestral|artesanal|destilado|\b\d{2,3}(\.\d)?\s?(pf|proof|%)|\b\d{3,4}\s?ml\b|\bliter\b/;
const stripBrands = (title) => BRAND_PHRASES.reduce((t, b) => t.replace(new RegExp(b, "ig"), " brand "), title);

/** Normalize Shopify or WooCommerce JSON into { title, type, tags, vendor, available, price }. */
export function normalizeProducts(json, platform) {
  if (platform === "shopify") {
    return (json?.products ?? []).map((p) => ({
      title: String(p.title ?? ""), type: String(p.product_type ?? ""),
      tags: Array.isArray(p.tags) ? p.tags.join(" ") : String(p.tags ?? ""),
      vendor: String(p.vendor ?? ""),
      available: (p.variants ?? []).some((v) => v.available !== false),
      url: p.handle ? `/products/${p.handle}` : "",
      price: p.variants?.[0]?.price ? `$${p.variants[0].price}` : "",
    }));
  }
  if (platform === "woocommerce") {
    return (Array.isArray(json) ? json : []).map((p) => ({
      title: String(p.name ?? ""),
      type: (p.categories ?? []).map((c) => c.name).join(" "),
      tags: (p.tags ?? []).map((t) => t.name).join(" "),
      vendor: "", available: p.is_in_stock !== false, url: String(p.permalink ?? ""),
      price: p.prices?.price ? `$${(Number(p.prices.price) / 10 ** (p.prices.currency_minor_unit ?? 2)).toFixed(2)}` : "",
    }));
  }
  if (platform === "lightspeed") {
    // Lightspeed eCom collection JSON (?format=json): collection.products is an object keyed by id.
    return Object.values(json?.collection?.products ?? {}).map((p) => ({
      title: String(p.fulltitle || p.title || ""), type: "", tags: "",
      vendor: typeof p.brand === "object" ? String(p.brand?.title ?? "") : "",
      available: p.available !== false, price: p.price?.price ? `$${p.price.price}` : "", url: String(p.url ?? ""),
    }));
  }
  return [];
}

/** True when a product looks like a mezcal bottle (not tequila, not merchandise). */
export function isMezcalProduct(p) {
  const hay = foldAccents(`${p.title} ${p.type} ${p.tags} ${p.vendor}`);
  if (MEZCAL_RE.test(hay)) return true;
  // Species or village in the title under an agave spirit type is handled by the matcher; tequila is excluded.
  return !TEQUILA_ONLY_RE.test(hay) && /\bagave\b/.test(hay);
}

/**
 * Turn mezcal products into a menu text and run the shared extractor.
 * @returns analyzeMenu result plus catalog stats; claims carry source_kind "catalog_product".
 */
export function analyzeCatalog(products, table) {
  const mezcal = products.filter(isMezcalProduct);
  const lines = ["## Mezcal", ...mezcal.map((p) => `${stripBrands(p.title).replace(/\s+/g, " ").trim()} ${p.price}`.trim())];
  const result = analyzeMenu({ text: lines.join("\n"), format: "html" }, table);
  // Same title listed twice (sizes, a sold out copy): keep the one that can be bought.
  const byTitle = new Map();
  for (const p of mezcal) {
    const k = stripBrands(p.title).replace(/\s+/g, " ").trim();
    if (!byTitle.has(k) || (!byTitle.get(k).available && p.available)) byTitle.set(k, p);
  }
  result.claims = result.claims.map((c) => {
    const product = byTitle.get(c.line_text?.replace(/\s+\$[\d.]+$/, ""));
    const weakWord = aliasNeedsContext(c.matched_alias) && !SPIRIT_SIGNAL_RE.test(foldAccents(c.line_text ?? ""));
    return {
      ...c, source_kind: "catalog_product", product_available: product?.available ?? null,
      vendor: product?.vendor || null, product_title: product?.title ?? null, product_url: product?.url || null,
      counts: c.counts && !weakWord, confidence: weakWord ? "weak" : c.confidence,
      reasons: weakWord ? [...c.reasons, "everyday_word_no_spirit_signal"] : c.reasons,
    };
  });
  result.distinctNonEspadin = [...new Set(result.claims.filter((c) => c.counts && !c.angustifolia_variant).map((c) => c.species_slug || c.species_group).filter((k) => k && !k.endsWith("_group")))];
  result.catalog = { products: products.length, mezcal_products: mezcal.length };
  if (mezcal.length === 0) return { ...result, status: "no_menu_found", failureReason: "no_menu_found" };
  return result;
}

/**
 * Auto-verified store: 2 or more distinct non-espadín species from catalog products.
 * Angustifolia variants (espadilla, castilla) are recorded but do not count, like espadín.
 */
export function storeQualifies(result) {
  return result.status === "ok" && result.distinctNonEspadin.length >= 2;
}

/** Share of counted claims that come from one vendor or one leading brand word. High share goes to the audit list. */
export function brandConcentration(result) {
  const counted = result.claims.filter((c) => c.counts && !c.angustifolia_variant);
  if (counted.length === 0) return { top: null, share: 0 };
  const tally = new Map();
  for (const c of counted) {
    const k = foldAccents(c.vendor || c.line_text.split(/\s+/)[0]).trim();
    tally.set(k, (tally.get(k) ?? 0) + 1);
  }
  const [top, n] = [...tally.entries()].sort((a, b) => b[1] - a[1])[0];
  return { top, share: n / counted.length };
}

/** A qualifying store is flagged for audit when it barely qualifies or one brand supplies most matches. */
export function needsAudit(result) {
  if (!storeQualifies(result)) return false;
  return result.distinctNonEspadin.length === 2 || brandConcentration(result).share >= 0.6;
}

/** Detect platform from the site home page HTML and headers text. */
export function detectPlatform(html) {
  const h = String(html ?? "");
  if (/cdn\.shopify\.com|Shopify\.theme|myshopify\.com/i.test(h)) return "shopify";
  if (/wp-content\/plugins\/woocommerce|woocommerce/i.test(h)) return "woocommerce";
  if (/cdn\.shoplightspeed\.com|seoshop\.net|webshopapp\.com/i.test(h)) return "lightspeed";
  if (/cdn\d*\.bigcommerce\.com|BCData|stencil-utils/i.test(h)) return "bigcommerce";
  // Varietal listings (frootbat.com): /varietals/<id>/<name> category pages with ?page=N.
  if (/href=["'][^"']*\/varietals\/\d+\/[a-z-]+["'?]/i.test(h)) return "varietals";
  if (/static\.wixstatic\.com|static\.parastorage\.com|<meta[^>]+generator[^>]+Wix\.com/i.test(h)) return "wix";
  return null;
}

export function catalogUrls(origin, platform, page = 1) {
  if (platform === "shopify") return `${origin}/products.json?limit=250&page=${page}`;
  if (platform === "woocommerce") return `${origin}/wp-json/wc/store/v1/products?per_page=100&page=${page}`;
  return null;
}

/** Fetch a store catalog politely (robots.txt, 1 request per second per host, page cap). */
export async function fetchCatalog(siteUrl, politeGet, opts = {}) {
  const u = new URL(/^https?:/.test(siteUrl) ? siteUrl : `https://${siteUrl}`);
  // Listed sites are often http or missing www; try the likely variants once before giving up.
  const variants = [...new Set([u.origin, `https://${u.host}`, `https://${u.host.replace(/^www\./, "")}`, `https://www.${u.host.replace(/^www\./, "")}`])];
  let origin = variants[0], home = null;
  for (const v of variants) {
    const h = await politeGet(v);
    if (h.ok) { origin = new URL(v).origin; home = h; break; }
    home = h;
    if (["robots", "noindex", "blocked"].includes(h.reason)) break;
  }
  if (!home.ok) return { ok: false, reason: home.reason, botCheck: home.botCheck };
  let platform = detectPlatform(home.text);
  if (!platform) {
    // Custom domains and headless themes hide the platform marker; probe the public product list directly.
    for (const guess of ["shopify", "woocommerce"]) {
      const probe = await politeGet(catalogUrls(origin, guess, 1));
      try {
        const j = probe.ok ? JSON.parse(probe.text ?? probe.body.toString("utf8")) : null;
        if (guess === "shopify" ? Array.isArray(j?.products) : Array.isArray(j) && j.length && j[0].name) { platform = guess; break; }
      } catch { /* not JSON */ }
    }
  }
  // No JSON product list: the home page and platform go back so shop_range.mjs can read listing pages instead.
  if (!platform || !catalogUrls(origin, platform, 1)) return { ok: false, reason: "no_catalog", platform, origin, home };
  const r = await readCatalogPages(origin, platform, politeGet, opts);
  return { ...r, origin, home, platform };
}

const sleepMs = (ms) => new Promise((res) => setTimeout(res, ms));

/** One page, backing off on 429 (Retry-After, else BACKOFF_SECONDS). Bot checks and other failures return at once. */
export async function getWithBackoff(url, politeGet, sleep = sleepMs) {
  let res = await politeGet(url);
  for (const wait of BACKOFF_SECONDS) {
    if (res.ok || res.status !== 429 || res.botCheck) return res;
    await sleep(1000 * Math.min(120, res.retryAfter ?? wait));
    res = await politeGet(url);
  }
  return res;
}

/** Every page of a Shopify or WooCommerce product list, up to MAX_CATALOG_PAGES. */
export async function readCatalogPages(origin, platform, politeGet, { sleep = sleepMs, maxPages = MAX_CATALOG_PAGES } = {}) {
  const products = [];
  let truncated = false;
  for (let page = 1; page <= maxPages; page++) {
    const res = await getWithBackoff(catalogUrls(origin, platform, page), politeGet, sleep);
    if (!res.ok) { if (page === 1) return { ok: false, reason: res.reason, botCheck: res.botCheck }; truncated = true; break; }
    let json;
    try { json = JSON.parse(res.text ?? res.body.toString("utf8")); } catch { if (page === 1) return { ok: false, reason: "parse_error" }; break; }
    const batch = normalizeProducts(json, platform);
    products.push(...batch);
    if (batch.length < (platform === "shopify" ? 250 : 100)) break;
    if (page === maxPages) truncated = true;
  }
  return { ok: true, platform, products, truncated };
}
