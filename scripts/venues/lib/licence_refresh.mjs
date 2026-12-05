// Licence refresh (6 Dec 2026): compare each linked venue with its state's current licence list and say what to change.
// Pure functions, no network. Used by refresh_licences.mjs. Never proposes a hide: a licence missing from the list or
// dropped by the adapter is reported for a person, because list layouts change and a wrong hide takes a place down.

/**
 * Index a state's rows by licence number, twice: as the adapter keeps them today, and with expiry ignored (a far past
 * "today"), so a licence the agency still lists under an old date (renewal in progress) is told apart from one that left.
 * @param {object[]} rows raw rows of the state's list
 * @param {Function} adapter (row, today) => record or null
 * @param {string} today YYYY-MM-DD
 */
export function buildIndex(rows, adapter, today) {
  const current = new Map(), listed = new Map();
  for (const row of rows) {
    const any = adapter(row, "0000-01-01");
    if (!any) continue;
    listed.set(any.licence_number, any);
    const now = adapter(row, today);
    if (now) current.set(now.licence_number, now);
  }
  return { current, listed };
}

/**
 * @param {object} venue { licence_number, licence_expires_on, licence_status }
 * @param {{current: Map, listed: Map}|null} index null when the state's list could not be read
 * @param {string} today YYYY-MM-DD
 * @returns {{outcome: string, set?: object, expires?: string|null}} outcome is one of
 *   renewed (a later expiry date on the list), date_added (the venue had no date), seen (same date, in date),
 *   renewal_pending (still listed, date passed), missing (not on the list), no_list (list unavailable).
 *   set holds the venue columns to write: licence_expires_on and licence_checked_at.
 */
export function refreshOne(venue, index, today, at = `${today}T00:00:00Z`) {
  if (!index) return { outcome: "no_list" };
  const now = index.current.get(venue.licence_number);
  const listed = now ?? index.listed.get(venue.licence_number);
  if (!listed) return { outcome: "missing" };
  const exp = listed.licence_expires_on ?? null, old = venue.licence_expires_on ?? null;
  const set = { licence_checked_at: at };
  if (exp && (!old || exp > old)) set.licence_expires_on = exp;
  if (!now) return { outcome: "renewal_pending", set, expires: exp };
  if (exp && !old) return { outcome: "date_added", set, expires: exp };
  if (exp && old && exp > old) return { outcome: "renewed", set, expires: exp };
  return { outcome: "seen", set, expires: exp };
}
