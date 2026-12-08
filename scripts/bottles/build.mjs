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

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const args = process.argv.slice(2);
const RAW = args.includes("--raw") ? args[args.indexOf("--raw") + 1] : path.join(ROOT, ".bot", "bottles", "raw.json");
const DATA = path.join(ROOT, "data", "bottles");
const STALE_DAYS = 90;

export const fold = (s) => foldAccents(String(s ?? "")).replace(/[^a-z0-9]+/g, " ").trim();

// Producer names per producer website, and spellings that shops use for the same producer.
const config = JSON.parse(fs.readFileSync(path.join(DATA, "producer-config.json"), "utf8"));
const HOST_PRODUCER = config.hostProducer;
const ALIASES = Object.fromEntries(Object.entries(config.aliases).flatMap(([name, list]) => [[fold(name), name], ...list.map((a) => [fold(a), name])]));
const NOT_PRODUCERS = new Set(config.notProducers.map(fold));

const FILLER = new Set(("mezcal mescal mezcales destilado destilados de del la el los las agave agaves maguey magueyes joven blanco " +
  "artesanal ancestral 100 ml l liter litre bottle botella proof abv oaxaca oaxaqueno oaxacan the and y with by " +
  "edition limited new release spirit spirits raicilla bacanora nom bt bottled cl oz pf ml750 750ml 700ml 375ml 1l 200ml 50ml gift box set").split(" "));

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

/** Agave slugs named in a text, with blends and the five karwinskii names handled like the venue matcher. */
export function agavesIn(text, table) {
  let t = ` ${String(text ?? "")} `;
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

function producerFor(row, knownByFold) {
  const tagged = (row.tags ?? "").split("|").find((t) => /^Producer_/.test(t));
  if (tagged) return canonical(tagged.replace(/^Producer_/, ""));
  if (row.kind === "producer" && HOST_PRODUCER[row.host]) return HOST_PRODUCER[row.host];
  const title = fold(row.title);
  // Longest known producer name inside the title wins ("Mezcal de Leyendas" over "Leyendas").
  let best = null;
  for (const [f, name] of knownByFold) if (f.length > 2 && ` ${title} `.includes(` ${f} `) && (!best || f.length > best[0].length)) best = [f, name];
  if (best) return best[1];
  const vendor = fold(row.vendor);
  if (vendor && !NOT_PRODUCERS.has(vendor) && !vendor.includes(fold(row.host.split(".")[0]))) return canonical(row.vendor);
  // "Producer - Expression" titles (Madre Shop and many others).
  const head = String(row.title).split(/\s[-–|]\s|\s-(?=\S)|(?<=\S)-\s/)[0];
  if (head && head !== row.title && head.length <= 40) return canonical(head.replace(/\bmezcal\b/i, "").trim());
  return null;
}

function canonical(name) {
  const n = String(name ?? "").replace(/\s+/g, " ").trim();
  const hit = ALIASES[fold(n)];
  if (hit) return hit;
  return n.replace(/\b\w/g, (c) => c.toUpperCase()).replace(/\bMezcal\b$/i, "").trim() || n;
}

function expressionWords(row, producer, agaves, table) {
  let t = ` ${cleanTitle(row.title)} `;
  for (const part of [producer, ...(ALIASES_OF(producer))]) t = t.replace(new RegExp(` ${fold(part)} `, "g"), " ");
  // Agave words are already in the key; drop them from the leftover words.
  for (const m of findMatches(t, table)) t = t.replace(` ${m.alias} `, " ");
  return t.split(" ").filter((w) => w && !FILLER.has(w));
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

export function buildBottles(raw, table, previous = []) {
  const prev = new Map(previous.map((b) => [b.id, b]));
  const known = new Map();
  for (const n of Object.values(HOST_PRODUCER)) known.set(fold(n), n);
  for (const [f, n] of Object.entries(ALIASES)) known.set(f, n);
  const knownByFold = [...known.entries()];
  const bottles = new Map();
  const unplaced = [];
  for (const row of raw) {
    const producer = producerFor(row, knownByFold);
    let agaves = agavesIn(row.title, table);
    let agavesFrom = "title";
    if (!agaves.length && row.kind === "producer") { agaves = agavesIn(row.body, table); agavesFrom = "description"; }
    if (!producer) { unplaced.push({ host: row.host, title: row.title, why: "producer" }); continue; }
    const words = expressionWords(row, producer, agaves, table);
    const id = toSlug(`${producer} ${agaves.join(" ")} ${[...new Set(words)].sort().join(" ")}`).replace(/_/g, "-").slice(0, 90);
    const b = bottles.get(id) ?? {
      id, producer, name: null, agaves, agavesFrom, blend: agaves.length > 1 || isBlend(row.title),
      abv: null, maestro: null, image: null, imageSource: null, listings: [],
      firstSeen: prev.get(id)?.firstSeen ?? row.seenAt, lastSeen: row.seenAt,
    };
    // The cleanest title wins as the display name: the producer's own, else the shortest.
    const display = String(row.title).replace(/\s+/g, " ").trim();
    if (!b.name || (row.kind === "producer" && b.nameFrom !== "producer") || (b.nameFrom !== "producer" && display.length < b.name.length)) { b.name = display; b.nameFrom = row.kind; }
    b.abv ??= abvOf(row);
    b.maestro ??= maestroOf(row);
    if (row.kind === "producer" && row.image && !b.image) { b.image = row.image; b.imageSource = row.url; }
    b.listings.push({ host: row.host, url: row.url, us: !!row.us, price: row.price, available: row.available, kind: row.kind, venue: !!row.venue, seenAt: row.seenAt });
    if (row.seenAt > b.lastSeen) b.lastSeen = row.seenAt;
    bottles.set(id, b);
  }
  // Bottles from the last build that nobody lists now stay, marked by their last seen date.
  for (const [id, b] of prev) if (!bottles.has(id)) bottles.set(id, { ...b, listings: [] });
  const now = Date.now();
  const out = [...bottles.values()].map((b) => {
    const us = b.listings.filter((l) => l.us);
    const days = (now - Date.parse(b.lastSeen)) / 864e5;
    return {
      ...b,
      inUs: us.length > 0,
      usAvailable: us.some((l) => l.available),
      status: days > STALE_DAYS ? "may_be_discontinued" : b.listings.some((l) => l.available) ? "listed" : "sold_out_everywhere",
      listings: b.listings.sort((a, c) => (c.us - a.us) || (c.available - a.available) || ((a.price ?? 1e9) - (c.price ?? 1e9))),
    };
  });
  return { bottles: out.sort((a, c) => a.producer.localeCompare(c.producer) || a.name.localeCompare(c.name)), unplaced };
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
  const previous = fs.existsSync(prevPath) ? JSON.parse(fs.readFileSync(prevPath, "utf8")).bottles ?? [] : [];
  const { bottles, unplaced } = buildBottles(raw, table, previous);
  const producers = producersOf(bottles);
  const perAgave = {};
  for (const s of table.species) perAgave[s.slug] = { bottles: 0, producers: new Set(), inUs: 0, notInUs: 0 };
  for (const b of bottles) for (const a of b.agaves) {
    perAgave[a] ??= { bottles: 0, producers: new Set(), inUs: 0, notInUs: 0 };
    perAgave[a].bottles++; perAgave[a].producers.add(b.producer); b.inUs ? perAgave[a].inUs++ : perAgave[a].notInUs++;
  }
  const report = {
    builtAt: new Date().toISOString(), rawProducts: raw.length, bottles: bottles.length, producers: producers.length,
    noAgaveNamed: bottles.filter((b) => !b.agaves.length).length,
    perAgave: Object.fromEntries(Object.entries(perAgave).map(([k, v]) => [k, { ...v, producers: v.producers.size }])),
    unplacedCount: unplaced.length, unplaced: unplaced.slice(0, 500),
  };
  fs.mkdirSync(path.join(ROOT, ".bot", "bottles"), { recursive: true });
  fs.writeFileSync(path.join(DATA, "bottles.json"), JSON.stringify({ _about: "Built by scripts/bottles/build.mjs. Not live yet.", builtAt: report.builtAt, bottles }, null, 1));
  fs.writeFileSync(path.join(DATA, "producers.json"), JSON.stringify({ _about: "Built by scripts/bottles/build.mjs.", producers }, null, 1));
  fs.writeFileSync(path.join(ROOT, ".bot", "bottles", "build-report.json"), JSON.stringify(report, null, 1));
  console.log(`${raw.length} products -> ${bottles.length} bottles, ${producers.length} producers, ${unplaced.length} unplaced, ${report.noAgaveNamed} with no agave named.`);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
