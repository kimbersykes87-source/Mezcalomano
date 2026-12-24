// Menu extraction (plan v2, section 4.3). Pure functions, no network.
//
// analyzeMenu() reads menu text and returns proposed claims, never approved ones.
// A match counts toward the non espadin tally only when the line looks like a
// bottle listing (price, volume, ABV, village or producer) or sits under a
// mezcal, agave or destilados heading. Cocktail and marketing mentions are
// kept as "weak" and go to human review, never auto counted.

import { aliasNeedsContext, sortedAliasKeys, AGAVE_CONTEXT_WORDS, BLEND_WORDS, ESPADIN_SLUG } from "./aliases.mjs";
import { capLine, foldAccents, htmlToText, looksImageOnly, toMatchText } from "./text.mjs";

/** Fixed failure reasons (plan section 6). */
export const FAILURE_REASONS = ["blocked", "no_menu_found", "image_only", "no_species", "timeout", "parse_error"];

const BLOCK_PHRASES = /(verify you are (a )?human|just a moment|attention required|access denied|are you a robot|enable javascript and cookies|request blocked|pardon our interruption|checking your browser|captcha|bot detection|unusual traffic)/i;
// A newsletter or contact form's reCAPTCHA notice is not a bot check: it hid every short menu page on BentoBox sites.
const FORM_NOTICE = /^.*(protected by|spam|privacy|terms).*(re|h)captcha.*$|^.*(re|h)captcha.*(privacy|terms|spam).*$|^.*submit button.*captcha.*$/gim;

const COCKTAIL_RE = /\b(cocktail|cocktails|coctel|cocteles|margarita|margaritas|paloma|negroni|old fashioned|mule|spritz|sour|highball|martini|daiquiri|mojito|infused|shaken|stirred|garnish|garnished|syrup|bitters|served with|topped with|rinse|twist on|riff)\b/;
const MARKETING_RE = /\b(we|our|ours|we're|nuestro|nuestra|nuestros|nuestras|welcome|bienvenidos?|since \d{4}|desde \d{4}|passion|journey|story|history|love|experience|discover|come in|visit us)\b/;

const HEADING_AGAVE_RE = /\b(mezcal|mezcales|mescal|agave|agaves|maguey|destilado|destilados|destilados de agave|agave spirits)\b/;
const HEADING_COCKTAIL_RE = /\b(cocktail|cocktails|coctel|cocteles|signature|margarita|margaritas|drinks list|long drinks)\b/;
const HEADING_WORDS_RE = /\b(mezcal|mezcales|agave|destilados?|cocktails?|cocteles?|signature|tequila|whisk(e)?y|beer|cerveza|wine|vino|spirits|bottle list|by the glass|flights?|menu|carta|drinks|bebidas|food|comida|brunch|dinner|lunch|desserts?|postres|sotol|raicilla|bacanora)\b/;

const PRICE_RES = [
  /[$€£]\s?\d/,
  /\d\s?[$€£]/,
  /\b\d{1,4}(?:[.,]\d{1,2})?\s?(?:eur|usd|gbp|euros|dollars)\b/i,
  /(?:\.{2,}|\s[-|·•:]\s|\t|\s{2,})\s*\d{1,3}(?:[.,]\d{1,2})?\s*$/,
  // A short bottle line that simply ends in its price, with no separator ("LOST EXPLORER SALMIANA 44",
  // "Koch Tepeztate Mezcal 9"; London 2026-12-09). Short lines only, so prose with a number is not caught.
  /^(?=.{3,90}$)(?=.*[A-Za-z]{3}).*\s\d{1,3}(?:[.,]\d{2})?\s*$/,
];

// A line that is only a price or a price series ("13 / 52 / 82", "£12.50", "14.50"): many menus print the price
// on the line under the bottle. It is joined onto the line above before matching (London 2026-12-09).
const PRICE_ONLY_LINE_RE = /^(?=.*(?:[.,]\d{1,2}\b|[\/|]|[£$€]|^\s*\d{1,3}\s*$))[\s£$€]*\d{1,4}(?:[.,]\d{1,2})?(?:\s*[\/|-]\s*[£$€]?\d{1,4}(?:[.,]\d{1,2})?)*\s*$/;
export function joinPriceLines(lines) {
  const out = [];
  for (const l of lines) {
    if (out.length && PRICE_ONLY_LINE_RE.test(l)) out[out.length - 1] = `${out[out.length - 1]} | ${l.trim()}`;
    else out.push(l);
  }
  return out;
}
const VOLUME_RE = /\b\d+(?:[.,]\d+)?\s?(?:ml|cl|oz|fl\.?\s?oz|ltr|litro|litros|l)\b/i;
const ABV_RE = /(?:\b\d{2}(?:[.,]\d+)?\s?%|\b\d{2}(?:[.,]\d+)?\s?(?:abv|alc\.?|vol\.?)\b|\babv\b|\balc\/vol\b)/i;
const ORIGIN_RE = /\b(san|santa|santo|santiago|villa|ejutla|matatlan|miahuatlan|sola de vega|tlacolula|yautepec|candelaria|ocotlan|mitla|lachigui|lachiguiri|oaxaca|durango|guerrero|michoacan|puebla|jalisco|zacatecas|san luis potosi|sonora|chihuahua|tamaulipas|veracruz|palenque|productor|producer|maestro mezcalero|mezcalero|destilador|destileria|distillery|distiller|hecho por|made by)\b|\bby\s+[A-Z][a-z]+/;

const FUNCTION_WORDS = new Set(["the", "a", "an", "of", "and", "with", "is", "are", "our", "your", "to", "for", "in", "on", "that", "this",
  "de", "del", "la", "el", "los", "las", "un", "una", "con", "y", "que", "es", "en", "para", "por", "su", "sus", "se", "al", "lo", "todo", "esto"]);

// Botany prose about a plant, not a pour ("common names include alto, bruto and lechuguilla").
const PLANT_PROSE_RE = /\b(common names?|also (known|called)|known as|is called|are called|names include|tend to|can take up to|takes? up to \d+ years|is perhaps|grows? all over|are found|just about everywhere|nomenclature|is approximately|along with the tails|distillates and|sometimes nutty|most (are|popular)|primarily grown|is grown in|are grown in|different agave species|agave species by)\b/;

function functionWordCount(line) {
  return foldAccents(line).split(/[^a-z]+/).filter((w) => FUNCTION_WORDS.has(w)).length;
}

const STOP_AFTER_AGAVE = new Set([
  "horno", "madura", "capon", "capado", "puede", "cadenas", "cocido", "tostado", "crudo", "valles", "trabajado", "pinata", "pinas", "cultivo",
  "de", "del", "la", "el", "y", "and", "spirits", "spirit", "azul", "blue", "nectar", "syrup", "sirope", "distillate",
  "distillates", "silvestre", "silvestres", "cultivado", "sin", "con", "para", "es", "en", "or", "o", "that", "which",
  "from", "with", "plants", "plant", "hearts", "piñas", "pinas", "wild", "cultivated", "roasted", "baked", "based",
]);
const COMMON_NEAR_WORDS = new Set(["mexicana", "mexicanos", "mexicanas", "montanas", "montanes", "verdes", "altos", "altas"]);

function hasAny(text, words) {
  return words.some((w) => text.includes(` ${w} `));
}

function isAllCaps(line) {
  const letters = line.replace(/[^A-Za-zÀ-ÿ]/g, "");
  return letters.length >= 3 && letters === letters.toUpperCase();
}

/** Levenshtein distance with an early cutoff. */
export function editDistance(a, b, max = 3) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

/** Find alias matches in a line. Longest alias wins, overlaps are dropped. */
export function findMatches(line, table, keys = sortedAliasKeys(table)) {
  const text = toMatchText(line);
  const taken = [];
  const found = [];
  for (const key of keys) {
    const entry = table.aliases.get(key);
    let from = 0;
    for (;;) {
      const at = text.indexOf(` ${key} `, from);
      let hit = at, len = key.length;
      if (at < 0) {
        if (aliasNeedsContext(key)) break; // everyday words: no plural leniency
        const plural = [`${key}s`, `${key}es`].find((p) => text.indexOf(` ${p} `, from) >= 0 && !table.aliases.has(p));
        if (!plural) break;
        hit = text.indexOf(` ${plural} `, from);
        len = plural.length;
      }
      const start = hit + 1, end = start + len;
      from = end;
      if (taken.some(([s, e]) => start < e && end > s)) continue;
      taken.push([start, end]);
      found.push({ alias: key, entry, start, needsContext: aliasNeedsContext(key) });
    }
  }
  return found.sort((a, b) => a.start - b.start);
}

function detectFeatures(line) {
  const price = PRICE_RES.some((re) => re.test(line));
  const volume = VOLUME_RE.test(line);
  const abv = ABV_RE.test(line);
  const origin = ORIGIN_RE.test(foldAccents(line).replace(/[^a-z0-9 ]+/g, " ")) || /\bby\s+[A-Z][a-z]+/.test(line);
  return { price, volume, abv, origin, count: [price, volume, abv, origin].filter(Boolean).length };
}

function headingKindOf(heading) {
  const f = foldAccents(heading);
  if (HEADING_COCKTAIL_RE.test(f) && !HEADING_AGAVE_RE.test(f)) return "cocktail";
  // A tequila section is not mezcal evidence (Denver sweep: "Cimarron | 7.00" was a tequila).
  if (/\btequilas?\b/.test(f) && !/\bmezcal(es)?\b|\bmescal\b|\bmaguey\b|\bdestilados?\b/.test(f)) return "tequila";
  if (HEADING_AGAVE_RE.test(f)) return "agave";
  return "other";
}

function classifyHeading(raw, hasAlias) {
  const line = raw.trim();
  if (/^#{1,6}\s+/.test(line)) {
    const text = line.replace(/^#{1,6}\s+/, "").trim();
    // Many menu builders set each bottle as a heading ("# Del Maguey Wild Jabali - 47%"). A heading that names an agave
    // and reads like a product (mezcal word, price or ABV, or a brand separator) is an item, not a section title.
    if (hasAlias && (detectFeatures(text).count > 0 || /\b(mezcal|maguey|agave|destilado)\b/.test(foldAccents(text)) || /\s[-|\u2013\u2014:]{1,2}\s/.test(text))) return null;
    return text;
  }
  if (hasAlias || line.length > 60) return null;
  const f = foldAccents(line);
  const feats = detectFeatures(line);
  if (feats.count > 0) return null;
  if (/:\s*$/.test(line) && line.split(/\s+/).length <= 6) return line.replace(/:\s*$/, "");
  if (isAllCaps(line) && line.split(/\s+/).length <= 6) return line;
  if (HEADING_WORDS_RE.test(f) && line.split(/\s+/).length <= 4 && !/[.!?]$/.test(line)) return line;
  return null;
}

function unknownTermsIn(line, heading, table, ctxOk) {
  if (!ctxOk) return [];
  const out = [];
  const folded = foldAccents(line).replace(/[^a-z0-9 ]+/g, " ");
  const known = new Set(table.aliases.keys());
  for (const m of folded.matchAll(/\b(?:agave|maguey)\s+([a-z]{4,})/g)) {
    const w = m[1];
    if (STOP_AFTER_AGAVE.has(w) || known.has(w) || known.has(`agave ${w}`)) continue;
    if ([...known].some((k) => k.startsWith(`agave ${w}`))) continue;
    out.push({ term: w, kind: "after_agave_word", nearest: null });
  }
  const singles = [...known].filter((k) => !k.includes(" ") && k.length >= 6);
  for (const tok of new Set(folded.split(/\s+/).filter((t) => t.length >= 6))) {
    if (known.has(tok) || COMMON_NEAR_WORDS.has(tok)) continue;
    if ([...known].some((k) => k.includes(" ") && k.split(" ").includes(tok))) continue;
    const max = tok.length >= 9 ? 2 : 1;
    let best = null;
    for (const k of singles) {
      const d = editDistance(tok, k, max);
      if (d <= max && (!best || d < best.d)) best = { k, d };
    }
    if (best && !out.some((o) => o.term === tok)) out.push({ term: tok, kind: "near_alias", nearest: best.k });
  }
  return out.map((o) => ({ ...o, line: capLine(line), heading: heading ? capLine(heading, 120) : null }));
}

/**
 * @param {object} input
 * @param {string} [input.text] plain text (PDF or OCR output) or pre-converted HTML text
 * @param {string} [input.html] raw HTML, converted with htmlToText when text is absent
 * @param {"html"|"pdf"|"ocr"|"owner_file"} [input.format]
 * @param {number} [input.httpStatus]
 * @param {boolean} [input.imageOnly] caller knows the menu is a picture
 * @param {object} table result of buildAliasTable()
 */
// Place names, wine regions, tequila brands and dishes that contain a species word. Removed from a line
// before matching (found in the 29 Nov 2026 bar audit: "Atotonilco El Alto", "Alto Adige", "Castilla-La Mancha").
export const NEGATIVE_PHRASES = [
  /atotonilco\s+el\s+alto/gi, /\blos\s+altos\b/gi, /\baltos\b/gi, /patr[oó]n\s+el\s+alto/gi, /alto\s+adi[gq]e/gi, /puente\s+alto/gi,
  /castilla[\s,-]+la[\s-]+mancha/gi, /castilla\s+y\s+le[oó]n/gi, /castilla,?\s+(spain|esp)\b/gi, /fernando\s+de\s+castilla/gi, /cava\s+castilla/gi,
  /\b(chile|salsa|mole|molito|pozole|ceviche|enchiladas?|tomatillo)\s+verde\b/gi, /vinho\s+verde/gi,
  // "Verde" is a brand word far more often than a species (Amarás Verde and Mezcal Verde are espadín). Keep it only as "maguey verde" or "agave verde".
  /(?<!maguey\s|agave\s)\bverde\b/gi,
  // Brand names and food words seen in the Dallas sweep: Noble Coyote is a brand; chocolate mexicano is a dessert.
  /\bnob(le|ole|el)\s+coyote\b/gi, /\brayo\s+seco\b/gi,
  // El Rayo is a tequila brand, not the Rayo agave (London 2026-12-09).
  /\bel\s+rayo\b/gi,
  /\b(chocolate|caf[eé]|arroz|pan|estilo|plato|sabor|torta|desayuno|queso|caldo|frijoles?|combo|platillo)\s+mexicano\b/gi,
  // 30 Nov audit: El Mexicano is a tequila brand; "barriles" is also a dish name (Barriles Cheeseburger).
  /\bel\s+mexicano\b/gi, /\b(hotel|motel|inn|resort)\s+montana\b/gi, /\bbarril(es)?\b(?=[^|]{0,40}\b(\w*burger|cheese|fries|chips|nachos|wings|tacos?)\b)/gi,
];
// Words that are also brands or everyday words in Spanish and English. They count only when the same line
// says mezcal, agave, maguey or destilado (29 Nov audit: "Alto Reposado" was tequila, "Lucero Verde" unclear).
export const STRICT_LINE_ALIASES = new Set(["alto", "verde", "cimarron"]);
export function stripNegatives(line) {
  return NEGATIVE_PHRASES.reduce((t, re) => t.replace(re, (m) => " ".repeat(m.length)), String(line));
}
// A line about tequila (and not mezcal) never counts toward a mezcal species.
const TEQUILA_LINE_RE = /\btequila\b|\bjalisco\b|\bhighlands?\b|\blowlands?\b/;
const MEZCAL_LINE_RE = /mezcal|maguey|destilado|raicilla|bacanora|sotol|oaxaca|durango|guerrero|puebla|michoacan|san luis|zacatecas|tamaulipas/;

// A name that lacks its own price or agave word ("Dixeebe Pulquero", "Bozal Madrecuishe") still counts when it
// sits inside a list of counted mezcal lines: at least NEIGHBOUR_MIN counted claims from other lines within
// NEIGHBOUR_SPAN lines. Only these two reasons can be lifted; tequila, cocktail, prose and brand rules still hold.
export const NEIGHBOUR_SPAN = 4;
export const NEIGHBOUR_MIN = 2;
const LIFTABLE = new Set(["ambiguous_word_no_context", "no_listing_signal"]);
function promoteByNeighbours(claims, format) {
  if (format === "ocr") return;
  const counted = claims.filter((c) => c.counts);
  for (const c of claims) {
    if (c.counts || c.reasons.length === 0 || !c.reasons.every((r) => LIFTABLE.has(r))) continue;
    const near = new Set(counted.filter((o) => o.line_no !== c.line_no && Math.abs(o.line_no - c.line_no) <= NEIGHBOUR_SPAN).map((o) => o.line_no));
    if (near.size >= NEIGHBOUR_MIN) {
      c.counts = true;
      c.confidence = "normal";
      c.lifted_by = "neighbour_lines";
    }
  }
}

export function analyzeMenu(input, table) {
  const format = input.format || "html";
  const result = {
    status: "ok", failureReason: null, format, lowConfidence: format === "ocr",
    claims: [], espadin: [], unknownTerms: [], mezcalLines: [], distinctNonEspadin: [], counts: {},
  };
  const text = input.text ?? (input.html ? htmlToText(input.html) : "");

  if ([401, 403, 429].includes(input.httpStatus) || (text.length < 2500 && BLOCK_PHRASES.test(text.replace(FORM_NOTICE, "")))) {
    return { ...result, status: "blocked", failureReason: "blocked" };
  }
  const bare = text.replace(/\s+/g, "");
  if (input.imageOnly || (input.html && looksImageOnly(input.html, text)) || (format === "pdf" && bare.length < 40)) {
    return { ...result, status: "image_only", failureReason: "image_only" };
  }
  if (bare.length === 0) return { ...result, status: "parse_error", failureReason: "parse_error" };

  const keys = sortedAliasKeys(table);
  const lines = joinPriceLines(text.split(/\r?\n/).map((l) => l.replace(/^\s*[-*•·]\s+/, "").trim()).filter(Boolean));
  let heading = null, headingKind = "other";
  let sawMezcalWord = false;
  const seen = new Set();
  const unknown = new Map();

  let lineNo = -1;
  for (const line of lines) {
    lineNo += 1;
    const folded = foldAccents(line);
    const matchText = toMatchText(line);
    if (HEADING_AGAVE_RE.test(folded)) sawMezcalWord = true;
    const matches = findMatches(stripNegatives(line), table, keys);

    const h = classifyHeading(line, matches.length > 0);
    if (h) { heading = h; headingKind = headingKindOf(h); continue; }

    const feats = detectFeatures(line);
    const agaveHeading = headingKind === "agave";
    const lineHasAgaveWord = hasAny(matchText, AGAVE_CONTEXT_WORDS);
    // Everyday words (alto, verde...) need an agave word on the line itself, or a bottle signal under an agave heading.
    const ctxOk = lineHasAgaveWord || (agaveHeading && feats.count > 0);

    for (const u of unknownTermsIn(line, heading, table, lineHasAgaveWord || agaveHeading || feats.count > 0)) {
      const prev = unknown.get(u.term);
      if (prev) prev.seen += 1; else unknown.set(u.term, { ...u, seen: 1 });
    }
    if (matches.length === 0) continue;

    // An ingredient list ("banhez, jabali, rum, lime, sugar") is a cocktail even without the word.
    const mixers = (folded.match(/\b(lime|sugar|juice|soda|tonic|rum|gin|vodka|vermouth|liqueur|aperol|campari|chartreuse|amaro|cointreau|agave nectar|egg white)\b/g) || []).length;
    const isCocktail = headingKind === "cocktail" || COCKTAIL_RE.test(folded) || mixers >= 2;
    const words = line.split(/\s+/).length;
    const fnWords = functionWordCount(line);
    const sentence = /[.!?]$/.test(line);
    const proseLike = line.length > 220 || words >= 28 || MARKETING_RE.test(folded)
      || (feats.count === 0 && (fnWords >= 3 || (fnWords >= 2 && sentence)))
      // A sentence that only names a region is still prose: an origin alone is not a bottle signal.
      || (!feats.price && !feats.abv && !feats.volume && fnWords >= 5)
      || PLANT_PROSE_RE.test(folded);
    // Botany or brand-story sentences stay prose even when they quote percentages.
    const plantProse = PLANT_PROSE_RE.test(folded);
    const isBlend = hasAny(matchText, BLEND_WORDS);
    const listingBase = !isCocktail && (feats.count >= 1 || agaveHeading) && !(proseLike && feats.count < 2);
    const distinctOnLine = new Set(matches.map((m) => m.entry.id)).size;
    const listLike = distinctOnLine > 3 && !isBlend;

    result.mezcalLines.push({ line: capLine(line), heading: heading ? capLine(heading, 120) : null });

    for (const m of matches) {
      const e = m.entry;
      const reasons = [];
      let confidence;
      if (isCocktail) reasons.push("cocktail_mention");
      if ((proseLike && feats.count < 2) || plantProse) reasons.push("marketing_or_prose");
      if (!listingBase && !isCocktail && !proseLike) reasons.push("no_listing_signal");
      if (m.needsContext && !ctxOk) reasons.push("ambiguous_word_no_context");
      if (listLike) reasons.push("multi_species_line");
      if (TEQUILA_LINE_RE.test(folded) && !MEZCAL_LINE_RE.test(folded)) reasons.push("tequila_line");
      if (headingKind === "tequila" && !MEZCAL_LINE_RE.test(folded)) reasons.push("tequila_section");
      if (e.slug === "weber_azul" && (!/mezcal|maguey|destilado/.test(folded) || line.length > 120)) reasons.push("weber_azul_without_mezcal_listing");
      if (STRICT_LINE_ALIASES.has(m.alias) && !/mezcal|agave|maguey|destilado/.test(folded)) reasons.push("strict_word_needs_mezcal_on_line");
      // A page title or venue name ("Cuishe Cocina Mexicana | Mexican Restaurant") is not a pour.
      if (/\b(restaurant|restaurante|cocina|kitchen|taquer[ia]a|cantina|grill)\b/.test(folded) && !feats.price && !feats.abv) reasons.push("venue_name_or_title");
      // "Maguey verde (salmiana)" is one plant, not two.
      if (e.slug === "verde" && /salmiana/.test(folded)) reasons.push("verde_is_salmiana_here");

      if (reasons.length > 0) confidence = "weak";
      else confidence = feats.count >= 2 ? "strong" : "normal";
      if (format === "ocr") { reasons.push("ocr_low_confidence"); confidence = "low_ocr"; }

      const base = {
        line_text: capLine(line),
        heading: heading ? capLine(heading, 120) : null,
        matched_alias: m.alias,
        features: { price: feats.price, volume: feats.volume, abv: feats.abv, origin: feats.origin },
        blend: isBlend,
        reasons,
        line_no: lineNo,
      };
      const isEspadin = e.type === "species" && e.slug === ESPADIN_SLUG;
      if (isEspadin) {
        result.espadin.push({ ...base, species_slug: ESPADIN_SLUG, confidence });
        continue;
      }
      const key = e.type === "group" ? e.group : e.slug;
      const dedupe = `${key}|${base.line_text}`;
      if (seen.has(dedupe)) continue;
      seen.add(dedupe);
      result.claims.push({
        kind: "species_listed",
        species_slug: e.type === "species" ? e.slug : null,
        species_group: e.type === "group" ? e.group : null,
        species_name: e.label,
        in_deck: e.deck !== false,
        angustifolia_variant: Boolean(e.angustifoliaVariant),
        confidence,
        counts: (confidence === "strong" || confidence === "normal") && format !== "ocr",
        ...base,
      });
    }
  }

  promoteByNeighbours(result.claims, format);
  result.distinctNonEspadin = countDistinct(result.claims);
  result.unknownTerms = [...unknown.values()];
  result.mezcalLines = result.mezcalLines.slice(0, 60);
  result.counts = {
    lines: lines.length,
    claims: result.claims.length,
    counted_claims: result.claims.filter((c) => c.counts).length,
    weak_claims: result.claims.filter((c) => c.confidence === "weak").length,
    espadin_mentions: result.espadin.length,
    distinct_non_espadin: result.distinctNonEspadin.length,
    unknown_terms: result.unknownTerms.length,
  };
  if (!sawMezcalWord && result.claims.length === 0 && result.espadin.length === 0) {
    return { ...result, status: "no_menu_found", failureReason: "no_menu_found" };
  }
  if (result.distinctNonEspadin.length === 0) result.failureReason = "no_species";
  return result;
}

/** Distinct species with at least one counted claim. A bare shared name (karwinskii, agave americana) is
 *  never a species, so it never counts (DECISIONS 2026-12-05). */
export function countDistinct(claims) {
  const set = new Set();
  for (const c of claims) if (c.counts && (c.species_slug || !String(c.species_group ?? "").endsWith("_group"))) set.add(c.species_slug || c.species_group);
  return [...set];
}

/** Badge from section 4.2: "Species listed" for 2 to 4 distinct species, "Deep list" for 5 or more. */
export function badgeFor(distinctCount) {
  if (distinctCount >= 5) return "Deep list";
  if (distinctCount >= 2) return "Species listed";
  return null;
}
