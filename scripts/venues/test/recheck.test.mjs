import test from "node:test";
import assert from "node:assert/strict";
import { pickRechecks, recheckOutcome, signalsAfterRecheck, missesInARow } from "../lib/recheck.mjs";
import { classifyVenue, normalizeClaims } from "../lib/decide.mjs";

const NOW = new Date("2026-12-04T12:00:00Z");
const daysAgo = (n) => new Date(NOW.getTime() - n * 86400000).toISOString();

test("re-checks pick live places by how overdue their evidence is", () => {
  const v = (id, type, extra = {}) => ({ id, status: "published", venue_type: type, website: "https://x.com", last_checked_at: null, ...extra });
  const venues = [
    v("shopDue", "store"), v("shopEarly", "store"), v("shopFresh", "store"), v("barDue", "bar"), v("barEarly", "bar"),
    v("candidate", "store", { status: "candidate" }), v("noSite", "store", { website: null }),
    v("triedLastNight", "bar", { last_checked_at: daysAgo(1) }),
  ];
  const newest = new Map([
    ["shopDue", daysAgo(40)], ["shopEarly", daysAgo(20)], ["shopFresh", daysAgo(5)], ["barDue", daysAgo(90)], ["barEarly", daysAgo(35)],
    ["candidate", daysAgo(90)], ["noSite", daysAgo(90)], ["triedLastNight", daysAgo(300)],
  ]);
  assert.deepEqual(pickRechecks(venues, newest, NOW, 10), ["barDue", "shopDue", "shopEarly", "barEarly"]);
  assert.deepEqual(pickRechecks(venues, newest, NOW, 2), ["barDue", "shopDue"]);
});

const claim = (id, sp, state, extra = {}) => ({ claim_id: id, species_slug: sp, species_group: null, state, counts: true, angustifolia_variant: false, ...extra });

test("a re-check with 2 or more agaves confirms them and expires agaves no longer listed", () => {
  const tonight = [claim("n1", "tobala", "proposed"), claim("n2", "tepextate", "proposed"), claim("n3", "jabali", "proposed", { counts: false })];
  const older = [claim("o1", "tobala", "approved"), claim("o2", "arroqueno", "approved"), claim("o3", "cenizo", "proposed")];
  assert.deepEqual(recheckOutcome(tonight, older), { outcome: "confirmed", approve: ["n1", "n2"], expire: ["o2"] });
});

test("a re-check with fewer than 2 agaves is a miss and changes no claims", () => {
  assert.deepEqual(recheckOutcome([claim("n1", "tobala", "proposed")], [claim("o1", "tobala", "approved")]), { outcome: "miss", approve: [], expire: [] });
});

test("misses add up, a confirmation clears them, and two in a row hide the place", () => {
  let s = signalsAfterRecheck([{ type: "pin_mismatch", resolved: false }], "miss", "2026-12-04");
  assert.equal(missesInARow(s), 1);
  s = signalsAfterRecheck(s, "miss", "2026-12-05");
  assert.equal(missesInARow(s), 2);
  const venue = {
    status: "published", venue_type: "bar", chain_status: "independent", website: "https://x.com", verification_tier: "licence",
    licence_status: "active", licence_expires_on: "2027-06-01", closed_signals: s.filter((x) => x.type === "agaves_missing"), region: "NY",
  };
  const rows = ["tobala", "tepextate"].map((sp, i) => ({ id: `c${i}`, species_slug: sp, species_group: null, line_text: sp, heading: "Mezcal", confidence: "normal", state: "approved", snapshot: { fetched_at: daysAgo(3), format: "html", url: "https://x.com" } }));
  const r = classifyVenue({ venue, claims: normalizeClaims(rows) }, NOW);
  assert.equal(r.decision, "hide");
  assert.ok(r.reasons.includes("species_gone_twice"));
  assert.ok(!r.reasons.includes("closure_signal"));
  s = signalsAfterRecheck(s, "confirmed", "2026-12-06");
  assert.equal(missesInARow(s), 0);
  assert.equal(s.filter((x) => x.type === "pin_mismatch" && !x.resolved).length, 1);
});

test("expired claims no longer count", () => {
  const rows = [{ id: "a", species_slug: "tobala", state: "approved", confidence: "normal", expires_at: daysAgo(1), snapshot: { fetched_at: daysAgo(3) } }];
  assert.equal(normalizeClaims(rows, new Set(), NOW).length, 0);
});
