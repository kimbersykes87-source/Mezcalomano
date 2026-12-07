import test from "node:test";
import assert from "node:assert/strict";
import { table } from "./helpers.mjs";
import { detectPlatform, getWithBackoff, normalizeProducts, readCatalogPages } from "../lib/catalog.mjs";
import { BOT_CHECK_PAGE, isBotCheck, retryAfterSeconds } from "../lib/http.mjs";
import {
  claimAgaves, countClaims, dedupeProducts, fetchShopRange, lightspeedPageUrl, nextPageLink, parseBigCommerceCards,
  parseVarietalsPage, productsFromJsonLd, productsFromLinks, rangeLinks, summarizeRange, varietalListings,
} from "../lib/shop_range.mjs";
import { analyzeMenu } from "../lib/extract.mjs";

// Synthetic pages only (public repository: no saved store data).
const fakeGet = (pages, log = []) => async (u) => { log.push(u); return pages[u] ?? { ok: false, reason: "parse_error", status: 404 }; };
const json = (o) => ({ ok: true, body: Buffer.from(JSON.stringify(o)), contentType: "application/json" });
const html = (t) => ({ ok: true, text: t, contentType: "text/html" });
const noSleep = async () => {};
const product = (title, available = true, extra = {}) => ({ title, type: "mezcal", tags: "", vendor: "", available, price: "", url: "", ...extra });

test("platform detection covers the shop platforms the range reader knows", () => {
  assert.equal(detectPlatform('<link href="https://cdn.shoplightspeed.com/assets/gui.css">'), "lightspeed");
  assert.equal(detectPlatform('<script src="https://cdn11.bigcommerce.com/s-abc/stencil/x.js">'), "bigcommerce");
  assert.equal(detectPlatform('<a href="/varietals/9/mezcal">Mezcal</a>'), "varietals");
  assert.equal(detectPlatform('<img src="https://static.wixstatic.com/media/a.jpg">'), "wix");
  assert.equal(detectPlatform('<script src="https://cdn.shopify.com/a.js">'), "shopify");
});

test("karwinskii names count one by one and a group never counts", () => {
  assert.deepEqual(claimAgaves({ counts: true, species_slug: null, species_group: "cuishe_group", product_title: "Mezcal Madrecuishe Tobasiche" }), ["madrecuixe", "tobaziche"]);
  assert.deepEqual(claimAgaves({ counts: true, species_slug: null, species_group: "cuishe_group", line_text: "Mezcal Karwinskii 750ml" }), []);
  assert.deepEqual(claimAgaves({ counts: true, species_slug: null, species_group: "americana_group", line_text: "Mezcal Americana" }), []);
  assert.deepEqual(claimAgaves({ counts: true, species_slug: "espadin" }), []);
  assert.deepEqual(claimAgaves({ counts: false, species_slug: "tobala" }), []);
  const r = countClaims(analyzeMenu({ text: "## Mezcal\nMezcal Karwinskii Joven $60\nMezcal Tobalá Joven $80", format: "html" }, table));
  assert.equal(r.species.some((s) => s.endsWith("_group")), false);
  assert.ok(r.species.includes("tobala"));
});

test("summary keeps one evidence line per agave, quoting the product title, preferring an available product", () => {
  const s = summarizeRange([
    product("Brand A Tobalá Mezcal Joven", false),
    product("Brand B Tobalá Mezcal Joven", true),
    product("Brand C Tepextate Mezcal", false),
    product("Brand D Espadín Mezcal", true),
    product("Brand E Arroqueño Mezcal", null),
  ], table);
  assert.deepEqual(s.agaves, ["arroqueno", "tobala"]);
  assert.deepEqual(s.available_agaves, ["tobala"]);
  assert.deepEqual(s.sold_out_only, ["tepextate"]);
  assert.equal(s.evidence.find((e) => e.agave === "tobala").title, "Brand B Tobalá Mezcal Joven");
  assert.equal(s.lines.length, s.agaves.length);
  assert.ok(s.lines.every((l) => !/in stock/i.test(l)));
});

test("raicilla titles are read as agave spirits", () => {
  const s = summarizeRange([{ ...product("La Venenosa Raicilla Maximiliana 750ml"), type: "" }], table);
  assert.equal(s.mezcal_products, 1);
});

test("varietal listing pages: listing links and embedded products", () => {
  const home = '<a href="/varietals/9/mezcal">Mezcal</a><a href="https://www.froot.test/varietals/9/mezcal">x</a><a href="/varietals/10/tequila">Tequila</a>';
  assert.deepEqual(varietalListings(home, "https://www.froot.test"), ["https://www.froot.test/varietals/9/mezcal"]);
  const page = '{"id":1,"brandName":"Yuu Baal","brandProductName":"Yuu Baal Espadin Madrecuishe Tobala Mezcal Joven","canAddToCart":true},{"brandProductName":"Bozal \\"Reserva\\" Tobasiche Mezcal","canAddToCart":false}';
  const p = parseVarietalsPage(page);
  assert.equal(p.length, 2);
  assert.equal(p[1].title, 'Bozal "Reserva" Tobasiche Mezcal');
  assert.deepEqual(p.map((x) => x.available), [true, false]);
});

test("varietals shop: every page is read until a page adds nothing", async () => {
  const o = "https://www.froot.test";
  const item = (t) => `{"brandProductName":"${t}","canAddToCart":true}`;
  const pages = {
    [o]: html('<a href="/varietals/9/mezcal">Mezcal</a>'),
    [`${o}/varietals/9/mezcal`]: html(item("Banhez Cuishe Mezcal Joven") + item("Rey Campero Jabali Mezcal Joven")),
    [`${o}/varietals/9/mezcal?page=2`]: html(item("Tosba Warash Mezcal")),
    [`${o}/varietals/9/mezcal?page=3`]: html(item("Tosba Warash Mezcal")),
  };
  const r = await fetchShopRange(o, fakeGet(pages), { sleep: noSleep });
  assert.equal(r.ok, true);
  assert.equal(r.platform, "varietals");
  assert.equal(r.products.length, 3);
  assert.deepEqual(summarizeRange(r.products, table).agaves, ["cuishe", "jabali", "warash"]);
});

test("lightspeed shop: the mezcal category as JSON, every page, titles without the word mezcal still count", async () => {
  const o = "https://wood.test";
  assert.equal(lightspeedPageUrl(`${o}/liquor/mezcal/`, 1), `${o}/liquor/mezcal/?format=json`);
  assert.equal(lightspeedPageUrl(`${o}/liquor/mezcal`, 2), `${o}/liquor/mezcal/page2.html?format=json`);
  const ls = (items, pages) => json({ collection: { pages, products: Object.fromEntries(items.map((t, i) => [i, { title: t, fulltitle: t, available: true, url: `${i}.html` }])) } });
  const pages = {
    [o]: html('<link href="https://cdn.shoplightspeed.com/a.css"><a href="/liquor/mezcal/">Mezcal</a><a href="/bozal-cuishe-mezcal.html">Bozal Cuishe Mezcal</a>'),
    [`${o}/liquor/mezcal/?format=json`]: ls(["5 Sentidos Arroqueno", "Bozal Cuishe Mezcal"], 2),
    [`${o}/liquor/mezcal/page2.html?format=json`]: ls(["Rey Campero Mezcal Tepeztate"], 2),
  };
  const r = await fetchShopRange(o, fakeGet(pages), { sleep: noSleep });
  assert.equal(r.platform, "lightspeed");
  assert.deepEqual(summarizeRange(r.products, table).agaves, ["arroqueno", "cuishe", "tepextate"]);
});

test("shopify: reads past the old 8 page cap and backs off on 429", async () => {
  const o = "https://big.test";
  const filler = (n) => Array.from({ length: 250 }, (_, i) => ({ title: `Wine ${n}-${i}`, product_type: "Wine", variants: [{ available: true }] }));
  const pages = { [o]: html('<script src="https://cdn.shopify.com/a.js"></script>') };
  for (let p = 1; p <= 9; p++) pages[`${o}/products.json?limit=250&page=${p}`] = json({ products: filler(p) });
  pages[`${o}/products.json?limit=250&page=10`] = json({ products: [
    { title: "5 Sentidos Sierra Negra Agave Spirit", product_type: "Spirits", variants: [{ available: true }] },
    { title: "Del Maguey Tobala Mezcal", product_type: "Mezcal", variants: [{ available: false }] },
  ] });
  let throttled = 2;
  const base = fakeGet(pages);
  const get = async (u) => (u.endsWith("page=4") && throttled-- > 0 ? { ok: false, reason: "blocked", status: 429, retryAfter: 1 } : base(u));
  const waits = [];
  const r = await fetchShopRange(o, get, { sleep: async (ms) => waits.push(ms) });
  assert.equal(r.ok, true);
  assert.equal(r.products.length, 2252);
  assert.deepEqual(waits, [1000, 1000]);
  const s = summarizeRange(r.products, table);
  assert.deepEqual(s.agaves, ["sierra_negra"]);
  assert.deepEqual(s.sold_out_only, ["tobala"]);
});

test("backoff gives up after the set number of tries and never retries a bot check", async () => {
  let n = 0;
  const r = await getWithBackoff("https://x.test/a", async () => { n++; return { ok: false, status: 429, reason: "blocked" }; }, noSleep);
  assert.equal(r.ok, false);
  assert.equal(n, 4);
  n = 0;
  await getWithBackoff("https://x.test/a", async () => { n++; return { ok: false, status: 429, reason: "blocked", botCheck: true }; }, noSleep);
  assert.equal(n, 1);
  const c = await readCatalogPages("https://x.test", "shopify", async () => ({ ok: false, reason: "robots" }), { sleep: noSleep });
  assert.deepEqual([c.ok, c.reason], [false, "robots"]);
});

test("a Cloudflare bot check skips the site", async () => {
  assert.ok(BOT_CHECK_PAGE.test("<html><head><title>Just a moment...</title>"));
  assert.ok(!BOT_CHECK_PAGE.test('<html><head><title>Wine Shop</title><script src="/cdn-cgi/challenge-platform/scripts/jsd/main.js"></script>'));
  assert.ok(isBotCheck(403, { "cf-mitigated": "challenge" }));
  assert.ok(!isBotCheck(403, {}));
  assert.equal(retryAfterSeconds("30"), 30);
  assert.equal(retryAfterSeconds(new Date(Date.now() + 60000).toUTCString()) >= 58, true);
  const log = [];
  const r = await fetchShopRange("https://cf.test", fakeGet({ "https://cf.test": { ok: false, reason: "blocked", botCheck: true, status: 403 } }, log), { sleep: noSleep });
  assert.deepEqual([r.ok, r.reason], [false, "bot_check"]);
  assert.equal(log.length, 1, "nothing else is tried once the site shows a bot check");
});

test("bigcommerce: search cards, or a note when robots.txt disallows the search", async () => {
  const cards = '<article class="card"><h4 class="card-title"><a href="/del-maguey-tobala/">Del Maguey Tobala Mezcal</a></h4></article>'
    + '<article class="card"><h4 class="card-title"><a href="/x/">Vago Elote Mezcal</a></h4><span>Out of stock</span></article>';
  assert.deepEqual(parseBigCommerceCards(cards).map((p) => [p.title, p.available]), [["Del Maguey Tobala Mezcal", true], ["Vago Elote Mezcal", false]]);
  const o = "https://bc.test";
  const home = html('<script src="https://cdn11.bigcommerce.com/s-1/x.js"></script><script src="https://js.klevu.com/core.js"></script>');
  const blocked = await fetchShopRange(o, async (u) => (u === o ? home : { ok: false, reason: "robots" }), { sleep: noSleep });
  assert.equal(blocked.ok, false);
  assert.ok(blocked.notes.includes("bigcommerce_search_disallowed_by_robots"));
  assert.ok(blocked.notes.includes("search_client_rendered"));
});

test("generic shop: search page products from JSON-LD and product links", async () => {
  const ld = '<script type="application/ld+json">{"@type":"ItemList","itemListElement":[{"@type":"ListItem","item":{"@type":"Product","name":"Mezcal Vago Tobalá","offers":{"availability":"https://schema.org/InStock"}}},{"@type":"ListItem","item":{"@type":"Product","name":"Mezcal Tepeztate","offers":{"availability":"https://schema.org/OutOfStock"}}}]}</script>';
  assert.deepEqual(productsFromJsonLd(ld).map((p) => [p.title, p.available]), [["Mezcal Vago Tobalá", true], ["Mezcal Tepeztate", false]]);
  const links = '<a href="/product-page/rey-campero-jabali">Rey Campero Jabalí Mezcal Joven</a><a href="/product-page/x">Add to cart</a><a href="/about">About us here</a>';
  assert.deepEqual(productsFromLinks(links, "https://g.test").map((p) => p.title), ["Rey Campero Jabalí Mezcal Joven"]);
  assert.equal(nextPageLink('<link rel="next" href="/search?q=mezcal&amp;page=2">', "https://g.test/search?q=mezcal"), "https://g.test/search?q=mezcal&page=2");
  const o = "https://g.test";
  const pages = {
    [o]: html("<html>a shop</html>"),
    [`${o}/search?q=mezcal`]: html(`${ld}<a rel="next" href="/search?q=mezcal&page=2">next</a>`),
    [`${o}/search?q=mezcal&page=2`]: html(links),
  };
  const r = await fetchShopRange(o, fakeGet(pages), { sleep: noSleep });
  assert.equal(r.platform, "generic");
  const s = summarizeRange(r.products, table);
  assert.deepEqual(s.agaves, ["jabali", "tobala"]);
  assert.deepEqual(s.sold_out_only, ["tepextate"]);
});

test("range links: category pages first, product pages, blogs and country copies skipped", () => {
  const h = '<a href="/blogs/news/mezcal-guide">Mezcal guide</a><a href="/products/bozal-mezcal">Bozal Mezcal</a>'
    + '<a href="/uk/liquor/mezcal/">UK</a><a href="/shop?cat=1">Mezcal &amp; Raicilla</a><a href="/liquor/mezcal/">Mezcal</a><a href="https://other.test/mezcal">x</a>';
  assert.deepEqual(rangeLinks(h, "https://s.test"), ["https://s.test/liquor/mezcal/", "https://s.test/shop?cat=1"]);
});

test("duplicate titles keep the available copy", () => {
  const d = dedupeProducts([product("Tobala Mezcal", false), product("tobala  mezcal", true), product("Other", null)]);
  assert.equal(d.length, 2);
  assert.equal(d[0].available, true);
});

test("lightspeed JSON normalizes", () => {
  const p = normalizeProducts({ collection: { products: { 7: { fulltitle: "5 Sentidos Arroqueno", available: false, url: "a.html", brand: { title: "5 Sentidos" } } } } }, "lightspeed");
  assert.deepEqual([p[0].title, p[0].available, p[0].vendor], ["5 Sentidos Arroqueno", false, "5 Sentidos"]);
});
