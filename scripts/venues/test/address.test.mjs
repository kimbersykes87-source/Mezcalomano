import test from "node:test";
import assert from "node:assert/strict";
import { addressKey, sameAddressOk, geocodeAddress } from "../lib/address.mjs";

test("geocoder address drops suites and ZIP+4 but keeps the house number", () => {
  assert.equal(geocodeAddress("1765 N Elston Ave Ste 107, Chicago, IL 60642-1501"), "1765 N Elston Ave, Chicago, IL 60642");
  assert.equal(geocodeAddress("100 Main St, Suite 2B, Austin, TX 78701"), "100 Main St, Austin, TX 78701");
  assert.equal(geocodeAddress("9 Elm St #4, Boston, MA 02108"), "9 Elm St, Boston, MA 02108");
  assert.equal(geocodeAddress("275 Baker St NW, Atlanta, GA 30313"), "275 Baker St NW, Atlanta, GA 30313");
});

test("address key", () => {
  assert.equal(addressKey("1080 E 10th Ave"), "1080 10th");
  assert.equal(addressKey("no number"), null);
});
test("same address needs overlapping names or a hotel licence", () => {
  assert.equal(sameAddressOk("The Bungalow Long Beach", { name: "WHOLE FOODS MARKET", legal_name: "MRS GOOCHS NATURAL FOOD MARKETS INC" }), false);
  assert.equal(sameAddressOk("Everson Royce Bar", { name: "E.R.B.", legal_name: "EVERSON ROYCE LLC" }), true);
  assert.equal(sameAddressOk("Goldie's Sunken Bar", { name: "PROPER HOTEL", legal_name: "PROPER BEVERAGES LLC" }), true);
  assert.equal(sameAddressOk("Mexi", { name: "VINTRY LLC", legal_name: "VINTRY LLC" }), false);
});
