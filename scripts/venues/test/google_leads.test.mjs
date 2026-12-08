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
