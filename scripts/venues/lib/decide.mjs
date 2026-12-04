// Phase 1 decision for one venue (automation handoff 4 Dec 2026, section 4.2). Pure function.
// Wraps decideVenue (autopublish.mjs) with the confidence score and the extra review-sheet checks, and maps
// everything to the four venue_decisions values:
//   publish  passes the rule and scores AUTO_MIN or more
//   queue    a human should look: one agave, weak or cocktail-only lines, OCR only, one bottle only, shared
//            website, grey zone score, or (set by the runner) the sudden jump hold
//   hold     not enough evidence yet and nothing for a human to judge (no agaves, no website, pin not checked)
//   hide     take down: licence not active, closure signal, open report, agaves gone twice, evidence expired
// Nothing here writes anything. In Phase 1 the runner stores these as dry-run rows only.

import { decideVenue } from "./autopublish.mjs";
import { scoreVenue, AUTO_MIN } from "./score.mjs";
import { missesInARow } from "./recheck.mjs";

export const EVIDENCE_CAP = 8;
export const JUMP_HOLD = 50;

/** Slugs of deck species that are angustifolia relatives (they never count toward the 2-agave rule). */
export function angustifoliaSlugs(aliasTable) {
  const out = new Set();
  for (const v of aliasTable?.aliases?.values?.() ?? []) {
    for (const e of Array.isArray(v) ? v : [v]) if (e && e.angustifoliaVariant && e.slug) out.add(e.slug);
  }
  return out;
}

// The five karwinskii names count as separate agaves (DECISIONS 2026-12-04). Extraction stores them all as
// cuishe_group, so the name the line used picks the deck species. Madrecuixe is matched (and removed) before
// Cuishe so "madre cuixe" is not also read as Cuishe.
const KARWINSKII_FORMS = [
  ["madrecuixe", /madre\s*-?\s*cui(x|sh)es?/gi],
  ["bicuixe", /bicui(x|sh)es?/gi],
  ["tobaziche", /toba(z|s)iches?/gi],
  ["barril", /\bbarril(es)?\b/gi],
  ["cuishe", /\bcui(x|sh)es?\b/gi],
];

/** Deck species slugs a line names for the karwinskii group, in a fixed order; empty when it names none. */
export function karwinskiiForms(text) {
  let t = (text ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "");
  const out = [];
  for (const [slug, re] of KARWINSKII_FORMS) {
    if (t.match(re)) { out.push(slug); t = t.replace(re, " "); }
  }
  return out;
}

/** Split cuishe_group claims into the forms their line names. A bare "karwinskii" line stays the group,
 *  unless the venue also names a form, so the group never adds a second agave on its own. */
function splitKarwinskii(claims) {
  const out = [];
  for (const c of claims) {
    if (c.species_group !== "cuishe_group" || c.species_slug) { out.push(c); continue; }
    const forms = karwinskiiForms(c.line_text || c.heading);
    if (!forms.length) { out.push(c); continue; }
    for (const slug of forms) out.push({ ...c, species_slug: slug, species_group: null });
  }
  const named = out.some((c) => KARWINSKII_FORMS.some(([s]) => s === c.species_slug));
  return named ? out.filter((c) => c.species_group !== "cuishe_group" || c.species_slug) : out;
}

/**
 * Turn database claim rows into the shape decideVenue expects.
 * rows: venue_claims joined to their snapshot: { species_slug, species_group, line_text, heading, confidence, state, source_kind,
 *        snapshot: { fetched_at, format, url } }
 */
export function normalizeClaims(rows, variantSlugs = new Set(), now = new Date()) {
  // Claims a re-check found gone carry expires_at (recheck.mjs); like rejected ones they no longer count.
  return splitKarwinskii(rows
    .filter((r) => r.state !== "rejected" && r.kind !== "rejected" && !(r.expires_at && new Date(r.expires_at) <= now)))
    .map((r) => {
      const format = r.snapshot?.format ?? null;
      const ocr = format === "ocr" || r.confidence === "low_ocr";
      return {
        claim_id: r.id ?? null,
        state: r.state ?? null,
        species_slug: r.species_slug ?? null,
        species_group: r.species_group ?? null,
        line_text: r.line_text ?? null,
        heading: r.heading ?? null,
        confidence: r.confidence ?? null,
        url: r.snapshot?.url ?? null,
        observed_at: r.snapshot?.fetched_at ?? r.reviewed_at ?? null,
        ocr,
        angustifolia_variant: Boolean(r.species_slug && variantSlugs.has(r.species_slug)),
        counts: !ocr && (r.confidence === "strong" || r.confidence === "normal"),
      };
    });
}

/**
 * @param {object} input
 * @param {object} input.venue venues row
 * @param {Array}  input.claims normalized claims (normalizeClaims)
 * @param {boolean} [input.sharedWebsite] the website domain is used by venues in more than one state
 * @param {boolean} [input.chainSite] that shared domain belongs to a chain (chainDomains): each location then passes on
 *        its own pin and address, and the shared website is no reason to queue (DECISIONS 2026-12-04)
 * @param {Array}  [input.openReports]
 * @param {number} [input.consecutiveMisses]
 * @param {string[]} [input.pausedTypes]
 */
export function classifyVenue({ venue, claims, sharedWebsite: sharedDomain = false, chainSite = false, openReports = [], consecutiveMisses, pausedTypes = [] }, now = new Date()) {
  const sharedWebsite = sharedDomain && !chainSite;
  // The pin counts as checked when a person or the geocode stage verified it, or when a state licence list
  // placed the venue (licence tier needs the licence address within 100 m of the venue).
  const pinChecked = Boolean(venue.pin_verified_at) || venue.verification_tier === "licence";
  // geocode_check.mjs records a pin more than 100 m from its address as a "pin_mismatch" entry in closed_signals.
  // That is a pin to fix on the review page, not a closure, so it queues instead of hiding.
  const signals = Array.isArray(venue.closed_signals) ? venue.closed_signals.filter((s) => !s.resolved) : [];
  const pinMismatch = signals.some((s) => s.type === "pin_mismatch");
  // agaves_missing entries come from re-checks (recheck.mjs): two in a row hide as species_gone_twice, not as a closure.
  const closures = signals.filter((s) => s.type !== "pin_mismatch" && s.type !== "agaves_missing");
  const misses = consecutiveMisses ?? missesInARow(venue.closed_signals);
  const closureSignal = closures.length > 0;
  const base = decideVenue({
    venue: { ...venue, closed_signals: closures, pin_distance_m: pinChecked && !pinMismatch ? 0 : null },
    claims, openReports, consecutiveMisses: misses, pausedTypes,
  }, now);

  const maxAgeOk = (c) => base.distinct.includes(c.species_slug || c.species_group);
  const counted = claims.filter((c) => c.counts && !c.angustifolia_variant && maxAgeOk(c));
  const { score, parts } = scoreVenue({
    claims: counted, tier: venue.verification_tier ?? null, pinChecked, sharedWebsite,
    openReports: openReports.length, closureSignal,
  }, now);

  const allNamed = new Set(claims.filter((c) => !c.angustifolia_variant).map((c) => c.species_slug || c.species_group));
  const countedDistinct = base.distinct.length;
  const reasons = [...base.reasons];
  let decision;

  if (base.decision === "hide") {
    decision = "hide";
  } else if (base.decision === "publish") {
    if (sharedWebsite) { decision = "queue"; reasons.push("shared_website"); }
    else if (score < AUTO_MIN) { decision = "queue"; reasons.push("grey_zone_score"); }
    else decision = "publish";
  } else {
    // Hold reasons a person can settle go to the review sheet; the rest wait for more evidence.
    const queue = [];
    if (pinMismatch && countedDistinct >= 2) queue.push("pin_mismatch");
    if (reasons.includes("single_product_only")) queue.push("single_product_only");
    if (countedDistinct === 1) queue.push("one_agave");
    if (countedDistinct < 2 && allNamed.size >= 2) {
      if (claims.some((c) => c.ocr)) queue.push("ocr_only");
      if (claims.some((c) => c.confidence === "weak")) queue.push("weak_or_cocktail_lines");
    }
    if (sharedWebsite) queue.push("shared_website");
    reasons.push(...queue.filter((r) => !reasons.includes(r)));
    decision = queue.length ? "queue" : "hold";
  }

  const evidence = claims
    .filter((c) => !c.angustifolia_variant)
    .sort((a, b) => Number(b.counts) - Number(a.counts))
    .slice(0, EVIDENCE_CAP)
    .map((c) => ({ line: c.line_text, heading: c.heading, url: c.url, species: c.species_slug || c.species_group, counts: c.counts }));

  return {
    decision,
    reasons,
    score,
    parts,
    agaves: [...base.distinct].sort(),
    evidence,
    evidence_url: evidence.find((e) => e.url)?.url ?? null,
    pin_checked: pinChecked,
    queue_reason: decision === "queue" ? reasons.filter((r) => QUEUE_REASONS.has(r)).join(",") || reasons.join(",") : null,
  };
}

export const QUEUE_REASONS = new Set([
  "pin_mismatch", "single_product_only", "one_agave", "ocr_only", "weak_or_cocktail_lines", "shared_website", "grey_zone_score", "jump_hold",
]);

/**
 * Sudden jump hold: when one run would publish more than JUMP_HOLD venues that are not published yet,
 * all of them wait for a human. Mutates and returns the results.
 * results: [{ venue, result }]
 */
export function applyJumpHold(results, limit = JUMP_HOLD) {
  const fresh = results.filter((r) => r.result.decision === "publish" && r.venue.status !== "published");
  if (fresh.length <= limit) return { held: 0, results };
  for (const r of fresh) {
    r.result.decision = "queue";
    r.result.reasons = [...r.result.reasons, "jump_hold"];
    r.result.queue_reason = "jump_hold";
  }
  return { held: fresh.length, results };
}

export const CHAIN_MIN_LOCATIONS = 4;

/** Shared domains that belong to a chain: used across states by 4 or more locations (DECISIONS 2026-11-15, 4+ is a chain). */
export function chainDomains(venues, min = CHAIN_MIN_LOCATIONS) {
  const shared = sharedDomains(venues);
  const count = new Map();
  for (const v of venues) if (v.website_domain && shared.has(v.website_domain)) count.set(v.website_domain, (count.get(v.website_domain) ?? 0) + 1);
  return new Set([...count].filter(([, n]) => n >= min).map(([d]) => d));
}

/** Domains used by venues in more than one state (or region). Aggregator domains are handled at staging. */
export function sharedDomains(venues) {
  const regions = new Map();
  for (const v of venues) {
    if (!v.website_domain) continue;
    if (!regions.has(v.website_domain)) regions.set(v.website_domain, new Set());
    regions.get(v.website_domain).add(v.region ?? "?");
  }
  return new Set([...regions].filter(([, s]) => s.size > 1).map(([d]) => d));
}

/**
 * A place Kimber approved or rejected stays settled: the nightly run adds no new review row for it unless something
 * material changed since that review. Material means: it now would hide (a hard signal) when it did not before, it
 * has a reason it did not have when reviewed, or it lost agaves. A better score, more agaves or the same reasons
 * never send it back. Rows that are not for review (publish, hold) never need settling.
 * review: the latest approved or rejected venue_decisions row { decision, reasons, agaves }; result: classifyVenue output.
 */
export function settledByReview(review, result) {
  if (!review) return false;
  if (result.decision !== "queue" && result.decision !== "hide") return false;
  if (result.decision === "hide" && review.decision !== "hide") return false;
  const before = new Set(review.reasons ?? []);
  if ((result.reasons ?? []).some((r) => !before.has(r))) return false;
  if ((result.agaves ?? []).length < (review.agaves ?? []).length) return false;
  return true;
}

/**
 * Phase 2 publish step (DECISIONS 2026-12-04): what tonight's decisions do to the site.
 *   publish   a candidate or in-review place that passes goes live
 *   put_back  a place the nightly run hid earlier that passes again goes back live
 *   hide      a live place with a hard signal comes off (unless Kimber approved it with the same signals)
 * Live places that only queue or hold stay live until Kimber rejects them. Places a person rejected are never
 * touched (the runner does not score them). Settled rows (settledByReview) never act.
 * results: [{ venue, result, settled }]; lastApplied: Map venue_id -> decision of the last applied nightly row.
 */
export function planApply(results, lastApplied = new Map()) {
  const plan = { publish: [], put_back: [], hide: [] };
  for (const r of results) {
    if (r.settled) continue;
    const { status } = r.venue;
    const d = r.result.decision;
    if (d === "publish" && (status === "candidate" || status === "in_review")) plan.publish.push(r);
    else if (d === "publish" && status === "hidden" && lastApplied.get(r.venue.id) === "hide") plan.put_back.push(r);
    else if (d === "hide" && status === "published") plan.hide.push(r);
  }
  return plan;
}

/** Proposed claims that counted toward a published place: the publish step approves them so the site shows them. */
export function claimsToApprove(claims) {
  return [...new Set(claims.filter((c) => c.counts && !c.angustifolia_variant && c.state === "proposed" && c.claim_id).map((c) => c.claim_id))];
}
