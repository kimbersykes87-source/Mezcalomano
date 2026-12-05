import test from "node:test";
import assert from "node:assert/strict";
import { decideVenue, licenceDateState, LICENCE_GRACE_DAYS } from "../lib/autopublish.mjs";
import { buildIndex, refreshOne } from "../lib/licence_refresh.mjs";
import { coAdapter } from "../lib/licences/index.mjs";

const NOW = new Date("2026-12-14T03:41:00Z"); // the night after the first CO expiry date (13 Dec)
const venue = { venue_type: "bar", chain_status: "independent", licence_status: "active", licence_expires_on: "2026-12-13",
  website: "https://x.com", pin_distance_m: 20, closed_signals: [] };
const claims = [{ species_slug: "a", counts: true, observed_at: "2026-12-01T00:00:00Z" }, { species_slug: "b", counts: true, observed_at: "2026-12-01T00:00:00Z" }];

test("a licence one day past its date is a renewal in progress, not a hide", () => {
  assert.equal(licenceDateState(venue, NOW), "renewal_pending");
  assert.equal(decideVenue({ venue, claims }, NOW).decision, "publish");
});

test("past the grace days with no sighting, the licence counts as lapsed and hides", () => {
  const later = new Date(Date.parse("2026-12-13T00:00:00Z") + (LICENCE_GRACE_DAYS + 1) * 86400000);
  assert.equal(licenceDateState(venue, later), "lapsed");
  assert.ok(decideVenue({ venue, claims }, later).reasons.includes("licence_expired"));
});

test("seen on the agency list after the date keeps it up while the sighting is fresh", () => {
  const late = new Date("2027-02-20T03:41:00Z");
  assert.equal(licenceDateState({ ...venue, licence_checked_at: "2027-02-15T03:00:00Z" }, late), "renewal_pending");
  assert.equal(licenceDateState({ ...venue, licence_checked_at: "2027-01-20T03:00:00Z" }, late), "lapsed");
  // A sighting from before the expiry date proves nothing about the renewal.
  assert.equal(licenceDateState({ ...venue, licence_checked_at: "2026-12-03T00:00:00Z" }, late), "lapsed");
});

test("in date or no date: no licence date state; a non-active status still hides", () => {
  assert.equal(licenceDateState({ ...venue, licence_expires_on: "2027-06-30" }, NOW), null);
  assert.equal(licenceDateState({ ...venue, licence_expires_on: null }, NOW), null);
  assert.ok(decideVenue({ venue: { ...venue, licence_status: "expired" }, claims }, NOW).reasons.includes("licence_not_active"));
});

// Colorado rows as on data.colorado.gov ier5-5ms2 (trimmed): the same list holds in-date licences and renewals in progress.
const co = (num, expiration) => ({ license_number: num, license_type: "Hotel & Restaurant (city)", licensee_name: "X LLC",
  doing_business_as: "Cantina", street_address: "1 Main St", city: "DENVER", zip: "80202", expiration });

test("buildIndex keeps listed licences with past dates apart from current ones", () => {
  const idx = buildIndex([co("03-1", "2027-11-30T00:00:00.000"), co("03-2", "2026-11-22T00:00:00.000")], coAdapter, "2026-12-05");
  assert.ok(idx.current.has("03-1"));
  assert.ok(!idx.current.has("03-2"));
  assert.ok(idx.listed.has("03-2"));
});

test("refreshOne: renewed, seen, date added, renewal pending, missing, no list", () => {
  const idx = buildIndex([co("03-1", "2027-12-13T00:00:00.000"), co("03-2", "2026-11-22T00:00:00.000"), co("03-3", "2027-03-01T00:00:00.000")],
    coAdapter, "2026-12-05");
  const at = "2026-12-05T04:00:00Z";
  const renewed = refreshOne({ licence_number: "03-1", licence_expires_on: "2026-12-13" }, idx, "2026-12-05", at);
  assert.equal(renewed.outcome, "renewed");
  assert.deepEqual(renewed.set, { licence_checked_at: at, licence_expires_on: "2027-12-13" });
  assert.equal(refreshOne({ licence_number: "03-3", licence_expires_on: "2027-03-01" }, idx, "2026-12-05", at).outcome, "seen");
  assert.equal(refreshOne({ licence_number: "03-3", licence_expires_on: null }, idx, "2026-12-05", at).outcome, "date_added");
  const pending = refreshOne({ licence_number: "03-2", licence_expires_on: "2026-11-22" }, idx, "2026-12-05", at);
  assert.equal(pending.outcome, "renewal_pending");
  assert.deepEqual(pending.set, { licence_checked_at: at });
  const missing = refreshOne({ licence_number: "03-9", licence_expires_on: "2027-01-01" }, idx, "2026-12-05", at);
  assert.equal(missing.outcome, "missing");
  assert.equal(missing.set, undefined);
  assert.equal(refreshOne({ licence_number: "03-1" }, null, "2026-12-05").outcome, "no_list");
});
