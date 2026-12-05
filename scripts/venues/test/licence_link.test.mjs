import test from "node:test";
import assert from "node:assert/strict";
import { linkPlace, namesAgree, findRaw, rawReason, zipOf, LINKED } from "../lib/licence_link.mjs";

// Shapes follow the adapted licence records; names and addresses are businesses seen in the 5 Dec 2026 second pass.
const lic = (o) => ({ licence_state: "CA", licence_number: "21-1", venue_type: "store", lat: null, lng: null, legal_name: null, ...o });

test("zipOf takes the last five-digit group, ZIP+4 included", () => {
  assert.equal(zipOf("475 9th Ave Ste A, New York, NY 10018"), "10018");
  assert.equal(zipOf("17251 Lakewood Blvd, Bellflower, CA 90706-6221"), "90706");
  assert.equal(zipOf("12345 Main St, Town"), null);
});

test("namesAgree ignores apostrophes, spacing, plurals and trade words", () => {
  assert.ok(namesAgree("Don's Liquors & Wine", { name: "DONS LIQUORS & WINE" }));
  assert.ok(namesAgree("Amster Wine", { name: "AMSTERWINE" }));
  assert.ok(namesAgree("daydreamer", { name: "Day Dreamer" }));
  assert.ok(namesAgree("Pogo's Wine & Spirits", { name: "PO-GO'S" }));
  assert.ok(namesAgree("Wally's Wine & Spirits", { name: "X", legal_name: "WALLYS WINE AND SPIRITS LLC" }));
  assert.ok(!namesAgree("Beverage Shoppe", { name: "BARREL SHOPPE LLC" }));
  assert.ok(!namesAgree("Chambers", { name: "LITTLE ITALY PIZZA", legal_name: "105 CHAMBERS STREET PIZZA RESTAURANT CORP" }));
  assert.ok(!namesAgree("Uptown Spirits", { name: "THE BOTTLE HOUSE" }));
});

test("linkPlace links on the same street address text, without coordinates", () => {
  const place = { name: "Wally's Wine & Spirits", address: "10459 Jefferson Blvd, Culver City, CA 90232-3512", venue_type: "store" };
  const r = linkPlace(place, [lic({ name: "WALLYS WINE AND SPIRITS LLC", address: "10459 JEFFERSON BLVD", zip: "90232" })]);
  assert.equal(r.how, "same_address");
  assert.ok(LINKED.has(r.how));
});

test("linkPlace accepts a street written another way under the same name, and keeps other names as candidates", () => {
  const place = { name: "Modern Liquors", address: "2918 N Pennsylvania Ave, Oklahoma City, OK 73107", venue_type: "store" };
  assert.equal(linkPlace(place, [lic({ name: "Modern Liquor", address: "2918 N Penn Ave", zip: "73107" })]).how, "same_address");
  const shared = { name: "Uptown Spirits", address: "3012 Grape St, San Diego, CA 92102", venue_type: "store" };
  const c = linkPlace(shared, [lic({ name: "THE BOTTLE HOUSE", address: "3012 GRAPE ST", zip: "92102" })]);
  assert.equal(c.how, "candidate");
  assert.ok(!LINKED.has(c.how));
});

test("linkPlace links by name within 100 m and never links a store to a bar licence (other_type instead)", () => {
  const place = { name: "The Craic", address: "488 Driggs Ave, Brooklyn, NY 11211", lat: 40.7175, lng: -73.9555, venue_type: "bar" };
  const bar = lic({ name: "THE CRAIC", address: "488 DRIGGS AVE", zip: "11211", lat: 40.7176, lng: -73.9556, venue_type: "bar" });
  assert.equal(linkPlace(place, [bar]).how, "name_and_distance");
  const shop = linkPlace({ ...place, venue_type: "store" }, [bar]);
  assert.equal(shop.how, "other_type");
  assert.ok(!LINKED.has(shop.how));
});

test("a bar inside a hotel links to the hotel's licence at the same address", () => {
  const place = { name: "Rooftop Bar", address: "100 Main St, Austin, TX 78701", venue_type: "bar" };
  assert.equal(linkPlace(place, [lic({ name: "DOWNTOWN HOTEL", address: "100 MAIN ST", zip: "78701", venue_type: null })]).how, "same_address");
});

test("name_elsewhere when the name is listed at another address in the area", () => {
  const place = { name: "The Epicurean Trader", address: "401 Cortland Ave, San Francisco, CA 94110", venue_type: "store" };
  assert.equal(linkPlace(place, [lic({ name: "EPICUREAN TRADER THE", address: "1909 UNION ST", zip: "94123" })]).how, "name_elsewhere");
});

test("findRaw and rawReason tell beer and wine, lapsed and missing apart", () => {
  const place = { name: "Taqueria Sol", address: "55 Oak St, Fresno, CA 93721" };
  const raw = [
    { "License Type": "41", "Type Status": "ACTIVE", "DBA Name": "TAQUERIA SOL", " Prem Addr 1": "55 OAK ST", " Prem Zip": "93721" },
    { "License Type": "47", "Type Status": "ACTIVE", "DBA Name": "OTHER PLACE", " Prem Addr 1": "9 ELM ST", " Prem Zip": "93721" },
  ];
  const hit = findRaw(place, raw);
  assert.equal(hit.type, "41");
  assert.equal(rawReason(hit, "2026-12-05"), "beer_and_wine_only");
  assert.equal(rawReason({ type: "47", status: "SURRENDERED", expires: "" }, "2026-12-05"), "lapsed_or_pending");
  assert.equal(rawReason({ type: "47", status: "ACTIVE", expires: "2026-01-31" }, "2026-12-05"), "lapsed_or_pending");
  assert.equal(rawReason(null, "2026-12-05"), "not_on_list");
  assert.equal(findRaw({ name: "Nowhere", address: "1 Pine St, Fresno, CA 93722" }, raw), null);
});

test("address_only: one licence at the exact address on a legal-names-only list (Georgia) is reported, not linked", () => {
  const place = { name: "Holeman & Finch Bottle Shop", address: "2357 Peachtree Rd NE, Atlanta, GA 30305-4147", venue_type: "store" };
  const one = [lic({ licence_state: "GA", name: "FIVE FLASKS LLC", address: "2357 PEACHTREE RD NE", zip: "30305" })];
  const r = linkPlace(place, one, { legalNamesOnly: true });
  assert.equal(r.how, "address_only");
  assert.ok(!LINKED.has(r.how));
  assert.equal(linkPlace(place, one).how, "candidate");
  const two = [...one, lic({ licence_state: "GA", licence_number: "2", name: "OTHER LLC", address: "2357 PEACHTREE RD NE", zip: "30305" })];
  assert.equal(linkPlace(place, two, { legalNamesOnly: true }).how, "candidate");
});
