import test from "node:test";
import assert from "node:assert/strict";
import { SEARCH_MASK, DETAILS_MASK, QUERIES, queriesFor, readCities, leadType } from "../google_leads.mjs";

test("search asks for place IDs only (the free IDs Only SKU)", () => {
  assert.equal(SEARCH_MASK, "places.id,nextPageToken");
});

test("details never asks for names, addresses, pins, reviews or photos", () => {
  for (const f of ["displayName", "formattedAddress", "location", "reviews", "photos", "rating"]) assert.ok(!DETAILS_MASK.includes(f), f);
});

test("every city gets each query once", () => {
  const cities = readCities();
  const q = queriesFor(cities);
  assert.equal(q.length, cities.length * QUERIES.length);
  assert.equal(new Set(q.map((x) => x.key)).size, q.length);
});

test("lead type from Google types", () => {
  assert.equal(leadType(["liquor_store", "store"]), "store");
  assert.equal(leadType(["bar", "restaurant"]), "bar");
  assert.equal(leadType(["restaurant"]), "restaurant");
});

test("cities with no venues go first, ties keep list order", async () => {
  const { byCoverage, cityKey } = await import("../google_leads.mjs");
  const counts = new Map([[cityKey("New York", "NY"), 120], [cityKey("Austin", "TX"), 3]]);
  const out = byCoverage([{ city: "New York", state: "NY" }, { city: "Austin", state: "TX" }, { city: "Boise", state: "ID" }, { city: "Fargo", region: "ND" }], counts);
  assert.deepEqual(out.map((c) => c.city), ["Boise", "Fargo", "Austin", "New York"]);
});

test("abroad: custom cities and queries build London keys", async () => {
  const { queriesFor, readCities } = await import("../google_leads.mjs");
  const cities = readCities("scripts/venues/seeds/london_areas.csv");
  const q = queriesFor(cities, ["mezcal bar"]);
  assert.equal(q[0].key, "mezcal bar in Soho, London");
  assert.equal(q.length, cities.length);
});

test("check order puts the emptiest states first, then the emptiest cities", async () => {
  const { byStateCoverage, cityKey } = await import("../google_leads.mjs");
  const counts = new Map([[cityKey("Austin", "TX"), 40], [cityKey("Houston", "TX"), 9], [cityKey("Denver", "CO"), 30], [cityKey("Boulder", "CO"), 0]]);
  const leads = [
    { place_id: "a", city: "Austin", region: "TX" }, { place_id: "b", city: "Columbus", region: "OH" },
    { place_id: "c", city: "Boulder", region: "CO" }, { place_id: "d", city: "Houston", region: "TX" },
    { place_id: "e", city: "Richmond", region: "VA" }, { place_id: "f", city: "Denver", region: "CO" },
  ];
  assert.deepEqual(byStateCoverage(leads, counts).map((l) => l.place_id), ["b", "e", "c", "f", "d", "a"]);
});

test("match step uses Text Search Pro fields only, never an Enterprise field", async () => {
  const { PRO_MASK } = await import("../google_leads.mjs");
  for (const f of ["websiteUri", "rating", "priceLevel", "PhoneNumber", "regularOpeningHours", "userRatingCount", "reviews", "editorialSummary"]) assert.ok(!PRO_MASK.includes(f), f);
  assert.ok(PRO_MASK.includes("places.displayName") && PRO_MASK.includes("places.location"));
});

test("US checks skip London leads (they used to sort first as an empty state)", async () => {
  const { inCheckRegion, byStateCoverage, cityKey } = await import("../google_leads.mjs");
  const leads = [{ place_id: "l", city: "Soho", region: "London" }, { place_id: "t", city: "Austin", region: "TX" }, { place_id: "o", city: "Columbus", region: "OH" }];
  const counts = new Map([[cityKey("Austin", "TX"), 5]]);
  assert.deepEqual(byStateCoverage(leads.filter((l) => inCheckRegion(l, "US")), counts).map((l) => l.place_id), ["o", "t"]);
  assert.deepEqual(leads.filter((l) => inCheckRegion(l, "London")).map((l) => l.place_id), ["l"]);
});

test("a lead matches the Overture place with the same name nearby, not a namesake across town", async () => {
  const { matchToOverture, bboxOf } = await import("../google_leads.mjs");
  const g = [{ place_id: "g1", name: "Las Perlas", lat: 30.2669, lng: -97.7393 }, { place_id: "g2", name: "Nowhere Bar", lat: 30.30, lng: -97.70 }];
  const o = [
    { id: "o1", name: "Las Perlas", website: "https://lasperlas.example", lat: 30.2670, lng: -97.7394, status: "open" },
    { id: "o2", name: "Las Perlas", website: "https://other.example", lat: 30.35, lng: -97.75, status: "open" },
  ];
  const r = matchToOverture(g, o);
  assert.equal(r[0].overture_id, "o1");
  assert.equal(r[0].website, "https://lasperlas.example");
  assert.equal(r[1].website, null);
  const [w, s, e, n] = bboxOf(g);
  assert.ok(w < -97.7393 && e > -97.70 && s < 30.2669 && n > 30.30);
});

test("a search's far-away namesake town is left out of the Overture box", async () => {
  const { nearCentre } = await import("../google_leads.mjs");
  const pts = [{ place_id: "a", lat: 39.96, lng: -83.0 }, { place_id: "b", lat: 39.98, lng: -82.98 }, { place_id: "c", lat: 39.95, lng: -83.01 }, { place_id: "ga", lat: 32.46, lng: -84.99 }];
  assert.deepEqual(nearCentre(pts).map((p) => p.place_id), ["a", "b", "c"]);
});

test("a qualifying lead becomes a review-queue row with Overture's name and pin, never Google's", async () => {
  const { leadSubmission } = await import("../google_leads.mjs");
  const lead = { place_id: "ChIJx", city: "Portland", region: "ME", lead_type: "store",
    overture: { id: "ov1", name: "RSVP Discount Beverage", address: "887 Forest Ave", city: "Portland", region: "ME", lat: 43.67, lng: -70.28 } };
  const row = leadSubmission(lead, { domain: "rsvp.example", species: ["tobala", "papalote"] }, "https://rsvp.example");
  assert.equal(row.kind, "lead");
  assert.equal(row.name, "RSVP Discount Beverage");
  assert.equal(row.lat, 43.67);
  assert.equal(row.geocode_note, "Overture ov1");
  assert.deepEqual(row.agaves, ["tobala", "papalote"]);
  const bare = leadSubmission({ place_id: "ChIJy", city: "Austin", region: "TX", lead_type: "bar" }, { domain: "bar.example", species: ["a", "b"] }, "https://bar.example");
  assert.equal(bare.name, "bar.example");
  assert.equal(bare.lat, null);
  assert.equal(bare.city, null); // the search city is not the place's city
  assert.equal(bare.region, null);
  assert.match(bare.message, /Austin, TX search/);
});

test("a lead with no Overture match takes its name and address from its own site", async () => {
  const { leadSubmission } = await import("../google_leads.mjs");
  const site = { name: "The Party Source", address: "95 Riviera Dr", city: "Bellevue", region: "KY" };
  const row = leadSubmission({ place_id: "ChIJz", city: "Columbus", region: "OH", lead_type: "store" }, { domain: "thepartysource.com", species: ["a", "b"] }, "http://thepartysource.com/", site);
  assert.deepEqual([row.name, row.address, row.city, row.region, row.lat], ["The Party Source", "95 Riviera Dr", "Bellevue", "KY", null]);
  assert.equal(row.geocode_note, "no pin: from the website only");
});
