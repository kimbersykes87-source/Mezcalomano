import test from "node:test";
import assert from "node:assert/strict";
import { flAdapter, dcAdapter, waAdapter, okAdapter, mdAdapter, ilAdapter, wiAdapter } from "../lib/licences/index.mjs";
import { parseSheet } from "../lib/licences/xlsx.mjs";
import { linkPlace } from "../lib/licence_link.mjs";

const today = "2026-11-30";

// Rows below are real rows from each agency file, trimmed to the columns the adapters read.

test("Florida maps series 3PS to store and 4COP to bar, S modifier to restaurant, and drops clubs and inactive", () => {
  const row = (o) => ({ "Location Address 1": "5394 PALM AVE", "Location City": "HIALEAH", "Location ZIP": "33012", DBA: "TONYS LIQUORS",
    "Owner Name": "LAS VILLAS INC", "Primary Status": "20", "Expiration Date": "03/31/2027", ...o });
  const store = flAdapter(row({ "License Number": "BEV2300433", Series: "3PS" }), today);
  assert.equal(store.venue_type, "store");
  assert.equal(store.licence_expires_on, "2027-03-31");
  assert.equal(store.city, "Hialeah");
  assert.equal(flAdapter(row({ "License Number": "B3", Series: "4COP", Modifier: "" }), today).venue_type, "bar");
  assert.equal(flAdapter(row({ "License Number": "B2", Series: "4COP", Modifier: "SRX" }), today).venue_type, "restaurant");
  assert.equal(flAdapter(row({ "License Number": "BEV1100103", Series: "11AL" }), today), null);
  assert.equal(flAdapter(row({ "License Number": "B4", Series: "4COP", "Primary Status": "30" }), today), null);
});

test("Florida plain 4COP allows package sales and links to a shop; special 4COP and series 5 to 8 do not", () => {
  const row = (o) => ({ "Location Address 1": "1646 SW 27 AVENUE", "Location City": "MIAMI", "Location ZIP": "33145", DBA: "JENSENS LIQUORS",
    "Owner Name": "JENSENS LIQUORS INC", "Primary Status": "20", "Expiration Date": "03/31/2027", ...o });
  const quota = flAdapter(row({ "License Number": "BEV2301825", Series: "4COP" }), today);
  assert.equal(quota.venue_type, "bar");
  assert.equal(quota.package_sales, true);
  assert.equal(flAdapter(row({ "License Number": "B5", Series: "4COP", Modifier: "SFS" }), today).package_sales, undefined);
  assert.equal(flAdapter(row({ "License Number": "B6", Series: "5COP" }), today).package_sales, undefined);
  const shop = { name: "Jensen's Liquors", address: "1646 SW 27th Ave, Miami, FL 33145-2045", venue_type: "store" };
  const res = linkPlace(shop, [quota]);
  assert.equal(res.how, "same_address");
  assert.equal(res.licence.licence_number, "BEV2301825");
  const special = flAdapter(row({ "License Number": "B7", Series: "4COP", Modifier: "SFS" }), today);
  assert.equal(linkPlace(shop, [special]).how, "other_type");
});

test("DC keeps active retail class C venues with coordinates and drops delivery and clubs", () => {
  const base = { LICENSE: "R1", TRADE_NAME: "Cafe", CLASS: "C", ADDRESS: "1515 3RD STREET NW", ZIPCODE: "20001", STATUS: "ACTIVE",
    EXPIRATION_DATE: "2028/09/30 04:00:00+00", LONGITUDE: "-77.01487209", LATITUDE: "38.91010368" };
  const r = dcAdapter({ ...base, TYPE: "Restaurant" }, today);
  assert.equal(r.venue_type, "restaurant");
  assert.equal(r.licence_expires_on, "2028-09-30");
  assert.equal(r.lat, 38.91010368);
  assert.equal(dcAdapter({ ...base, TYPE: "Third-Party Delivery" }, today), null);
  assert.equal(dcAdapter({ ...base, LICENSE: "ABRA-000001", TYPE: "Club", TRADE_NAME: "National Press Club" }, today), null);
});

test("Washington keeps spirits restaurants and drops beer and wine only licences", () => {
  const kbbq = waAdapter({ Tradename: "#K-STREET KBBQ    ", "License Number": "433723", "Loc Address": "7430 164TH AVE NE STE B103  ",
    "Loc City": "REDMOND   ", "Loc Zip": "98052  ", "Expire Date": "20261231", Privilege: "SPIRITS/BR/WN REST SERVICE BAR  ",
    Status: "ACTIVE (ISSUED)", Licensee: "BORN 1 LLC" }, today);
  assert.equal(kbbq.venue_type, "restaurant");
  assert.equal(kbbq.zip, "98052");
  assert.equal(kbbq.licence_expires_on, "2026-12-31");
  assert.equal(waAdapter({ Tradename: "X", "License Number": "409730", "Loc Address": "1 A ST", "Loc City": "DUVALL", "Loc Zip": "98019",
    "Expire Date": "20270131", Privilege: "BEER/WINE REST - BEER/WINE", Status: "ACTIVE (ISSUED)" }, today), null);
  assert.equal(waAdapter({ Tradename: "#1 MARKET", "License Numner": "402462", "Loc Address": "1 A ST", "Loc City": "PORT ORCHARD", "Loc Zip": "98366",
    "Expire Date": "20270131", Privilege: "BEER/WINE SPECIALTY SHOP", Status: "ACTIVE (ISSUED)" }, today), null);
});

test("Oklahoma maps each list to a type and converts Excel serial expiry dates", () => {
  const mixed = okAdapter({ _list: "mixed_beverage", "License #": "MXB-25-000027", "DBA NAME": "1942 Tacos & Tequila", "FULL ADDRESS": "2164  24th Ave",
    CITY: "Norman", ZIP: "73069", "DATE EXPIRATION": "46417" }, today);
  assert.equal(mixed.venue_type, null);
  assert.equal(mixed.licence_expires_on, "2027-01-30");
  assert.equal(mixed.address, "2164 24th Ave");
  assert.equal(okAdapter({ _list: "hotel_beverage", "License #": "955728", "DBA NAME": "NATIONAL", "STREET NBR": "120 N Robinson Ave  400",
    CITY: "OKLAHOMA CITY", ZIP: "73102", "DATE EXPIRATION": "46446" }, today).venue_type, "restaurant");
  assert.equal(okAdapter({ _list: "retail_spirits", "License #": "680194", "DBA NAME": "69 Liquor", "STREET NBR": "1226 W GENTRY AVENUE",
    CITY: "CHECOTAH", ZIP: "74426", "DATE EXPIRATION": "46545" }, today).venue_type, "store");
});

test("Maryland reads Montgomery County coordinates and Baltimore City epoch expiry", () => {
  const mc = mdAdapter({ _source: "montgomery", licensee_name: "SISTERS THAI", street: "7995 TUCKERMAN LANE", city: "POTOMAC", zip: "20854",
    licensee_number: "BBWLHR2435544", licenseclass: "B", licensetype: "BWL", account_name: "LUCKDEE LLC",
    location: { latitude: "39.0412", longitude: "-77.15858" } }, today);
  assert.equal(mc.venue_type, "restaurant");
  assert.equal(mc.lat, 39.0412);
  const bc = mdAdapter({ _source: "baltimore", SubClass: "BWL", LicenseClass: "LA", LicenseNumber: "001", LicenseEndDate: 1809057600000,
    LicenseStatus: "Renewed", TradeName: "GAYETY LIQUORS", CorpName: "AR FAMILY MANAGEMENT, INC.", EstablishmentDesc: "Package goods only",
    AddrStreet: "412 BALTIMORE STREET EAST", AddrZip: "21202" }, today);
  assert.equal(bc.venue_type, "store");
  assert.equal(bc.licence_number, "BC-LA-001");
  assert.equal(bc.licence_expires_on, "2027-04-30");
  assert.equal(mdAdapter({ _source: "baltimore", SubClass: "BWL", LicenseClass: "LA", LicenseNumber: "002", LicenseEndDate: 1809057600000,
    LicenseStatus: "Closed", TradeName: "X", EstablishmentDesc: "Package goods only" }, today), null);
});

test("Chicago keeps package goods as store and incidental consumption as unknown type", () => {
  const store = ilAdapter({ license_number: "2563482", license_description: "Package Goods", license_status: "AAI",
    expiration_date: "2028-05-15T00:00:00.000", legal_name: "DIVERSEY WINE LLC", doing_business_as_name: "DIVERSEY WINE",
    address: "3023 W DIVERSEY AVE 1", city: "Chicago", zip_code: "60647", latitude: "41.9319450729", longitude: "-87.7035180526" }, today);
  assert.equal(store.venue_type, "store");
  assert.equal(store.licence_number, "CHI-2563482");
  assert.equal(store.lat, 41.9319450729);
  const brew = ilAdapter({ license_number: "2647350", license_description: "Consumption on Premises - Incidental Activity", license_status: "AAI",
    expiration_date: "2028-04-15T00:00:00.000", legal_name: "RIVER NORTH BREWPUB LLC", doing_business_as_name: "CRUSHED BY GIANTS",
    address: "600 N MICHIGAN AVE 2 210", city: "Chicago", zip_code: "60611" }, today);
  assert.equal(brew.venue_type, null);
  assert.equal(ilAdapter({ license_number: "1", license_description: "Package Goods", license_status: "REV" }, today), null);
});

test("Milwaukee keeps class A liquor as store, builds the address and has no zip", () => {
  const r = wiAdapter({ EXP_DATE: "2027-10-22", CORP_NAME: "AARYAN, LLC", TRADE_NAME: "HAMPTON BEVERAGE II", TAXKEY_NUMBER: "0400039100",
    HOUSE_NR: "8608", SDIR: "N", STREET: "107TH", STTYPE: "ST", LIC_TYPE: "ALQML", "License Type Full Name": "Class A Malt & Class A Liquor License" }, today);
  assert.equal(r.venue_type, "store");
  assert.equal(r.address, "8608 N 107TH ST");
  assert.equal(r.city, "Milwaukee");
  assert.equal(wiAdapter({ EXP_DATE: "2027-11-10", TRADE_NAME: "On Tap", HOUSE_NR: "1203", LIC_TYPE: "BTAVN" }, today).venue_type, null);
  assert.equal(wiAdapter({ EXP_DATE: "2027-11-10", TRADE_NAME: "X", HOUSE_NR: "1", LIC_TYPE: "ABEER" }, today), null);
});

test("xlsx sheet parser resolves shared strings and returns rows of cells", () => {
  const shared = "<sst><si><t>Name</t></si><si><t>Zip</t></si><si><t>Joe's Bar</t></si></sst>";
  const sheet = '<worksheet><sheetData><row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c></row>' +
    '<row r="2"><c r="A2" t="s"><v>2</v></c><c r="B2"><v>98052</v></c></row></sheetData></worksheet>';
  const rows = parseSheet(sheet, shared);
  assert.deepEqual(rows[0], ["Name", "Zip"]);
  assert.equal(rows[1][0], "Joe's Bar");
  assert.equal(String(rows[1][1]), "98052");
});
