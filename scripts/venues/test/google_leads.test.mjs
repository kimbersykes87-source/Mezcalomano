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
