import test from "node:test";
import assert from "node:assert/strict";
import { pickAudit, pausedTypes, wilson, auditDue, pickWeeklyAudit, auditAccuracy } from "../lib/audit.mjs";
import { prefilter, prefilterReason } from "../lib/prefilter.mjs";

const venues = (type, n, flagged = 0) => Array.from({ length: n }, (_, i) => ({ id: `${type}${i}`, venue_type: type, needs_audit: i < flagged }));

test("audit sample is 20, spread across types, includes flagged, and is reproducible", () => {
  const all = [...venues("store", 100, 2), ...venues("bar", 100), ...venues("restaurant", 100)];
  const a = pickAudit(all, { seed: 7 });
  assert.equal(a.length, 20);
  assert.equal(a.filter((v) => v.needs_audit).length, 2);
  for (const t of ["store", "bar", "restaurant"]) assert.ok(a.some((v) => v.venue_type === t));
  assert.deepEqual(pickAudit(all, { seed: 7 }).map((v) => v.id), a.map((v) => v.id));
});

test("two misses in 30 days pause a venue type", () => {
  const audits = [
    { venue_type: "store", result: "miss", at: "2026-11-01" },
    { venue_type: "store", result: "miss", at: "2026-11-10" },
    { venue_type: "bar", result: "miss", at: "2026-11-10" },
    { venue_type: "bar", result: "miss", at: "2026-09-01" },
  ];
  assert.deepEqual(pausedTypes(audits, "2026-11-15"), ["store"]);
});

test("wilson interval", () => {
  const w = wilson(19, 20);
  assert.ok(w.low > 0.73 && w.high < 1.0 && w.p === 0.95);
  assert.equal(wilson(0, 0).p, null);
});

test("prefilter drops grocery and gas but keeps liquor stores", () => {
  assert.equal(prefilterReason("Shell Food Mart"), "grocery_or_convenience");
  assert.equal(prefilterReason("7-Eleven #123"), "grocery_or_convenience");
  assert.equal(prefilterReason("Hollywood Wine & Spirits Market"), null);
  const { kept, dropped } = prefilter([{ name: "Chevron", venue_type: "store" }, { name: "Joe's Bar", venue_type: "bar" }]);
  assert.equal(kept.length, 1);
  assert.equal(dropped[0].drop_reason, "grocery_or_convenience");
});

test("weekly audit is due a week after the last pick, with half a day of slack", () => {
  const now = new Date("2026-12-12T03:45:00Z");
  assert.equal(auditDue(null, now), true);
  assert.equal(auditDue("2026-12-05T03:50:00Z", now), true);
  assert.equal(auditDue("2026-12-06T03:45:00Z", now), false);
});

test("weekly audit picks machine-published places nobody approved, newest first", () => {
  const now = new Date("2026-12-12T03:45:00Z");
  const v = (id, type, extra = {}) => ({ id, venue_type: type, status: "published", auto_published_at: "2026-12-03T10:00:00Z", ...extra });
  const venues = [
    ...Array.from({ length: 12 }, (_, i) => v(`old${i}`, i % 2 ? "bar" : "store")),
    v("new1", "bar", { auto_published_at: "2026-12-08T03:45:00Z" }), v("new2", "store", { auto_published_at: "2026-12-09T03:45:00Z" }),
    v("human", "bar"), v("byHand", "bar", { auto_published_at: null }), v("hidden", "bar", { status: "hidden" }),
    v("pending", "store"), v("recent", "store"),
  ];
  const audits = [
    { venue_id: "pending", picked_at: "2026-11-01T00:00:00Z", outcome: null },
    { venue_id: "recent", picked_at: "2026-11-01T00:00:00Z", outcome: "correct" },
    { venue_id: "old0", picked_at: "2026-01-01T00:00:00Z", outcome: "correct" },
  ];
  const ids = pickWeeklyAudit({ venues, approved: new Set(["human"]), audits, lastPickedAt: "2026-12-05T03:45:00Z", now });
  assert.equal(ids.length, 10);
  assert.deepEqual(ids.slice(0, 2).sort(), ["new1", "new2"]);
  for (const bad of ["human", "byHand", "hidden", "pending", "recent"]) assert.ok(!ids.includes(bad), bad);
  assert.deepEqual(pickWeeklyAudit({ venues, approved: new Set(["human"]), audits, lastPickedAt: "2026-12-05T03:45:00Z", now }), ids);
  assert.equal(pickWeeklyAudit({ venues: venues.slice(0, 3), now }).length, 3);
});

test("audit accuracy", () => {
  assert.deepEqual(auditAccuracy([]), { reviewed: 0, correct: 0, wrong: 0, accuracy: null, low: null, high: null });
  const a = auditAccuracy([...Array(9).fill({ outcome: "correct" }), { outcome: "wrong" }, { outcome: null }]);
  assert.equal(a.reviewed, 10);
  assert.equal(a.accuracy, 90);
  assert.ok(a.low < 90 && a.high <= 100);
});
