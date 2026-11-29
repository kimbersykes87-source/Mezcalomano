import test from "node:test";
import assert from "node:assert/strict";
import { addressKey, sameAddressOk } from "../lib/address.mjs";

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
