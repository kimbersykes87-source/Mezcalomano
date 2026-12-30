import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildAliasTable } from "../lib/aliases.mjs";
import { checkSite, embeddedMenuText, linkScore, openSite, scoredLinks } from "../lib/site_check.mjs";
import { hasNoindex, isAllowed, parseRobots } from "../lib/robots.mjs";
import { analyzeMenu } from "../lib/extract.mjs";
import { menuLinks } from "../lib/menu_reader.mjs";
import { throttle } from "../lib/http.mjs";
import { leadSubmission, worthRecheck } from "../google_leads.mjs";

const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const site = (pages) => { const asked = []; return { asked, get: async (u) => { asked.push(u); const p = pages[u]; return p === undefined ? { ok: false, reason: "parse_error", status: 404 } : typeof p === "string" ? { ok: true, status: 200, url: u, contentType: "text/html", text: p } : p; } }; };
const LIST = "<h2>Mezcal</h2><p>Banhez Mezcal Tepeztate 25</p><p>Banhez Mezcal Tobala 25</p><p>Bozal Mezcal Cenizo 14</p>";
const FILLER = `<p>${"Chicken tacos with rice and beans. ".repeat(20)}</p>`;

test("Batch: a store lead whose list sits two clicks away under a name with no menu word", async () => {
  const s = site({
    "https://b.com/": '<a href="https://www.b.com/about">About</a><a href="https://www.b.com/menu">Menu</a><a href="https://www.b.com/gallery">Gallery</a>',
    "https://www.b.com/menu": `${FILLER}<a href="/poison">Poison</a>`,
    "https://www.b.com/poison": LIST,
  });
  const r = await checkSite("https://b.com/", "store", table, { get: s.get });
  assert.equal(r.qualifies, true);
  assert.deepEqual(r.species.sort(), ["cenizo", "tepextate", "tobala"]);
  assert.equal(r.menuUrl, "https://www.b.com/poison");
  assert.ok(r.lines.some((l) => /Tobala/.test(l)));
});

test("the spirits page is read before the food menus that come first on the page", async () => {
  const food = Object.fromEntries(Array.from({ length: 15 }, (_, i) => [`https://v.com/menu-${i}`, FILLER]));
  const s = site({ "https://v.com/": `${Object.keys(food).map((u) => `<a href="${u}">Lunch menu</a>`).join("")}<a href="/list">Mezcal &amp; Agave</a>`, ...food, "https://v.com/list": LIST });
  const r = await checkSite("https://v.com/", "bar", table, { get: s.get });
  assert.equal(r.qualifies, true);
  assert.equal(s.asked[1], "https://v.com/list");
  assert.equal(s.asked.length, 2, "stops once it qualifies and only food menus are left");
});

test("no menu read is not the same as no agaves", async () => {
  const pic = await checkSite("https://p.com/", "bar", table, { get: site({ "https://p.com/": '<a href="/drinks">Drinks</a>', "https://p.com/drinks": '<img src="a.jpg">' }).get });
  assert.deepEqual([pic.readable, pic.reason], [false, "menu is a picture"]);
  const bare = await checkSite("https://n.com/", "bar", table, { get: site({ "https://n.com/": "<p>Come and see us</p>" }).get });
  assert.deepEqual([bare.readable, bare.reason], [false, "no menu page found"]);
  const read = await checkSite("https://f.com/", "bar", table, { get: site({ "https://f.com/": '<a href="/menu">Menu</a>', "https://f.com/menu": FILLER }).get });
  assert.deepEqual([read.readable, read.species], [true, []]);
});

test("a drinks page that would not open is unreadable; 429 gets one more try after the wait", async () => {
  const shut = await checkSite("https://c.com/", "bar", table, { get: site({ "https://c.com/": `${FILLER}${FILLER}${FILLER}<a href="/drinks">Drinks</a><a href="/lunch">Lunch menu</a>`, "https://c.com/lunch": FILLER, "https://c.com/drinks": { ok: false, reason: "timeout" } }).get });
  assert.deepEqual([shut.readable, shut.reason], [false, "menu page timeout"]);
  let n = 0; const waits = [];
  const r = await openSite("https://w.com/", async (u) => ((n += 1) === 1 ? { ok: false, reason: "blocked", status: 429, retryAfter: 5 } : { ok: true, url: u, text: "ok" }), async (ms) => { waits.push(ms); });
  assert.deepEqual([r.ok, waits], [true, [5000]]);
});

test("a dead deep link or http address falls back to the site root; a refusal does not", async () => {
  const s = site({ "https://www.x.com/": "ok" });
  assert.equal((await openSite("http://x.com/old/page", s.get)).openedUrl, "https://www.x.com/");
  const no = site({ "http://y.com/": { ok: false, reason: "blocked", status: 403 }, "https://y.com/": "ok" });
  assert.equal((await openSite("http://y.com/", no.get)).reason, "blocked");
  assert.equal(no.asked.length, 1);
});

test("a shop that lists agaves is trusted, sold out bottles included", async () => {
  const p = (title, available) => ({ title, product_type: "Mezcal", variants: [{ available, price: "50" }] });
  const s = site({ "https://s.com": "cdn.shopify.com <a href='/menu'>Menu</a>", "https://s.com/products.json?limit=250&page=1": JSON.stringify({ products: [p("Mezcal Tobala 750ml", true), p("Mezcal Tepeztate 750ml", false)] }), "https://s.com/menu": LIST });
  assert.deepEqual((await checkSite("https://s.com", "store", table, { get: s.get })).species, ["tobala"]);
});

test("link scores", () => {
  assert.ok(linkScore("/mezcal") > linkScore("/spirits") && linkScore("/spirits") > linkScore("/drinks") && linkScore("/drinks") > linkScore("/menu") && linkScore("/menu") > linkScore("/lunch-menu"));
  assert.equal(linkScore("/careers", "Jobs"), 0);
  assert.equal(linkScore("/poison", "Poison"), 1);
  assert.equal(linkScore("/files/spring-26.pdf", "Spring"), 2);
  assert.equal(linkScore("/media/x_Beverage%20Book.pdf", "Beverages"), 4);
  assert.equal(linkScore("/reserve", "Book a table at the bar"), 0);
  assert.equal(linkScore("/s/NewDrinkMenu26.pdf", "Drinks"), 4);
  assert.equal(linkScore("/barbecue", "Barbecue"), 1);
  assert.ok(linkScore("/carta", "Carta") >= 3);
});

test("links: www and bare host are one site; frames, unquoted links and platforms count, other sites do not", () => {
  const l = scoredLinks('<a href=/drinks>x</a><a href="https://www.v.com/bar#top">Bar</a><a href="https://other.com/menu">Menu</a><a href="https://order.toasttab.com/online/v">Order</a><iframe data-src="https://places.singleplatform.com/v/menu"></iframe>', "https://v.com/").map((x) => x.url);
  assert.deepEqual(l.sort(), ["https://places.singleplatform.com/v/menu", "https://v.com/drinks", "https://www.v.com/bar"]);
});

test("menu data embedded as JSON becomes priced lines", () => {
  const ld = { "@type": "Menu", name: "Bar", hasMenuSection: [{ "@type": "MenuSection", name: "Mezcal", hasMenuItem: [{ "@type": "MenuItem", name: "Carreno Tobala", offers: { price: "15.00" } }] }] };
  assert.match(embeddedMenuText(`<script type="application/ld+json">${JSON.stringify(ld)}</script>`), /## Mezcal\nCarreno Tobala \$15\.00/);
  assert.match(embeddedMenuText('<script>window.__OO_STATE__ = {"a":{"__typename":"MenuItem","name":"Carreno Tepeztate","prices":[15]}};</script>'), /Carreno Tepeztate \$15/);
});

test("max-image-preview:none is not noindex; none is; an empty user-agent is not us; carta is not a cart", () => {
  assert.equal(hasNoindex({}, '<meta name="robots" content="index, max-image-preview:none">'), false);
  assert.equal(hasNoindex({ "x-robots-tag": "none" }, ""), true);
  assert.equal(isAllowed(parseRobots("User-agent:\nDisallow: /"), "/menu"), true);
  assert.deepEqual(menuLinks('<a href="/carta">Carta</a><a href="/cart">Bar cart</a>', "https://v.com"), ["https://v.com/carta"]);
});

test("parallel readers of one host still wait a second each", async () => {
  const waits = [];
  await Promise.all([1, 2, 3].map(() => throttle("parallel.test", () => 1e6, async (ms) => { waits.push(ms); })));
  assert.deepEqual(waits, [1000, 2000]);
});

test("review card carries the menu link and the lines; refused sites are not read again", () => {
  const c = leadSubmission({ city: "Tucson", region: "AZ", overture: { id: "o", name: "Batch", region: "AZ" } }, { species: ["tobala", "cenizo"], domain: "b.com", menuUrl: "https://b.com/poison", lines: ["Banhez Mezcal Tobala 25"] }, "https://b.com");
  assert.equal(c.menu_url, "https://b.com/poison");
  assert.match(c.message, /It says: Banhez Mezcal Tobala 25/);
  assert.equal(worthRecheck({ outcome: "unreadable", note: "blocked 403" }), false);
  assert.equal(worthRecheck({ outcome: "unreadable", note: "parse_error 404" }), true);
  assert.equal(worthRecheck({ outcome: "no_agaves", note: null }), true);
});

test("a form's reCAPTCHA notice does not hide a short menu; a real bot check still does", () => {
  const menu = "# Mezcal\n400 Conejos Cuishe $17\n400 Conejos Tobalá $22\n";
  const notices = ["This site is protected by reCAPTCHA.", "reCAPTCHA helps prevent automated form spam.\nThe submit button will be disabled until you complete the CAPTCHA.", "This site is protected by reCAPTCHA and the Google Privacy Policy and Terms of Service apply."];
  for (const n of notices) assert.equal(analyzeMenu({ text: menu + n }, table).distinctNonEspadin.length, 2);
  assert.equal(analyzeMenu({ text: "Please complete the captcha to continue" }, table).status, "blocked");
});

test("an old address that redirects says where it moved, so the lead check can match the listed site", async () => {
  const get = async (u) => (u === "https://ghostdonkeyphx.com/"
    ? { ok: true, status: 200, url: "https://www.ghostdonkeybar.com/", contentType: "text/html", text: LIST }
    : { ok: false, reason: "parse_error", status: 404 });
  const r = await checkSite("https://ghostdonkeyphx.com/", "bar", table, { get });
  assert.equal(r.movedTo, "ghostdonkeybar.com");
  assert.equal(r.note, "moved to ghostdonkeybar.com");
  const same = await checkSite("https://b.com/", "bar", table, { get: site({ "https://b.com/": LIST }).get });
  assert.equal(same.movedTo, null);
});
