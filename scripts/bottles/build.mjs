// Bottles per agave, step 2: turn harvested products into one record per bottle (8 Dec 2026).
// Reads .bot/bottles/raw.json (harvest.mjs) and data/bottles/bottles.json (the last build, so first seen dates
// and hand edits carry over). Writes data/bottles/bottles.json, data/bottles/producers.json and
// .bot/bottles/build-report.json (counts per agave, products we could not place).
//
// A bottle is one producer's expression: producer + the agaves it names + the words left in the title once
// sizes, ABV, prices and filler words are removed. The same bottle at several shops becomes one record with
// one listing per shop. Agaves come from the shared venue matcher (scripts/venues/lib), so "tepeztate",
// "madre cuishe" or "agave marmorata" land on the right card. Espadín counts like any other agave here.
//
//   node scripts/bottles/build.mjs [--raw path]

import fs from "node:fs";
import path from "node:path";
import { buildAliasTable, BLEND_WORDS, isUnnamedGroup, toSlug } from "../venues/lib/aliases.mjs";
import { findMatches } from "../venues/lib/extract.mjs";
import { karwinskiiForms } from "../venues/lib/decide.mjs";
import { BRAND_PHRASES } from "../venues/lib/catalog.mjs";
import { foldAccents } from "../venues/lib/text.mjs";
import Papa from "papaparse";
import { buildLexicon, clusterExpressions } from "./lib/producers.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const args = process.argv.slice(2);
const RAW = args.includes("--raw") ? args[args.indexOf("--raw") + 1] : path.join(ROOT, ".bot", "bottles", "raw.json");
const DATA = path.join(ROOT, "data", "bottles");
const STALE_DAYS = 90;
const IMAGES = JSON.parse(fs.readFileSync(path.join(DATA, "images.json"), "utf8"));
/** Photo rule per producer: credited stopgap, cleared, our own, or removed (card art instead). */
// Pictures collected by images_collect.mjs (data/bottles/image-manifest.json), shown per the tier rules in images.json.
const MANIFEST = fs.existsSync(path.join(DATA, "image-manifest.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "image-manifest.json"), "utf8")).pictures ?? {} : {};
const hostName = (h) => String(h).replace(/^www\./, "").replace(/\.(com|net|org|co|io|mx)$/, "");
const imageStatus = (producer) => IMAGES.producers?.[producer]?.status ?? IMAGES.default ?? "credited";
// Bump when bottle ids change meaning, so the last build's ids are not carried over as ghosts.
const ALGO = 9;

export const fold = (s) => foldAccents(String(s ?? "")).replace(/[^a-z0-9]+/g, " ").trim();

// Producer names per producer website, and spellings that shops use for the same producer.
const config = JSON.parse(fs.readFileSync(path.join(DATA, "producer-config.json"), "utf8"));
const HOST_PRODUCER = config.hostProducer;
const ALIASES = Object.fromEntries(Object.entries(config.aliases).flatMap(([name, list]) => [[fold(name), name], ...list.map((a) => [fold(a), name])]));

const FILLER = new Set(("mezcal mescal mezcales destilado destilados de del la el los las agave agaves maguey magueyes joven blanco " +
  "artesanal ancestral 100 ml l liter litre bottle botella proof abv oaxaca oaxaqueno oaxacan the and y with by " +
  "edition limited new release spirit spirits raicilla bacanora nom bt bottled cl oz pf ml750 750ml 700ml 375ml 1l 200ml 50ml gift box set " +
  "tequila mexcal mazcal mexican mexico single village sngl sv nv n v alc vol price wild artisanal artesenal agave100").split(" "));

// Sizes, strengths, prices and shop codes that say nothing about which bottle it is.
export function cleanTitle(title) {
  return foldAccents(String(title ?? ""))
    .replace(/\$\s?\d[\d.,]*/g, " ")
    .replace(/\b\d+(\.\d+)?\s?(ml|cl|l|liter|litre|oz)\b/g, " ")
    .replace(/\b\d{2,3}(\.\d+)?\s?(%|pct|percent|proof|pf|abv)\b/g, " ")
    .replace(/\b(abv|proof)\s?\d{2,3}(\.\d+)?\b/g, " ")
    .replace(/\bp\d{5,}\b|\bsku\s?\w+/g, " ")
    .replace(/\((mexico|oaxaca|usa)\)/g, " ")
    .replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

// Shop spellings the shared matcher does not know.
const MISSPELT = [[/\btepexate\b/g, "tepextate"], [/\btepeztae\b/g, "tepeztate"], [/\blechugilla\b/g, "lechuguilla"], [/\bespandin\b|\bespadine\b|\bspadin\b/g, "espadin"],
  [/\bchuparossa\b|\bchuparosa\b/g, "chuparrosa"], [/\bpapalome\b|\bpapalometl\b/g, "papalote"], [/\btorala\b|\btobola\b|\btobalaa\b/g, "tobala"], [/\barroquen[io]\b/g, "arroqueno"],
  [/\bmadre ?cuis[eh]?\b/g, "madrecuishe"], [/\btobasich[ei]?\b/g, "tobasiche"], [/\bjabalin?\b/g, "jabali"], [/\bciushe\b|\bcushe\b|\bcuishi\b/g, "cuishe"]];

const NOT_A_BOTTLE = /\b(tee|t ?shirt|shirt|hoodie|sweatshirt|bandana|hat|cap|gorra|tote|bag|glass|glasses|glassware|copita|copitas|jicara|jicaras|veladora|candle|sticker|poster|book|libro|apron|socks|pin|gift card|tarjeta|class|tasting|cata|event|ticket|tour|alojamiento|experience|subscription|club|membership|sampler|combo|pack|bundle|kit|flight|package|paquete|gin|vodka|rum|ron|whisky|whiskey|bourbon|scotch|brandy|cognac|wine|vino|rose|riesling|pet nat|petnat|ancestrale|sparkling|champagne|beer|cerveza|ale|ipa|lager|sour|seltzer|soda|cocktail|cocktails|margarita|paloma|negroni|rtd|mixer|mixers|syrup|jarabe|nectar|bitters|salt|sal|sauce|salsa|liqueur|licor|non alcoholic|na|zero proof|infusion|can|cans|canned|desert water|collection|rebate|dice)\b/;
const SPIRIT_WORD = /\b(mezcal|mezcales|mescal|raicilla|bacanora|destilado|destilados|agave spirit|agave spirits|maguey|comiteco|tuxca)\b/;

/** Is this row an agave spirit bottle? Tequila, sotol, wine, merchandise and packs are not. */
export function isBottle(row, agaves) {
  // "Yuu Baal Jabali | Du Vin Wine Spirits": the shop's name after a bar is not part of the product.
  const t = fold(String(row.title).replace(/\s\|\s[^|]*(wine|spirits|liquor|shop|store)[^|]*$/i, ""));
  const type = fold(row.type);
  const hay = `${t} ${type}`;
  // Blog posts and guides that a producer site lists beside its bottles.
  if (/\b(how to|what is|guide|history|histories|tradition|traditions|recipe|recipes|vs|versus|story|stories|blog|news|difference|differences|best|why|toast to|top \d+|song|lyrics|video|podcast|interview|festival|press)\b/.test(t)) return false;
  if (NOT_A_BOTTLE.test(t) || /\b(case of|caja de|12 pack|6 pack|6pk)\b/.test(t)) return false;
  if (/\btequila\b/.test(t) && !SPIRIT_WORD.test(t)) return false;
  if (/\btequila\b/.test(hay) && !SPIRIT_WORD.test(t) && !/mezcal/.test(type) && !agaves.length) return false;
  if (/\bsotol\b/.test(t) && !agaves.length && !/\bmezcal\b/.test(fold(row.type))) return false;
  return SPIRIT_WORD.test(hay) || agaves.length > 0 || row.kind === "producer";
}

/** A shop title as we show it: no prices, shelf codes, sizes or "Vendor # " prefixes. */
export function prettyName(title) {
  let t = String(title ?? "").replace(/\s+/g, " ").trim();
  if (t.includes(" # ")) t = t.split(" # ").pop();
  t = t.replace(/^#\s*/, "").replace(/\s(Regular |Sale )?Price\b.*$/i, "").replace(/\sCompare at\b.*$/i, "").replace(/\s\$\s?\d.*$/, "");
  t = t.replace(/\s*[|,(\[-]?\s*\b\d+(\.\d+)?\s?(ml|cl|l|liter|litre|oz)\b\.?\s*[)\]]?/gi, " ").replace(/\s\bN\/?V\b/g, " ");
  t = t.replace(/\s*[|:,/-]+\s*$/g, "").replace(/\(\s*\)/g, "").replace(/\s+/g, " ").trim();
  return t || String(title ?? "").trim();
}

/** Agave slugs named in a text, with blends and the five karwinskii names handled like the venue matcher. */
export function agavesIn(text, table) {
  let t = ` ${foldAccents(String(text ?? "")).replace(/[^a-z0-9]+/g, " ")} `;
  for (const [re, to] of MISSPELT) t = t.replace(re, to);
  for (const b of BRAND_PHRASES) t = t.replace(new RegExp(b, "ig"), " ");
  const found = new Set();
  for (const m of findMatches(t, table)) {
    const e = m.entry;
    if (e.type === "group" || isUnnamedGroup(e.id)) {
      if (e.id === "cuishe_group") for (const k of karwinskiiForms(t)) found.add(k);
      continue;
    }
    if (e.slug) found.add(e.slug);
  }
  return [...found].sort();
}

export const isBlend = (text) => { const f = ` ${fold(text)} `; return BLEND_WORDS.some((w) => f.includes(` ${w} `)); };

// Cask Cartel's concierge listings are other countries' shelves resold on request: not a US listing, and noisy.
const SKIP_VENDOR = /^concierge\s?(uk|jp|japan|eu)\b/i;

function producerFor(row, lex) {
  const tagged = (row.tags ?? "").split("|").find((t) => /^Producer_/.test(t));
  if (tagged) return lex.canonical(tagged.replace(/^Producer_/, ""));
  if (row.kind === "producer" && HOST_PRODUCER[row.host]) return HOST_PRODUCER[row.host];
  // A title that opens with a known producer wins over the vendor field (shops mislabel vendors).
  return lex.match(row.title, { atStart: true }) ?? lex.vendor(row.vendor) ?? lex.match(row.title);
}
const guessProducer = (row, lex) => lex.guess(row.title);

function expressionWords(row, producer, agaves, table) {
  let t = ` ${cleanTitle(row.title)} `;
  for (const part of [producer, ...(ALIASES_OF(producer)), fold(row.vendor)]) if (fold(part)) t = t.split(` ${fold(part)} `).join(" ");
  // Agave words are already in the key; drop them from the leftover words.
  for (const m of findMatches(t, table)) t = t.replace(` ${m.alias} `, " ");
  // Two digit numbers are proofs or batch codes ("Pechuga 98"); four digit years stay.
  return t.split(" ").filter((w) => w && !FILLER.has(w) && !/^\d{1,3}$/.test(w));
}
const ALIASES_OF = (name) => Object.entries(ALIASES).filter(([, n]) => n === name).map(([f]) => f);

const abvOf = (row) => {
  const m = `${row.title} ${row.body}`.match(/(\d{2}(?:[.,]\d{1,2})?)\s?%\s?(?:abv|alc|vol)?/i) || `${row.title} ${row.body}`.match(/(\d{2,3}(?:\.\d)?)\s?proof/i);
  if (!m) return null;
  let v = Number(m[1].replace(",", "."));
  if (/proof/i.test(m[0])) v = v / 2;
  return v >= 30 && v <= 75 ? Math.round(v * 10) / 10 : null;
};

const maestroOf = (row) => {
  const m = String(row.body ?? "").match(/(?:[Mm]aestr[oa]s?(?:\s+[Mm]ezcaler[oa]s?)?|[Mm]ezcaler[oa]|[Mm]aster [Dd]istiller|[Pp]alenquer[oa])\s*(?:is|:|-)?\s*((?:[A-ZÁÉÍÓÚÑ][a-záéíóúñ]+\.?\s?){2,4})/);
  return m ? m[1].trim() : null;
};

/**
 * Retail titles often skip the agave ("Del Maguey Chichicapa") when another title from the same producer names
 * it ("Del Maguey Chichicapa Espadin"). Move such rows into that agave group when the strong words match and
 * only one agave set fits (the most listed one wins a tie on words).
 */
function adoptAgaves(groups, weak) {
  const byProducer = new Map();
  for (const [key, items] of groups) {
    const [producer, agaves] = key.split("|");
    if (!agaves) continue;
    const list = byProducer.get(producer) ?? [];
    list.push({ key, items, words: new Map() });
    for (const it of items) for (const w of it.words) if (!weak.has(w)) list.at(-1).words.set(w, (list.at(-1).words.get(w) ?? 0) + 1);
    byProducer.set(producer, list);
  }
  for (const [key, items] of [...groups]) {
    const [producer, agaves] = key.split("|");
    if (agaves) continue;
    const cands = byProducer.get(producer) ?? [];
    const keep = [];
    for (const it of items) {
      const strong = it.words.filter((w) => !weak.has(w));
      if (!strong.length) { keep.push(it); continue; }
      const fits = cands.filter((c) => strong.every((w) => c.words.has(w)))
        .map((c) => ({ c, n: strong.reduce((m, w) => m + c.words.get(w), 0) }))
        .sort((a, b) => b.n - a.n);
      if (!fits.length || (fits.length > 1 && fits[1].n * 2 > fits[0].n)) { keep.push(it); continue; }
      const target = fits[0].c;
      target.items.push({ ...it, agaves: target.key.split("|")[1].split(","), agavesFrom: "same producer's other titles" });
    }
    if (keep.length) groups.set(key, keep); else groups.delete(key);
  }
}

/**
 * One producer's expression should have one agave set. Titles that name the agave count three times; agaves read
 * from a description or shop tags count once. Rows whose agave came from a description, or that have none, take
 * the winning set for the same producer and the same strong words ("Pechuga", "San Pablo").
 */
function settleAgaves(groups, weak) {
  const votes = new Map();
  const keyOf = (it) => `${it.producer}|${it.words.filter((w) => !weak.has(w)).sort().join(" ")}`;
  const all = [...groups.values()].flat();
  for (const it of all) {
    if (!it.agaves.length || keyOf(it).endsWith("|")) continue;
    const m = votes.get(keyOf(it)) ?? votes.set(keyOf(it), new Map()).get(keyOf(it));
    const a = it.agaves.join(",");
    m.set(a, (m.get(a) ?? 0) + (it.agavesFrom === "title" ? 3 : 1));
  }
  groups.clear();
  for (const it of all) {
    const m = votes.get(keyOf(it));
    if (m && (it.agavesFrom !== "title" || !it.agaves.length)) {
      const [[best, n], second] = [...m.entries()].sort((a, c) => c[1] - a[1]);
      if (!second || n > second[1]) { if (best !== it.agaves.join(",")) it.agavesFrom = "same producer's other titles"; it.agaves = best.split(","); }
    }
    const key = `${it.producer}|${it.agaves.join(",")}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push(it);
  }
}

export function buildBottles(raw, table, previous = [], lex) {
  const prev = new Map(previous.map((b) => [b.id, b]));
  const unplaced = [];
  const groups = new Map(); // producer|agaves -> rows
  const producersUsing = new Map(); // word -> producers
  let skipped = 0;
  const skippedSample = [];
  for (const row of raw) {
    if (SKIP_VENDOR.test(row.vendor ?? "")) continue;
    let producer = producerFor(row, lex);
    let producerGuessed = false;
    if (!producer && (producer = guessProducer(row, lex))) producerGuessed = true;
    let agaves = agavesIn(row.title, table);
    let agavesFrom = "title";
    // Checked by hand: titles whose words map to no agave or the wrong one ("Mexicanito" names several species).
    const fixed = (config.titleAgaves ?? []).find((f) => f.producer === producer && fold(row.title).includes(fold(f.has)) && !(f.without ?? []).some((w) => fold(row.title).includes(fold(w))));
    if (fixed) { agaves = [...fixed.agaves].sort(); agavesFrom = "title"; }
    if (!agaves.length && row.tags) { agaves = agavesIn(String(row.tags).replace(/\|/g, " . "), table); if (agaves.length > 3) agaves = []; agavesFrom = "shop tags"; }
    if (!agaves.length && row.body) {
      // The description names the agave when the title does not. A shop text naming many agaves is a brand blurb, not this bottle.
      agaves = agavesIn(row.body, table);
      if (agaves.length > (row.kind === "producer" ? 5 : 2)) agaves = [];
      agavesFrom = "description";
    }
    // Bacanora is by rule made from Agave angustifolia pacifica.
    if (!agaves.length && /\bbacanora\b/.test(fold(`${row.title} ${row.type}`))) { agaves = ["pacifica"]; agavesFrom = "bacanora rule"; }
    if (!isBottle(row, agaves)) { skipped++; if (skippedSample.length < 400 && skipped % 6 === 0) skippedSample.push(`${row.host} | ${row.title}`); continue; }
    if (!producer) { unplaced.push({ host: row.host, vendor: row.vendor, title: row.title, why: "producer" }); continue; }
    const ens = !agaves.length && config.ensambleAgaves?.[producer];
    if (Array.isArray(ens) && /\bensamble\b/.test(fold(row.title))) { agaves = [...ens].sort(); agavesFrom = "producer ensamble (confirmed)"; }
    const dflt = !agaves.length && config.defaultAgaves?.[producer];
    if (Array.isArray(dflt) && (dflt.length > 1 ? !/\bpechuga\b/.test(fold(row.title)) : !/\b(pechuga|ensamble|ensemble|blend|destilado con|criollo|silvestre)\b/.test(fold(row.title)))) {
      agaves = [...dflt].sort(); agavesFrom = "producer default (to confirm)";
    }
    const words = [...new Set(expressionWords(row, producer, agaves, table))];
    for (const w of words) (producersUsing.get(w) ?? producersUsing.set(w, new Set()).get(w)).add(producer);
    const key = `${producer}|${agaves.join(",")}`;
    (groups.get(key) ?? groups.set(key, []).get(key)).push({ row, producer, producerGuessed, agaves, agavesFrom, words });
  }
  // Words that many producers put in titles say little about which bottle it is.
  const weak = new Set([...producersUsing].filter(([, s]) => s.size >= 25).map(([w]) => w));
  settleAgaves(groups, weak);
  adoptAgaves(groups, weak);
  const bottles = new Map();
  const names = new Map();
  for (const items of groups.values()) {
    const { assignment, seeds } = clusterExpressions(items, weak);
    items.forEach((it, i) => {
      const { row, producer, producerGuessed, agaves, agavesFrom } = it;
      const id = toSlug(`${producer} ${agaves.join(" ")} ${seeds[assignment[i]]}`).replace(/_/g, "-").slice(0, 90);
      const b = bottles.get(id) ?? {
        id, producer, producerGuessed, name: null, agaves, agavesFrom, blend: agaves.length > 1 || isBlend(row.title),
        abv: null, maestro: null, image: null, imageSource: null, listings: [],
        firstSeen: prev.get(id)?.firstSeen ?? row.seenAt, lastSeen: row.seenAt,
      };
      // Display name: the producer's own title, else the title most shops use (shortest on a tie).
      const display = prettyName(row.title);
      if (row.kind === "producer" && b.nameFrom !== "producer") { b.name = display; b.nameFrom = "producer"; }
      names.set(id, names.get(id) ?? new Map());
      names.get(id).set(display, (names.get(id).get(display) ?? 0) + 1);
      b.abv ??= abvOf(row);
      b.maestro ??= maestroOf(row);
      if (row.kind === "producer" && row.image && !b.image) { b.image = row.image; b.imageSource = row.url; }
      if (!b.listings.some((l) => l.url === row.url)) b.listings.push({ host: row.host, url: row.url, us: !!row.us, price: row.price, available: row.available, kind: row.kind, venue: !!row.venue, seenAt: row.seenAt });
      if (row.seenAt > b.lastSeen) b.lastSeen = row.seenAt;
      bottles.set(id, b);
    });
  }
  for (const [id, b] of bottles) {
    if (b.nameFrom !== "producer") {
      const pick = [...names.get(id).entries()].sort((a, c) => c[1] - a[1] || a[0].length - c[0].length)[0][0];
      // SHOUTED shop titles read better in title case.
      b.name = pick === pick.toUpperCase() ? pick.toLowerCase().replace(/(^|[\s(/-])(\p{L})/gu, (m, p, c) => p + c.toUpperCase()) : pick;
      b.nameFrom = "retailer";
    }
  }
  // Bottles from the last build that nobody lists now stay, marked by their last seen date.
  for (const [id, b] of prev) if (!bottles.has(id)) bottles.set(id, { ...b, listings: [] });
  const now = Date.now();
  const out = [...bottles.values()].map((b) => {
    const us = b.listings.filter((l) => l.us);
    const st = imageStatus(b.producer);
    const pic = MANIFEST[b.id];
    const rule = pic && IMAGES.tiers?.[pic.tier];
    if (rule?.show) {
      b.image = `${IMAGES.baseUrl ?? "/bottles"}/${b.id}.webp`; b.imageSource = pic.page ?? pic.src; b.imageTier = pic.tier;
      b.imageCreditOverride = rule.credit === "producer" ? b.producer : rule.credit === "host" ? hostName((() => { try { return new URL(pic.page).host; } catch { return pic.host; } })()) : rule.credit;
    }
    if (st === "removed") { b.image = null; b.imageSource = null; }
    b.imageCredit = b.image ? (st === "own" ? "Mezcalómano" : IMAGES.producers?.[b.producer]?.credit ?? b.imageCreditOverride ?? b.producer) : null;
    delete b.imageCreditOverride;
    const days = (now - Date.parse(b.lastSeen)) / 864e5;
    return {
      ...b,
      inUs: us.length > 0,
      usAvailable: us.some((l) => l.available),
      status: days > STALE_DAYS ? "may_be_discontinued" : b.listings.some((l) => l.available) ? "listed" : "sold_out_everywhere",
      listings: b.listings.sort((a, c) => (c.us - a.us) || (c.available - a.available) || ((a.price ?? 1e9) - (c.price ?? 1e9))),
    };
  });
  return { skipped, skippedSample, bottles: out.sort((a, c) => a.producer.localeCompare(c.producer) || a.name.localeCompare(c.name)), unplaced };
}

const MZ = JSON.parse(fs.readFileSync(path.join(DATA, "mezcalistas-brands.json"), "utf8")).slugs;
const bare = (s) => fold(s).replace(/\b(mezcal|mezcales|spirits|destilados?)\b/g, " ").replace(/\s+/g, " ").trim().replace(/ /g, "-");
/** Mezcalistas brand page for a producer: a hand set link wins, else a slug that matches the name without "mezcal". */
export function mezcalistasFor(name) {
  if (config.mezcalistas?.[name]) return config.mezcalistas[name];
  const want = bare(name);
  const hit = MZ.find((s) => bare(s.replace(/-/g, " ")) === want);
  return hit ? `https://www.mezcalistas.com/brand/${hit}/` : null;
}

const MZ_PAGES = fs.existsSync(path.join(DATA, "mezcalistas-pages.json")) ? JSON.parse(fs.readFileSync(path.join(DATA, "mezcalistas-pages.json"), "utf8")).brands : {};
const JUNK = /mezcal math|newsletter|footer|brand mezcals|^all |shop|cart|menu|search|subscribe|related|share|comment|leave a/i;
const SOCIAL_SITE = /mezcalistas\.shop|facebook|instagram/i;
const squash = (n) => bare(n).replace(/ /g, "");
const NUM = { "5": "cinco", "3": "tres", "8": "ocho", "7": "siete", "400": "cuatrocientos" };

/** Mezcalistas brands none of our shop listings matched: known to the community, not on the shelves we read. */
export function knownBrands(producers) {
  const numWords = (x) => x.replace(/^(\d+)/, (d) => NUM[d] ?? d);
  const have = producers.flatMap((p) => [squash(p.name), numWords(squash(p.name))]);
  const linked = new Set(producers.map((p) => p.mezcalistas?.match(/brand\/([^/]+)/)?.[1]).filter(Boolean));
  const out = [];
  for (const [slug, b] of Object.entries(MZ_PAGES)) {
    if (b.failure || linked.has(slug)) continue;
    // Not agave spirits: rum, whiskey, tequila and sotol (a different plant), and Mezcalistas' catch-all page.
    if (/\b(rum|whiskey|tequila|sotol|other)\b/i.test(`${b.name} ${slug.replace(/-/g, " ")}`)) continue;
    const n = squash(slug.replace(/^mezcal-|-mezcal$/g, "").replace(/-/g, " "));
    const alt = n.replace(/^(\d+)/, (d) => NUM[d] ?? d);
    if (have.some((h) => h === n || h === alt || (n.length >= 6 && (h.includes(n) || n.includes(h)) && Math.min(h.length, n.length) >= 6))) continue;
    out.push({
      slug: toSlug(b.name).replace(/_/g, "-"), name: b.name, agaves: [], bottles: 0, knownBrand: true,
      website: b.website && !SOCIAL_SITE.test(b.website) ? b.website : null,
      expressions: [...new Set(b.expressions.filter((e) => e && !JUNK.test(e) && e.length < 70))].slice(0, 12),
      mezcalistas: `https://www.mezcalistas.com/brand/${slug}/`,
    });
  }
  return out;
}

export function producersOf(bottles) {
  const by = new Map();
  for (const b of bottles) {
    const p = by.get(b.producer) ?? { slug: toSlug(b.producer).replace(/_/g, "-"), name: b.producer, agaves: new Set(), bottles: 0, website: null };
    b.agaves.forEach((a) => p.agaves.add(a));
    p.bottles++;
    const site = Object.entries(HOST_PRODUCER).find(([, n]) => n === b.producer);
    if (site) p.website = `https://${site[0]}`;
    by.set(b.producer, p);
  }
  return [...by.values()].map((p) => ({ ...p, agaves: [...p.agaves].sort(), mezcalistas: mezcalistasFor(p.name) })).sort((a, c) => a.name.localeCompare(c.name));
}

function main() {
  const table = buildAliasTable(fs.readFileSync(path.join(ROOT, "data", "Species_Final - Website.csv"), "utf8"));
  const raw = JSON.parse(fs.readFileSync(RAW, "utf8"));
  const prevPath = path.join(DATA, "bottles.json");
  const prevFile = fs.existsSync(prevPath) ? JSON.parse(fs.readFileSync(prevPath, "utf8")) : {};
  const previous = prevFile.algo === ALGO ? prevFile.bottles ?? [] : [];
  const csv = Papa.parse(fs.readFileSync(path.join(ROOT, "data", "Species_Final - Website.csv"), "utf8"), { header: true, skipEmptyLines: true }).data;
  const csvProducers = [...new Set(csv.flatMap((r) => String(r.producers ?? "").split(",").map((x) => x.trim()).filter(Boolean)))];
  const lex = buildLexicon({ raw, table, config, mezcalistasSlugs: MZ, csvProducers });
  // Our own research: the producers and links on each agave card's directory page (species CSV).
  const curated = {};
  for (const r of csv) {
    const names = String(r.producers ?? "").split(",").map((x) => x.replace(/\s*\((ensemble|ensamble)\)\s*/i, "").trim()).filter(Boolean);
    const links = String(r.producer_links ?? "").split(",").map((x) => x.trim());
    const slug = toSlug(r.common_name);
    const seen = new Set();
    curated[slug] = names.map((n, i) => {
      const producer = lex.canonical(n);
      let url = links[i] && /^https?:/.test(links[i]) ? links[i] : null;
      if (url) { const u = new URL(url); for (const k of [...u.searchParams.keys()]) if (/^(srsltid|_pos|_sid|_ss|utm_)/.test(k)) u.searchParams.delete(k); url = u.toString(); }
      return { producer, url };
    }).filter((c) => !seen.has(c.producer) && seen.add(c.producer));
  }
  const { bottles, unplaced, skipped, skippedSample } = buildBottles(raw, table, previous, lex);
  const sold = producersOf(bottles);
  const producers = [...sold, ...knownBrands(sold)].sort((a, c) => a.name.localeCompare(c.name));
  const perAgave = {};
  for (const s of table.species) perAgave[s.slug] = { bottles: 0, producers: new Set(), inUs: 0, notInUs: 0 };
  for (const b of bottles) for (const a of b.agaves) {
    perAgave[a] ??= { bottles: 0, producers: new Set(), inUs: 0, notInUs: 0 };
    perAgave[a].bottles++; perAgave[a].producers.add(b.producer); perAgave[a][b.inUs ? "inUs" : "notInUs"]++;
  }
  const report = {
    builtAt: new Date().toISOString(), rawProducts: raw.length, notBottles: skipped, bottles: bottles.length, producers: producers.length,
    noAgaveNamed: bottles.filter((b) => !b.agaves.length).length,
    producerGuessed: bottles.filter((b) => b.producerGuessed).length,
    agaveFromProducerDefault: bottles.filter((b) => b.agavesFrom === "producer default (to confirm)").map((b) => `${b.producer}: ${b.name} = ${b.agaves.join("+")}`),
    agaveFromOtherTitles: bottles.filter((b) => b.agavesFrom === "same producer's other titles").length,
    notSoldInUs: bottles.filter((b) => !b.inUs).length,
    perAgave: Object.fromEntries(Object.entries(perAgave).map(([k, v]) => [k, { ...v, producers: v.producers.size }])),
    lexicon: lex.size, unplacedCount: unplaced.length,
    unplacedByHost: Object.fromEntries(Object.entries(unplaced.reduce((m, u) => ((m[u.host] = (m[u.host] ?? 0) + 1), m), {})).sort((a, c) => c[1] - a[1])),
    unplaced: unplaced.slice(0, 500), notBottlesSample: skippedSample,
  };
  fs.mkdirSync(path.join(ROOT, ".bot", "bottles"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "bottles.json"), JSON.stringify({ _about: "Built by scripts/bottles/build.mjs. Not live yet.", algo: ALGO, builtAt: report.builtAt, bottles }));
  fs.writeFileSync(path.join(DATA, "curated.json"), JSON.stringify({ _about: "Producers per agave from our own directory research (species CSV producers and producer_links).", curated }, null, 1));
  fs.writeFileSync(path.join(DATA, "producers.json"), JSON.stringify({ _about: "Built by scripts/bottles/build.mjs.", producers }, null, 1));
  fs.writeFileSync(path.join(ROOT, ".bot", "bottles", "build-report.json"), JSON.stringify(report, null, 1));
  console.log(`${raw.length} products -> ${bottles.length} bottles, ${producers.length} producers, ${unplaced.length} unplaced, ${report.noAgaveNamed} with no agave named.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
