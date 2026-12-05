import test from "node:test";
import assert from "node:assert/strict";
import { ADAPTERS, wiDorAdapter, azAdapter } from "../lib/licences/index.mjs";

const today = "2026-12-05";

// Rows shaped like the sources on 5 Dec 2026 (WI Department of Revenue search JSON, Phoenix liquor map service),
// trimmed to the columns the adapters read. Business names only.

const wi = (o) => ({ AL: 0, BL: 0, AB: 0, BB: 0, AC: 0, CW: 0, municipality: "MADISON", munitype: "CITY", city: "MADISON",
  zip: "53703", address: "402 STATE ST", businessName: "BADGER LIQUOR", entityName: "STATE STREET LIQUOR LLC",
  expireDate: "2027-06-30 00:00:00.0", ...o });

test("Wisconsin DOR keeps Class A and Class B liquor and builds a stable number", () => {
  const store = wiDorAdapter(wi({ AL: 1, AB: 1 }), today);
  assert.equal(store.venue_type, "store");
  assert.equal(store.licence_number, "DOR-MADISON-53703-402-STATE-ST");
  assert.equal(store.licence_type, "Class A liquor");
  assert.equal(store.licence_expires_on, "2027-06-30");
  assert.equal(store.city, "Madison");
  const bar = wiDorAdapter(wi({ BL: 1, BB: 1, address: "101 GRAHAM AVE.", businessName: "THE DISTRICT" }), today);
  assert.equal(bar.venue_type, null);
  assert.equal(bar.licence_number, "DOR-MADISON-53703-101-GRAHAM-AVE");
});

test("Wisconsin DOR drops beer, wine and cider only, lapsed rows and Milwaukee city", () => {
  assert.equal(wiDorAdapter(wi({ BB: 1, CW: 1 }), today), null);
  assert.equal(wiDorAdapter(wi({ AL: 1, expireDate: "2026-06-30 00:00:00.0" }), today), null);
  assert.equal(wiDorAdapter(wi({ BL: 1, municipality: "MILWAUKEE", city: "MILWAUKEE" }), today), null);
  // The Town of Milwaukee is not the city, so it stays.
  assert.ok(wiDorAdapter(wi({ BL: 1, municipality: "MILWAUKEE", munitype: "TOWN" }), today));
});

test("ADAPTERS.WI sends each part to its own adapter", () => {
  assert.equal(ADAPTERS.WI({ ...wi({ AL: 1 }), _source: "dor" }, today).licence_number, "DOR-MADISON-53703-402-STATE-ST");
  const mke = ADAPTERS.WI({ _source: "mke", LIC_TYPE: "ALQ", EXP_DATE: "2027-06-30", HOUSE_NR: "100", STREET: "BRADY", STTYPE: "ST",
    TAXKEY_NUMBER: "123", TRADE_NAME: "SHOP", "License Type Full Name": "Class A Liquor" }, today);
  assert.equal(mke.licence_number, "MKE-ALQ-123-100");
});

const az = (o) => ({ LICENSE_SERIES: 6, LICENSE_TYPE: "Bar", LICENSE_STATUS: "ACTIVE", STATE_LICENSE: "06070062",
  BUSINESS_NAME: "BARCOA", BUSINESS_ADDRESS: "829 N 1ST AVE", ZIP_CODE: "85003", _lat: 33.457, _lng: -112.075, ...o });

test("Phoenix keeps spirits series and never reads the agent name", () => {
  const bar = azAdapter(az({ AGENT_NAME: "A PERSON" }));
  assert.equal(bar.licence_state, "AZ");
  assert.equal(bar.licence_number, "06070062");
  assert.equal(bar.licence_type, "Series 6 Bar");
  assert.equal(bar.legal_name, null);
  assert.equal(bar.city, "Phoenix");
  assert.equal(bar.lat, 33.457);
  assert.equal(azAdapter(az({ LICENSE_SERIES: 9, LICENSE_TYPE: "Liquor Store" })).venue_type, "store");
  assert.equal(azAdapter(az({ LICENSE_SERIES: 12, LICENSE_TYPE: "Restaurant" })).venue_type, "restaurant");
  assert.equal(azAdapter(az({ LICENSE_SERIES: 7, LICENSE_TYPE: "Beer and Wine Bar" })), null);
  assert.equal(azAdapter(az({ LICENSE_STATUS: "PENDING" })), null);
});
