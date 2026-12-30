// Lead site check v2 (24 Dec 2026). Reads a place's own website for its agaves. The first version followed the
// first 3 links named "menu" or similar, one level deep, on exactly the same host, and called everything else
// "no agaves": Batch (Tucson) lists about 28 mezcals on a page two clicks away and was missed. This one:
//   - tries https, www and the site root before giving up on a dead or moved address
//   - reads the most likely pages first (mezcal, agave, spirits, drinks, then menus), up to MAX_PAGES and MAX_DEPTH
//   - follows PDFs, embedded menus (iframes) and hosted menu platforms, and reads menu data embedded in the page
//   - reads a store's menus too when its shop shows no agave (a bar with a bottle shop is typed as a store)
//   - says so when no menu could be read, instead of "no agaves"
// robots.txt, noindex and bot checks are obeyed as before: skipped, never worked around.

import { politeGet } from "./http.mjs";
import { pdfToText } from "./menu_fetch.mjs";
import { analyzeMenu } from "./extract.mjs";
import { fetchShopRange, summarizeRange } from "./shop_range.mjs";
import { looksLikeJsShell, PLATFORMS, popmenuText } from "./menu_reader.mjs";
import { decodeEntities, htmlToText, looksImageOnly, safeDecode } from "./text.mjs";

export const MAX_PAGES = 12;
export const MAX_DEPTH = 3;
/** Pages with no menu word in their link ("Poison" at Batch) are only guesses: at most this many. */
export const MAX_GUESSES = 4;

const sleepMs = (ms) => new Promise((ok) => setTimeout(ok, ms));
const STOP = new Set(["robots", "noindex", "blocked"]);
const bareHost = (h) => h.replace(/^www\./, "");
const pageKey = (u) => { const x = new URL(u); return `${bareHost(x.host)}${x.pathname.replace(/\/+$/, "")}${x.search}`; };

// Long words count anywhere ("DrinkMenu2026.pdf"), short ones only on their own ("bar", not "barbecue").
const AGAVE = /mezcal|mescal|agave|maguey|raicilla|\bdestilados?\b/;
const SPIRITS = /spirits|liquor|tequila|whisk(e)?y|\b(spirit|bottles?|back ?bar|bar (menu|list|book)|licores)\b/;
const DRINKS = /drinks|beverage|bebidas|cocktail|coctel|\b(drink|libations|bar|sips|happy hour|pours?|flights?|tragos)\b/;
const MENU = /menu|\b(carta|karta|wine list|lista)\b/;
const FOOD = /\b(food|brunch|breakfast|lunch|dinner|kids|dessert|postres|catering|takeout|to go|tacos|vegan|group|banquet|party)\b/;
const JUNK = /\b(instagram|facebook|careers?|jobs?|employment|gifts?|gift ?cards?|privacy|terms|policy|accessibility|log ?in|sign ?(in|up)|account|cart|checkout|press|news|blog|contact|directions|reservations?|reserve|book|events?|weddings?|gallery|photos?|donate|faq|merch|newsletter|subscribe|rewards|franchise|investors?|sitemap|feed)\b/;
const ASSET = /\.(jpe?g|png|webp|gif|svg|ico|css|js|xml|mp4|zip|docx?|ics)$/i;

const words = (s) => decodeEntities(String(s ?? "")).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** How likely a link leads to the mezcal list. 0 = never follow; 1 = a guess, no menu word in the link. */
export function linkScore(path, label = "") {
  const t = `${words(safeDecode(path))} | ${words(label)}`;
  if (AGAVE.test(t)) return 6;
  // "Beverage Book.pdf" is a list, "Book a table at the bar" is not: a PDF is never junk because of its name.
  const pdf = /\.pdf$/i.test(path);
  if (JUNK.test(t) && !MENU.test(t) && !pdf) return 0;
  if (SPIRITS.test(t)) return 5;
  if (DRINKS.test(t)) return 4;
  if (MENU.test(t)) return FOOD.test(t) ? 2 : 3;
  if (pdf) return 2;
  return FOOD.test(t) ? 0 : 1;
}

/** Links and embedded frames of a page, best first: [{url, score}]. Same site, any PDF, or a known menu platform. */
export function scoredLinks(html, baseUrl) {
  const base = new URL(baseUrl), best = new Map();
  const add = (raw, label, floor = 0) => {
    let u;
    try { u = new URL(decodeEntities(String(raw).trim()), base); } catch { return; }
    if (!/^https?:$/.test(u.protocol)) return;
    u.hash = "";
    const same = bareHost(u.host) === bareHost(base.host);
    const pdf = /\.pdf$/i.test(u.pathname);
    const platform = PLATFORMS.some((p) => p.re.test(u.host));
    if ((!same && !pdf && !platform) || ASSET.test(u.pathname)) return;
    let score = linkScore(u.pathname, label);
    if (score && score < floor) score = floor;
    if (!score || (!same && score < 2)) return;
    const k = pageKey(u);
    if (k === pageKey(base)) return;
    if (!best.has(k) || best.get(k).score < score) best.set(k, { url: u.toString(), score });
  };
  for (const m of String(html ?? "").matchAll(/<a\s([^>]{0,4000})>([\s\S]{0,6000}?)<\/a>/gi)) {
    const href = m[1].match(/\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/i);
    if (!href) continue;
    const extra = [...`${m[1]} ${m[2]}`.matchAll(/\b(?:aria-label|title|alt)\s*=\s*["']([^"']*)["']/gi)].map((x) => x[1]).join(" ");
    add(href[1] ?? href[2] ?? href[3], `${m[2].replace(/<[^>]+>/g, " ")} ${extra}`);
  }
  // A menu platform inside a frame is the menu itself, whatever its address says.
  for (const m of String(html ?? "").matchAll(/<iframe\s[^>]{0,2000}?\b(?:data-)?src\s*=\s*["']([^"']+)["']/gi)) add(m[1], "", 3);
  return [...best.values()].sort((a, b) => b.score - a.score);
}

const priceOf = (o) => {
  const offer = [].concat(o.offers ?? [])[0];
  const p = o.price ?? o.basePrice ?? offer?.price ?? [].concat(o.prices ?? [])[0];
  const n = typeof p === "object" && p ? p.price ?? p.amount : p;
  return n === undefined || n === null || n === "" ? "" : `$${String(n).replace(/^\$/, "")}`;
};
/** Menu data a page carries as JSON (schema.org Menu, Next.js data, Apollo state) as text lines with prices. */
export function embeddedMenuText(html) {
  const lines = [];
  const walk = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 25 || lines.length > 5000) return;
    if (Array.isArray(node)) { for (const x of node) walk(x, depth + 1); return; }
    const name = typeof node.name === "string" ? htmlToText(node.name).replace(/\s+/g, " ").trim() : "";
    if (name) {
      const type = [].concat(node["@type"] ?? node.__typename ?? []).join(" ");
      const price = priceOf(node);
      if (price || /MenuItem|Dish/i.test(type)) lines.push([name, typeof node.description === "string" ? htmlToText(node.description).replace(/\s+/g, " ").slice(0, 200) : "", price].filter(Boolean).join(" "));
      else if (/Menu(Section|Group)?$/i.test(type) || node.items || node.hasMenuItem || node.menuItems) lines.push(`## ${name}`);
    }
    for (const v of Object.values(node)) walk(v, depth + 1);
  };
  const parse = (s) => { try { walk(JSON.parse(s), 0); } catch { /* not plain JSON */ } };
  for (const m of String(html ?? "").matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    if (/ld\+json|__NEXT_DATA__/i.test(m[1])) { parse(m[2]); continue; }
    const at = m[2].search(/__(APOLLO|OO)_STATE__\s*=\s*\{/);
    if (at >= 0) parse(m[2].slice(m[2].indexOf("{", at)).split(/;\s*(?:window\.|$)/)[0]);
  }
  return lines.join("\n");
}

/** Open the site: the address as given, then https, www or no www, and the site root for a dead deep link. */
export async function openSite(url, get = politeGet, sleep = sleepMs) {
  const u = new URL(/^https?:/i.test(url) ? url : `https://${url}`);
  const bare = bareHost(u.host);
  let first = null, waited = false;
  for (const v of new Set([u.toString(), `https://${u.host}${u.pathname}${u.search}`, `https://${u.host}/`, `https://${bare}/`, `https://www.${bare}/`])) {
    const r = await get(v);
    if (r.ok) return { ...r, openedUrl: r.url ?? v };
    if (r.reason === "blocked" && r.status === 429 && !waited) {
      // "Slow down": wait as long as the site asks (30 s when it does not say, 60 s at most) and try once more.
      waited = true;
      await sleep(1000 * Math.min(60, r.retryAfter ?? 30));
      const again = await get(v);
      if (again.ok) return { ...again, openedUrl: again.url ?? v };
    }
    first ??= r;
    if (STOP.has(r.reason)) return r;
  }
  return first;
}

/**
 * Read a place's website.
 * menuUrl is the page that shows the most agaves and lines quotes one line per agave, for the review card.
 * @returns {{readable:boolean, qualifies:boolean, species:string[], reason?:string, note?:string, pages:number, menuUrl?:string, lines?:string[], trace?:string[]}}
 */
export async function checkSite(url, type, table, { get = politeGet, maxPages = MAX_PAGES, sleep } = {}) {
  const species = new Set(), lines = new Map();
  let menuUrl = null, most = 0;
  const done = (extra) => ({ readable: true, species: [...species], qualifies: species.size >= 2, pages: 0, menuUrl, lines: [...lines.values()], ...extra });
  let shopRead = false;
  if (type === "store") {
    // The shop's whole mezcal range (lib/shop_range.mjs), not only the page it lands on. A bot check is unreadable.
    const range = await fetchShopRange(url, get, { sleep });
    if (range.ok) {
      const s = summarizeRange(range.products, table);
      for (const a of s.agaves) species.add(a);
      for (const e of s.evidence) lines.set(e.agave, e.title);
      // The product list knows what is sold out, so it is the last word once it shows any agave.
      if (s.agaves.length || s.sold_out_only.length) return done();
      shopRead = range.products.length > 0;
    } else if (range.botCheck) return { readable: false, reason: "bot_check", species: [], qualifies: false, pages: 0 };
  }

  const home = await openSite(url, get, sleep);
  if (!home.ok) {
    if (shopRead) return done();
    return { readable: false, reason: [home.reason, home.status].filter(Boolean).join(" ") + (home.cause ? ` (${home.cause})` : ""), species: [], qualifies: false, pages: 0 };
  }
  const site = home.openedUrl;
  const movedTo = bareHost(new URL(site).host) !== bareHost(new URL(/^https?:/i.test(url) ? url : `https://${url}`).host) ? bareHost(new URL(site).host).toLowerCase() : null;
  const moved = movedTo ? `moved to ${movedTo}` : null;
  const seen = new Set([pageKey(site), pageKey(url)]), queue = [];
  let pages = 0, menuText = 0, homeText = 0, pictures = 0, shells = 0, guesses = 0, mezcalSeen = false, closed = null;
  const trace = [];

  const read = (res, u, depth, score) => {
    pages += 1;
    const ct = res.contentType ?? "";
    let text, format = "html";
    if (/pdf/i.test(ct) || /\.pdf($|\?)/i.test(u)) {
      format = "pdf";
      try { text = pdfToText(res.body); } catch { text = ""; }
      if (text.replace(/\s+/g, "").length < 40) { pictures += 1; return; }
    } else if (/^image\//i.test(ct)) { pictures += 1; return; } else {
      const html = res.text ?? "";
      const visible = htmlToText(html);
      const data = [popmenuText(html), embeddedMenuText(html)].filter(Boolean).join("\n");
      text = `${visible}\n${data}`.trim();
      if (!data && score >= 2 && looksImageOnly(html, visible)) pictures += 1;
      else if (!data && looksLikeJsShell(html, visible)) shells += 1;
      if (depth < MAX_DEPTH) {
        for (const l of scoredLinks(html, u)) {
          const k = pageKey(l.url);
          if (seen.has(k)) continue;
          seen.add(k);
          // A plain link found on a menu page is a better guess than one in the site's main navigation.
          queue.push({ url: l.url, depth: depth + 1, score: l.score === 1 && score >= 2 ? 1.5 : l.score });
        }
      }
    }
    const chars = text.replace(/\s+/g, " ").length;
    trace.push(`${score}:${format} ${chars}`);
    if (score >= 2) menuText += chars; else homeText += chars;
    if (/mezcal|mescal/i.test(text)) mezcalSeen = true;
    if (!chars) return;
    const menu = analyzeMenu({ text, format }, table);
    for (const s of menu.distinctNonEspadin) species.add(s);
    for (const c of menu.claims) if (c.counts && c.species_slug && !lines.has(c.species_slug)) lines.set(c.species_slug, c.line_text);
    if (menu.distinctNonEspadin.length > most) { most = menu.distinctNonEspadin.length; menuUrl = u; }
  };

  read(home, site, 0, 0);
  while (queue.length && pages < maxPages) {
    queue.sort((a, b) => b.score - a.score || a.depth - b.depth);
    const next = queue.shift();
    // Once it qualifies, only the pages most likely to add agaves are worth another request.
    if (species.size >= 2 && next.score < 4) break;
    if (next.score < 2 && (guesses += 1) > MAX_GUESSES) break;
    const res = await get(next.url);
    if (res.ok) read(res, res.url ?? next.url, next.depth, next.score);
    else {
      trace.push(`${next.score}:${[res.reason, res.status].filter(Boolean).join(" ")}`);
      // A page named after drinks or menus that would not open: its agaves are unknown, not zero.
      if (next.score >= 3 && res.status !== 404) closed ??= res.reason;
    }
  }

  if (species.size) return done({ pages, note: moved, movedTo, trace });
  // Nothing that looks like a menu was read, or its drinks page would not open, so "no agaves" would be a guess.
  const why = closed ? `menu page ${closed}` : pictures && menuText < 300 ? "menu is a picture" : shells && menuText < 300 ? "menu needs a browser" : menuText < 300 && !shopRead ? "no menu page found" : null;
  if (!why || (why === "no menu page found" && homeText >= 1500 && !mezcalSeen)) return done({ pages, note: moved, movedTo, trace });
  return { readable: false, reason: [why, moved].filter(Boolean).join("; "), species: [], qualifies: false, pages, movedTo, trace };
}
