// Weekly audit sampler and auto-publish pause rule (plan v3, section 6). Pure functions.
// 20 random published venues a week, spread across venue types, plus every venue flagged needs_audit.
// Two audit misses in a rolling month pause auto-publish for that venue type.

export const AUDIT_SIZE = 20;
export const PAUSE_AFTER_MISSES = 2;
export const WINDOW_DAYS = 30;

/** Deterministic PRNG so a sample can be reproduced from its seed. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Sample n venues, round robin across venue types; flagged venues are always included first. */
export function pickAudit(venues, { n = AUDIT_SIZE, seed = 1 } = {}) {
  const rand = mulberry32(seed);
  const flagged = venues.filter((v) => v.needs_audit);
  const rest = venues.filter((v) => !v.needs_audit);
  const buckets = new Map();
  for (const v of rest) {
    if (!buckets.has(v.venue_type)) buckets.set(v.venue_type, []);
    buckets.get(v.venue_type).push(v);
  }
  for (const list of buckets.values()) list.sort(() => rand() - 0.5);
  const picked = [...flagged];
  const lists = [...buckets.values()];
  let i = 0;
  while (picked.length < n && lists.some((l) => l.length)) {
    const l = lists[i % lists.length];
    if (l.length) picked.push(l.pop());
    i++;
  }
  return picked.slice(0, Math.max(n, flagged.length));
}

/** audits: [{ venue_type, result: "ok"|"miss", at: ISO date }]. Returns venue types whose auto-publish is paused. */
export function pausedTypes(audits, today = new Date().toISOString().slice(0, 10)) {
  const cutoff = new Date(Date.parse(today) - WINDOW_DAYS * 86400000).toISOString().slice(0, 10);
  const misses = new Map();
  for (const a of audits) {
    if (a.result === "miss" && a.at >= cutoff) misses.set(a.venue_type, (misses.get(a.venue_type) ?? 0) + 1);
  }
  return [...misses.entries()].filter(([, n]) => n >= PAUSE_AFTER_MISSES).map(([t]) => t);
}

/** Wilson score interval for a proportion, used to report precision from the gold set. */
export function wilson(successes, total, z = 1.96) {
  if (total === 0) return { p: null, low: null, high: null };
  const p = successes / total;
  const d = 1 + (z * z) / total;
  const c = p + (z * z) / (2 * total);
  const m = z * Math.sqrt((p * (1 - p)) / total + (z * z) / (4 * total * total));
  return { p, low: (c - m) / d, high: (c + m) / d };
}

// ---------- Phase 2 weekly audit (DECISIONS 2026-12-04) ----------
// Once a week the nightly run picks 10 live places that a machine published (the 3 Dec import or the nightly publish
// step) and no person approved. They go on the review sheet marked "Audit": approve means the machine was right, reject
// means it was wrong and hides the place. The digest reports the share it got right (with the Wilson interval above).
// Places the nightly step published since the last pick come first, so the audit measures the step as well as the import.

export const WEEKLY_AUDIT_SIZE = 10;
export const AUDIT_EVERY_DAYS = 7;
export const REAUDIT_AFTER_DAYS = 180;
const DAY = 86400000;

/** A pick is due when there has never been one, or the last was about a week ago (half a day of slack for run times). */
export function auditDue(lastPickedAt, now = new Date()) {
  if (!lastPickedAt) return true;
  return (now - new Date(lastPickedAt)) / DAY >= AUDIT_EVERY_DAYS - 0.5;
}

/**
 * This week's audit. venues: [{ id, venue_type, status, auto_published_at }] as they stand after tonight's publish step.
 * approved: Set of venue ids a person approved. audits: [{ venue_id, picked_at, outcome }] earlier picks.
 * Returns venue ids: places published since lastPickedAt first, then the rest, each spread across venue types.
 */
export function pickWeeklyAudit({ venues, approved = new Set(), audits = [], lastPickedAt = null, now = new Date(), size = WEEKLY_AUDIT_SIZE }) {
  const skip = new Set(audits
    .filter((a) => a.outcome == null || (now - new Date(a.picked_at)) / DAY < REAUDIT_AFTER_DAYS)
    .map((a) => a.venue_id));
  const pool = venues
    .filter((v) => v.status === "published" && v.auto_published_at && !approved.has(v.id) && !skip.has(v.id))
    .map((v) => ({ ...v, needs_audit: false }));
  const since = lastPickedAt ? new Date(lastPickedAt) : null;
  const isNew = (v) => Boolean(since && new Date(v.auto_published_at) > since);
  const seed = Number(now.toISOString().slice(0, 10).replaceAll("-", ""));
  const fresh = pickAudit(pool.filter(isNew), { n: size, seed }).slice(0, size);
  const rest = pickAudit(pool.filter((v) => !isNew(v)), { n: size - fresh.length, seed: seed + 1 }).slice(0, size - fresh.length);
  return [...fresh, ...rest].map((v) => v.id);
}

/** The share the machine got right: { reviewed, correct, wrong, accuracy 0 to 100 or null, low, high }. */
export function auditAccuracy(audits) {
  const correct = audits.filter((a) => a.outcome === "correct").length;
  const wrong = audits.filter((a) => a.outcome === "wrong").length;
  const reviewed = correct + wrong;
  const w = wilson(correct, reviewed);
  const pct = (x) => (x == null ? null : Math.round(100 * x));
  return { reviewed, correct, wrong, accuracy: pct(w.p), low: pct(w.low), high: pct(w.high) };
}
