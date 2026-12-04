// Confidence score per venue (automation handoff 4 Dec 2026, section 5 item 3). Pure function, internal only:
// the score is never shown on the site. It decides auto-publish versus the review sheet.
//
//   agaves     up to 48  distinct counted non-espadín agaves (1: 10, 2: 30, 3: 36, 4: 42, 5 or more: 48)
//   lines      up to 24  distinct counted lines (1: 6, 2 or 3: 14, 4 or more: 20), plus 4 if any line is "strong"
//   tier       up to 15  licence 15, website only 6
//   freshness  up to 13  newest counted evidence within 60 days 13, 180 days 9, 365 days 4
//   penalties             open report or closure signal 40 each, shared website 15, pin not checked 10
//
// Publishing needs the rule in autopublish.mjs to pass AND a score of at least AUTO_MIN. A passing venue
// under AUTO_MIN is in the grey zone and goes to the review sheet.

export const AUTO_MIN = 60;
const DAY = 86400000;

const AGAVE_POINTS = [0, 10, 30, 36, 42, 48];

export function agavePoints(distinct) {
  return AGAVE_POINTS[Math.min(distinct, AGAVE_POINTS.length - 1)];
}

export function linePoints(distinctLines, anyStrong) {
  const base = distinctLines >= 4 ? 20 : distinctLines >= 2 ? 14 : distinctLines === 1 ? 6 : 0;
  return base + (anyStrong && distinctLines > 0 ? 4 : 0);
}

export function freshnessPoints(newestIso, now = new Date()) {
  if (!newestIso) return 0;
  const age = (now - new Date(newestIso)) / DAY;
  if (!Number.isFinite(age)) return 0;
  if (age <= 60) return 13;
  if (age <= 180) return 9;
  if (age <= 365) return 4;
  return 0;
}

/**
 * @param {object} input
 * @param {Array}  input.claims counted claims only: [{ species_slug, species_group, line_text, confidence, observed_at }]
 * @param {string} input.tier "licence" | "website_only" | null
 * @param {boolean} [input.pinChecked]
 * @param {boolean} [input.sharedWebsite]
 * @param {number} [input.openReports]
 * @param {boolean} [input.closureSignal]
 * @returns {{ score: number, parts: object }}
 */
export function scoreVenue({ claims, tier, pinChecked = false, sharedWebsite = false, openReports = 0, closureSignal = false }, now = new Date()) {
  const distinct = new Set(claims.map((c) => c.species_slug || c.species_group)).size;
  const lines = new Set(claims.map((c) => c.line_text ?? `${c.species_slug || c.species_group}|${c.observed_at}`)).size;
  const anyStrong = claims.some((c) => c.confidence === "strong");
  const newest = claims.map((c) => c.observed_at).filter(Boolean).sort().pop() ?? null;
  const parts = {
    agaves: agavePoints(distinct),
    lines: linePoints(lines, anyStrong),
    tier: tier === "licence" ? 15 : tier === "website_only" ? 6 : 0,
    freshness: freshnessPoints(newest, now),
    penalties: -((openReports > 0 ? 40 : 0) + (closureSignal ? 40 : 0) + (sharedWebsite ? 15 : 0) + (pinChecked ? 0 : 10)),
  };
  const raw = parts.agaves + parts.lines + parts.tier + parts.freshness + parts.penalties;
  return { score: Math.max(0, Math.min(100, raw)), parts };
}
