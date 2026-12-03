import test from "node:test";
import assert from "node:assert/strict";
import { orAdapter, moAdapter, ctAdapter } from "../lib/licences/index.mjs";

const today = "2026-11-30";

test("Oregon keeps active full on-premises licences and parses the street and zip", () => {
  const r = orAdapter({ license_number: "326904", trade_name: "CIRCLE INN TAVERN", licensee_name: "WING HANG INC",
    license_type: "FULL ON-PREMISES SALES - COMMERCIAL", license_expired: "No", license_expires: "2027-03-31",
    physical_address: "3007 PACIFIC AVE FOREST GROVE OR  97116-1849", city: "FOREST GROVE" }, today);
  assert.equal(r.address, "3007 PACIFIC AVE");
  assert.equal(r.zip, "97116");
  assert.equal(orAdapter({ license_number: "1", trade_name: "X", license_type: "OFF-PREMISES SALES", license_expired: "No", physical_address: "", city: "" }, today), null);
});

test("Missouri maps package liquor to store and by-the-drink to restaurant, in-state only", () => {
  assert.equal(moAdapter({ state: "Missouri", primary_type: "Original Package Liquor", primary_license: "1", dbaname: "A", street_number: "1", street: "MAIN", city: "X", zipcode: "63101" }, today).venue_type, "store");
  assert.equal(moAdapter({ state: "Missouri", primary_type: "Retail by Drink", primary_license: "2", dbaname: "B" }, today).venue_type, "restaurant");
  assert.equal(moAdapter({ state: "Florida", primary_type: "Retail by Drink", primary_license: "3", dbaname: "C" }, today), null);
});

test("Connecticut keeps active package stores, restaurants, cafes and taverns", () => {
  const r = ctAdapter({ dba: "MONACO'S RISTORANTE", backer: "MONACO'S RISTORANTE INC", permit_address: "380 MAIN ST", permit_city: "WINSTED",
    permit_zip: "06098-1640", credential: "LIR.0014015", expire_date: "04/03/2027", status: "ACTIVE" }, today);
  assert.equal(r.venue_type, "restaurant");
  assert.equal(r.zip, "06098");
  assert.equal(ctAdapter({ dba: "X", credential: "LBD.1", status: "ACTIVE" }, today), null);
});

import { sameAddressOk } from "../lib/address.mjs";
test("same address needs a shared distinctive word, not just 'liquor'", () => {
  assert.equal(sameAddressOk("The Liquor Bros", { name: "LENAS LIQUOR" }), false);
  assert.equal(sameAddressOk("Barmy Wines & Liquors", { name: "Barmy Wine and Liquors" }), true);
  assert.equal(sameAddressOk("Rooftop Bar", { name: "GRAND HOTEL" }), true);
});
