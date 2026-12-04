// Phase 2 re-checks (DECISIONS 2026-12-04): live places are re-fetched on a cadence so their evidence stays fresh.
// Shops are due 30 days after their newest evidence, bars and restaurants after 60 (claims count for 60 and 365 days,
// autopublish.mjs). Spare nightly slots go to places past half their cadence, so a batch found on one day spreads out.
// A re-check that found 2 or more agaves confirms them and expires the ones the place no longer lists; one that found
// fewer is a miss, and two misses in a row hide the place (species_gone_twice). A site that failed to load is not a miss:
// its evidence ages, and it is tried again a week later. Pure functions; nightly.mjs does the reads and writes.

export const RECHECK_DAYS = { store: 30, bar: 60, restaurant: 60 };
export const RECHECK_LIMIT = 15;
export const RETRY_AFTER_DAYS = 7;
const DAY = 86400000;

export const cadenceDays = (type) => RECHECK_DAYS[type] ?? 60;

/**
 * Pick tonight's re-checks.
 * venues: [{ id, status, venue_type, website, last_checked_at }]; newest: Map venue_id -> newest evidence ISO date.
 * Returns venue ids, most overdue first.
 */
export function pickRechecks(venues, newest, now = new Date(), limit = RECHECK_LIMIT) {
  const rows = [];
  for (const v of venues) {
    if (v.status !== "published" || !v.website) continue;
    const evidence = newest.get(v.id);
    if (!evidence) continue;
    const age = (now - new Date(evidence)) / DAY;
    const cadence = cadenceDays(v.venue_type);
    if (age < cadence / 2) continue;
    // Tried recently without new evidence (blocked, no menu): wait a week before trying again.
    const tried = v.last_checked_at ? (now - new Date(v.last_checked_at)) / DAY : Infinity;
    if (tried < RETRY_AFTER_DAYS && new Date(v.last_checked_at) > new Date(new Date(evidence).getTime() + DAY)) continue;
    rows.push({ id: v.id, overdue: age / cadence });
  }
  rows.sort((a, b) => b.overdue - a.overdue);
  return rows.slice(0, limit).map((r) => r.id);
}

/**
 * What one re-check means. tonight: normalized claims from tonight's snapshots; older: the place's other claims.
 * Returns { outcome: "confirmed" | "miss", approve: claim ids, expire: claim ids }.
 */
export function recheckOutcome(tonight, older) {
  const key = (c) => c.species_slug || c.species_group;
  const counted = tonight.filter((c) => c.counts && !c.angustifolia_variant);
  const found = new Set(counted.map(key));
  if (found.size < 2) return { outcome: "miss", approve: [], expire: [] };
  const approve = [...new Set(counted.filter((c) => c.state === "proposed" && c.claim_id).map((c) => c.claim_id))];
  const expire = [...new Set(older.filter((c) => c.state === "approved" && c.claim_id && !found.has(key(c))).map((c) => c.claim_id))];
  return { outcome: "confirmed", approve, expire };
}

/** closed_signals after a re-check: a miss adds an agaves_missing entry, a confirmation resolves them. */
export function signalsAfterRecheck(signals, outcome, at) {
  const list = Array.isArray(signals) ? signals : [];
  if (outcome === "miss") return [...list, { type: "agaves_missing", at, resolved: false }];
  return list.map((s) => (s?.type === "agaves_missing" && !s.resolved ? { ...s, resolved: true, resolved_at: at } : s));
}

/** Misses in a row: unresolved agaves_missing entries. */
export const missesInARow = (signals) => (Array.isArray(signals) ? signals : []).filter((s) => s?.type === "agaves_missing" && !s.resolved).length;
