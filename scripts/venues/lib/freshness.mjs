// Evidence freshness for menu sources (29 Nov audit). A menu PDF can stay linked for years after the list
// changed. A source is stale when its Last-Modified header, or failing that the newest year printed in it,
// is more than 12 months old. Stale sources are recorded but do not count toward the 2-species gate.

export const MAX_SOURCE_AGE_DAYS = 365;

export function newestYearInText(text) {
  const years = (String(text).match(/\b20(0\d|1\d|2\d)\b/g) ?? []).map(Number);
  return years.length ? Math.max(...years) : null;
}

/** @returns {{ stale: boolean, basis: "last_modified"|"year_in_text"|"unknown" }} */
export function sourceFreshness({ lastModified, text, kind }, now = new Date()) {
  if (lastModified) {
    const age = (now - new Date(lastModified)) / 86400000;
    if (Number.isFinite(age)) return { stale: age > MAX_SOURCE_AGE_DAYS, basis: "last_modified" };
  }
  const y = newestYearInText(text);
  // Only PDFs are judged by the printed year; web pages often carry old copyright years.
  if (kind === "pdf_text" && y) return { stale: y < now.getUTCFullYear() - 1, basis: "year_in_text" };
  return { stale: false, basis: "unknown" };
}
