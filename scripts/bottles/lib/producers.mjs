// Producer lexicon and bottle clustering for scripts/bottles/build.mjs (8 Dec 2026).
//
// Shops put all sorts in the vendor field: the producer, the shop's own name, the distributor (Winebow,
// Skurnik, RNDC) or nothing. So the producer comes from a lexicon of names we trust:
//   - producer-config.json (hosts and hand set spellings),
//   - Mezcalistas brand slugs,
//   - the producers column of the species CSV,
//   - vendors that two or more shops agree on, or that a shop with many different vendors uses.
// Spellings that differ only by "Mezcal", accents or case ("Mezcal Amarás", "AMARAS") fold to one name.

import { findMatches } from "../../venues/lib/extract.mjs";
import { foldAccents } from "../../venues/lib/text.mjs";

export const fold = (s) => foldAccents(String(s ?? "")).replace(/[^a-z0-9]+/g, " ").trim();
/** The name without "mezcal", "spirits" and the like, used to merge spellings. */
export const bare = (s) => ` ${fold(s)} `.replace(/ (mezcal|mezcales|mescal|spirits|destilados?|tequila|bacanora|raicilla|sotol|co|company)(?= )/g, " ")
  .replace(/\s+/g, " ").trim().replace(/^(los|las|el|la|the) (?=\S{3})/, "");

// Distributors, importers and shop software that turn up as vendors.
const DISTRIBUTOR_RE = /\b(distribut\w*|imports?|importers?|merchants?|beverages?|wines?|selections?|selection|market|llc|inc|corp|brewing|warehouse|store|shop|liquors?|tobacco|sgws|rndc|jvs|mhw|winebow|skurnik|breakthru|fedway|opici|southern|youngs|bowler|airgoods|faire|vintus|empire|golden brands|estate brands|blueprint brands|park street|pacific edge|t edward|ms walker|pm spirits|coolvines|monsieur touton|jenny francois|zev rovine|kermit lynch|massale)\b/;
// Words that are never a producer on their own.
const GENERIC = new Set(("mezcal mezcales mescal tequila sotol raicilla bacanora agave agaves maguey spirits spirit producer the de del la el " +
  "los las y and classic default vendor unknown not specified my liquor wine oaxaca mexico mexican artesanal ancestral joven reposado " +
  "anejo blanco cristalino destilado destilados ensamble pechuga silvestre organic organico tradicional casa don dona san santa " +
  "new york cocktail executive premium gift set artisanal reserva original").split(" "));

const onlyGeneric = (f) => f.split(" ").every((w) => GENERIC.has(w) || /^\d+$/.test(w) && w.length < 3);

/** True when the name is only agave names and filler, e.g. "Madre Cuishe" or "Tobala". */
function isAgaveName(f, table) {
  let t = ` ${f} `;
  for (const m of findMatches(t, table)) t = t.replace(` ${m.alias} `, " ");
  return onlyGeneric(t.trim() || "mezcal");
}

/** Edit distance of at most one (a dropped, added or swapped letter). */
function near(a, b) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return a.slice(i + 1) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i) || a.slice(i) === b.slice(i + 1);
}

const titleCase = (s) => s.replace(/\b([a-z])/g, (c) => c.toUpperCase()).replace(/\b(De|Del|La|El|Los|Las|Y)\b/g, (w, _x, i) => (i === 0 ? w : w.toLowerCase()));

/**
 * @returns {{ match(title): string|null, vendor(name): string|null, canonical(name): string, size: number }}
 */
export function buildLexicon({ raw, table, config, mezcalistasSlugs = [], csvProducers = [] }) {
  const aliasCanon = new Map(); // bare -> canonical from config
  const put = (name, canon) => { const b = bare(name); if (b) aliasCanon.set(b, canon); };
  for (const [canon, list] of Object.entries(config.aliases ?? {})) { put(canon, canon); for (const a of list) put(a, canon); }
  for (const n of Object.values(config.hostProducer ?? {})) if (!aliasCanon.has(bare(n))) put(n, n);
  const notProducers = new Set((config.notProducers ?? []).map(bare));

  // Count spellings so the display name is the one most shops use.
  const spellings = new Map(); // bare -> Map(spelling -> count)
  const note = (name, weight = 1) => {
    const b = bare(name);
    if (!b) return;
    const m = spellings.get(b) ?? new Map();
    m.set(name, (m.get(name) ?? 0) + weight);
    spellings.set(b, m);
  };

  const ok = (name) => {
    const b = bare(name);
    return b.length >= 3 && !onlyGeneric(b) && !notProducers.has(b) && !DISTRIBUTOR_RE.test(fold(name)) && !isAgaveName(b, table);
  };

  const members = new Set();
  const curatedBare = new Set();
  // Hand set names are trusted as they are ("Del Maguey" is all filler words to the checks below).
  for (const b of aliasCanon.keys()) if (b.length >= 3 && !notProducers.has(b)) members.add(b);
  for (const s of mezcalistasSlugs) { const n = titleCase(s.replace(/-/g, " ")); if (ok(n)) { members.add(bare(n)); curatedBare.add(bare(n)); note(n, 0.5); } }
  for (const n of csvProducers) if (ok(n)) { members.add(bare(n)); curatedBare.add(bare(n)); note(n, 1); }

  // Vendors: trusted when two shops agree, or when the shop lists many different vendors (so it is not its own name).
  const hostsOf = new Map(), vendorsOfHost = new Map();
  for (const r of raw) {
    const v = String(r.vendor ?? "").trim();
    if (!v) continue;
    const b = bare(v);
    (hostsOf.get(b) ?? hostsOf.set(b, new Set()).get(b)).add(r.host);
    (vendorsOfHost.get(r.host) ?? vendorsOfHost.set(r.host, new Set()).get(r.host)).add(b);
  }
  for (const r of raw) {
    const v = String(r.vendor ?? "").trim();
    if (!v || !ok(v)) continue;
    const b = bare(v);
    if (fold(r.host).includes(b.replace(/ /g, ""))) continue; // the shop's own name
    if ((hostsOf.get(b)?.size ?? 0) >= 2 || (vendorsOfHost.get(r.host)?.size ?? 0) >= 10) { members.add(b); if (v !== v.toUpperCase()) note(v); }
  }

  // One shop's spelling of a name several shops (or we) already agree on folds into it: "Derrumbes Durango",
  // "Ojode Tigre", "Amras". Strong names are hand set, on Mezcalistas, in our CSV, or used by two or more shops.
  const strong = new Set([...members].filter((b) => aliasCanon.has(b) || (hostsOf.get(b)?.size ?? 0) >= 2 || curatedBare.has(b)));
  const strongList = [...strong].sort((a, c) => c.length - a.length);
  const squash = new Map(strongList.map((b) => [b.replace(/ /g, ""), b]));
  const foldInto = new Map();
  for (const b of members) {
    if (strong.has(b)) continue;
    const same = squash.get(b.replace(/ /g, ""));
    const base = same ?? strongList.find((x) => x.length >= 5 && b.startsWith(`${x} `)) ?? (b.length >= 6 ? strongList.find((x) => Math.abs(x.length - b.length) <= 1 && near(x, b)) : null);
    if (base) foldInto.set(b, base);
  }
  const canonOf = new Map();
  for (const b of members) {
    if (foldInto.has(b)) continue;
    if (aliasCanon.has(b)) { canonOf.set(b, aliasCanon.get(b)); continue; }
    const sp = [...(spellings.get(b) ?? new Map()).entries()].sort((x, y) => y[1] - x[1]);
    let name = sp.length ? sp[0][0] : titleCase(b);
    name = name.replace(/^\s*mezcal(es)?\s+(?!de\b)/i, "").replace(/\s+mezcal\s*$/i, "").trim() || name;
    canonOf.set(b, name);
  }
  for (const [b, base] of foldInto) canonOf.set(b, canonOf.get(base));
  // Longest first so "Mezcal de Leyendas" beats "Leyendas" and "Los Siete Misterios" beats "Siete".
  const keys = [...canonOf.keys()].sort((a, c) => c.length - a.length);

  return {
    size: canonOf.size,
    /** The longest trusted producer name in a title, or null. */
    match(title, { atStart = false } = {}) {
      const t = ` ${bare(title)} `;
      for (const k of keys) if (atStart ? t.startsWith(` ${k} `) : t.includes(` ${k} `)) return canonOf.get(k);
      return null;
    },
    /** The vendor as a trusted producer name, or null. */
    vendor(name) {
      const b = bare(name);
      return canonOf.get(b) ?? null;
    },
    /**
     * Last resort for mezcal titles: the words before the first filler or agave word ("Hechizo Anejo Mezcal"
     * gives "Hechizo"). Marked as a guess so the review list shows it.
     */
    guess(title) {
      const f = fold(title);
      if (!/\b(mezcal|mezcales|mescal|raicilla|bacanora|destilado de agave|agave spirit)\b/.test(f)) return null;
      const words = f.replace(/^(mezcal(es)?|mescal) /, "").split(" ");
      const head = [];
      for (const w of words) {
        if (GENERIC.has(w) && head.length) break;
        if (GENERIC.has(w) || isAgaveName(w, table) || /^(extra|year|years|ano|anos|\d+ml|\d+)$/.test(w) && !head.length) break;
        if (isAgaveName(w, table)) break;
        head.push(w);
        if (head.length === 3) break;
      }
      const n = head.join(" ");
      return n.length >= 3 && /^[a-z]/.test(n) && !DISTRIBUTOR_RE.test(n) ? titleCase(n) : null;
    },
    canonical(name) { return canonOf.get(bare(name)) ?? aliasCanon.get(bare(name)) ?? String(name).trim(); },
    names: () => [...new Set(canonOf.values())],
  };
}

/**
 * Group one producer's rows for one agave set into bottles. Rows whose words are a subset of another
 * variant's words, or that share more than half their words (Jaccard), join the variant most shops list.
 * A variant that adds words to a seed joins it only when every added word is weak (common to many producers).
 * @param {{words: string[]}[]} items
 * @returns {number[]} cluster index per item
 */
export function clusterExpressions(items, weak = new Set()) {
  const variants = new Map();
  items.forEach((it, i) => {
    const key = [...new Set(it.words)].sort().join(" ");
    const v = variants.get(key) ?? { key, set: new Set(it.words), members: [] };
    v.members.push(i);
    variants.set(key, v);
  });
  // Seeds: most listed first, then the shortest (least decorated) title.
  const order = [...variants.values()].sort((a, c) => c.members.length - a.members.length || a.set.size - c.set.size || a.key.localeCompare(c.key));
  const clusters = [];
  const out = new Array(items.length);
  for (const v of order) {
    let best = null, bestScore = 0;
    for (const c of clusters) {
      const inter = [...v.set].filter((w) => c.set.has(w)).length;
      const union = new Set([...v.set, ...c.set]).size || 1;
      // v adds nothing to the seed, or only weak words ("clasico", "organic") that many producers use.
      const subset = inter === v.set.size || (inter === c.set.size && [...v.set].every((w) => c.set.has(w) || weak.has(w)));
      const jac = inter / union;
      const score = subset ? 1 + jac : jac > 0.5 ? jac : 0;
      if (score > bestScore) { best = c; bestScore = score; }
    }
    if (!best) { best = { set: new Set(v.set), seed: v.key, size: 0 }; clusters.push(best); }
    best.size += v.members.length;
    for (const i of v.members) out[i] = clusters.indexOf(best);
  }
  return { assignment: out, seeds: clusters.map((c) => c.seed) };
}
