import test from "node:test";
import assert from "node:assert/strict";
import { gaAdapter, neAdapter, kyAdapter, maAdapter, mnAdapter, nvAdapter, njAdapter, paAdapter, miAdapter, splitAddress }
  from "../lib/licences/index.mjs";
import { rowsToObjects } from "../lib/licences/xlsx.mjs";

const today = "2026-12-05";

// Rows below are real rows from each source (5 Dec 2026), trimmed to the columns the adapters read. Business licensees only.
// NJ, PA and MI rows come from the agency files as researched the same day (those hosts refuse scripts; Kimber downloads them).

test("splitAddress splits one-line and two-line addresses, with a town hint when there is no comma", () => {
  assert.deepEqual(splitAddress("1350 N 48th St, Lincoln, NE 68504-3194"), { street: "1350 N 48th St", city: "Lincoln", zip: "68504" });
  assert.deepEqual(splitAddress("653 33rd Ave _x000D_\r\nColumbus, NE  68601-6425"), { street: "653 33rd Ave", city: "Columbus", zip: "68601" });
  assert.deepEqual(splitAddress("450 FIRST STREET HOBOKEN, NJ 07030", "HOBOKEN"), { street: "450 FIRST STREET", city: "HOBOKEN", zip: "07030" });
  assert.deepEqual(splitAddress("3450 SALMON ST 1ST FL, PHILADELPHIA PA 19134-6025"), { street: "3450 SALMON ST 1ST FL", city: "PHILADELPHIA", zip: "19134" });
  // NJ ABC report, Nov 2026 file: three lines, the last one "USA".
  assert.deepEqual(splitAddress("364 GROVE STREET  \r\nJERSEY CITY, NJ  07302\r\nUSA", "JERSEY CITY"), { street: "364 GROVE STREET", city: "JERSEY CITY", zip: "07302" });
});

test("rowsToObjects finds a header row below title lines", () => {
  const rows = [["Retail License Report"], ["November 04, 2026"], ["License Number", "License Type"], ["0905-44-001-012", "Plenary Retail Distribution License"]];
  assert.deepEqual(rowsToObjects(rows, /^License Number$/), [{ "License Number": "0905-44-001-012", "License Type": "Plenary Retail Distribution License" }]);
});

test("Georgia keeps active retail and on-premises accounts with the liquor flag", () => {
  const store = gaAdapter({ "License Type": "Retail", Beer: "True", Wine: "True", Liquor: "True", "License Number": "0115191",
    "Legal Name": "1509 PACKAGE LLC", Street: "1509 SAM NUNN BLVD", City: "PERRY", ZIP: "310692032", "Account Status": "Active" }, today);
  assert.equal(store.venue_type, "store");
  assert.equal(store.zip, "31069");
  assert.equal(store.city, "Perry");
  const bar = gaAdapter({ "License Type": "Consumption on Premises", Beer: "True", Wine: "True", Liquor: "True", "License Number": "0104138",
    "Legal Name": "K & C DEVELOPMENT GROUP, LLC.", Street: "2077 NORTHLAKE PKWY", City: "TUCKER", ZIP: "300845320", "Account Status": "Active" }, today);
  assert.equal(bar.venue_type, null);
  assert.equal(gaAdapter({ "License Type": "Retail", Liquor: "False", "License Number": "1", "Legal Name": "X", "Account Status": "Active" }, today), null);
  assert.equal(gaAdapter({ "License Type": "Brewpub", Beer: "True", Wine: "False", Liquor: "False", "License Number": "0207641",
    "Legal Name": "PIE SLINGERS PIZZERIA LLC", "Account Status": "Closed" }, today), null);
});

test("Nebraska keeps class D (store), C and I, splits the two-line address and reads Excel dates", () => {
  const d = neAdapter({ Class: "D", "License Number": "004469", "License State": "Active", "Trade Name": "Pump & Pantry 05",
    Address: "116 US Hwy 30 _x000D_\r\nChapman, NE  68827", City: "Chapman", Licensee: "BOSSELMAN PUMP & PANTRY INC",
    "Monthly Current Expiration Date": "46478" }, today);
  assert.equal(d.venue_type, "store");
  assert.equal(d.address, "116 US Hwy 30");
  assert.equal(d.zip, "68827");
  assert.equal(d.licence_expires_on, "2027-04-01");
  const c = neAdapter({ Class: "C", "License Number": "000001", "License State": "Active", "Trade Name": "Omaha Press Club",
    Address: "1620 Dodge St Ste 2200_x000D_\r\nOmaha, NE  68102-1561", City: "Omaha", Licensee: "OMAHA PRESS CLUB INC",
    "Monthly Current Expiration Date": "46661" }, today);
  assert.equal(c.venue_type, null);
  assert.equal(neAdapter({ Class: "W", "License Number": "003739", "License State": "Active", "Trade Name": "K & Z Distributing Co",
    Address: "6301 N 60th St _x000D_\r\nLincoln, NE  68507-3234", "Monthly Current Expiration Date": "46478" }, today), null);
});

test("Kentucky (Louisville) keeps quota package and retail drink licences with coordinates", () => {
  const s = kyAdapter({ LicenseNumber: "056-LP-187324", LicenseType: "Quota Retail Package License", Status: "Active", ExpiryDate: 1824955200000,
    DBA: "LIQUOR PALATE", Licensee: "Niyaa2019 L.L.C.", PremisesStreet: "3707 CHAMBERLAIN LANE SUITE 101A",
    PremisesCityState: "Brownsboro Farm, KY 40241", Latitude: 38.301516, Longitude: -85.545594 }, today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.zip, "40241");
  assert.equal(s.city, "Brownsboro Farm");
  assert.equal(s.lat, 38.301516);
  assert.ok(s.licence_expires_on > today);
  const r = kyAdapter({ LicenseNumber: "056-LD-191037", LicenseType: "Quota Retail Drink License", Status: "Active", ExpiryDate: 1824955200000,
    DBA: "Bandido Taqueria Mexicana", Licensee: "Bandido 8A, LLC", PremisesStreet: "2901 Goose Creek Rd Ste 105",
    PremisesCityState: "Barbourmeade, KY 40241", Latitude: 38.286351, Longitude: -85.577175 }, today);
  assert.equal(r.venue_type, null);
  assert.equal(r.name, "Bandido Taqueria Mexicana");
  assert.equal(kyAdapter({ LicenseNumber: "056-ISDWS-206931", LicenseType: "In-State Distilled Spirits Supplier's License", Status: "Active",
    DBA: "Blue Carbon Bourbon LLC" }, today), null);
  assert.equal(kyAdapter({ LicenseNumber: "X", LicenseType: "NQ4 Retail Malt Beverage Drink License", Status: "Active", DBA: "Y" }, today), null);
});

test("Massachusetts (Boston) keeps Retail All Alc. and all-alcohol on-premises, drops malt and wine and cordials", () => {
  const s = maAdapter({ license_num: "LB-636918", license_type: "Retail All Alc.", status: "Active", expires: "2027-12-31",
    business_name: "Patel Town Line Variety, Inc.", dba_name: "Town Line Variety", address: "138-  Tremont ST", city: "Brighton", zip: "02135" }, today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.address, "138 Tremont ST");
  assert.equal(s.name, "Town Line Variety");
  const r = maAdapter({ license_num: "LB-617278", license_type: "CV7 All Alc by Zip Restricted", status: "Active", expires: "2026-12-31",
    business_name: "378-380 Centre LLC", dba_name: "Behan Caffe", address: "380-  Centre ST", city: "Jamaica Plain", zip: "02130" }, today);
  assert.equal(r.venue_type, null);
  assert.equal(maAdapter({ license_num: "LB-311416", license_type: "CV7ALN - Neighborhood Restricted", status: "Active", expires: "2027-12-31",
    dba_name: "CASA VERDE", address: "711 Centre ST", city: "Jamaica Plain", zip: "02130" }, today).venue_type, null);
  assert.equal(maAdapter({ license_num: "LB-634532", license_type: "CV7 Malt Wine Liq by Zip Restricted", status: "Active",
    dba_name: "Klin Thai West Roxbury" }, today), null);
  assert.equal(maAdapter({ license_num: "LB-1", license_type: "Clb. All Alc.", status: "Active", dba_name: "A Club" }, today), null);
});

test("Minnesota (Minneapolis) keeps approved BLLiqOff and BLLiquor, drops wine", () => {
  const s = mnAdapter({ licenseNumber: "LIC351931", licenseType: "BLLiqOff", licenseStatus: "Approved", expirationDate: 1806623940000,
    licenseName: "Gopher Liquor", address: "335 MONROE ST NE", lat: 44.99431, long: -93.25206 }, today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.address, "335 Monroe St Ne");
  assert.equal(s.city, "Minneapolis");
  assert.equal(mnAdapter({ licenseNumber: "LIC399464", licenseType: "BLLiquor", licenseStatus: "Approved", expirationDate: 1806623999000,
    licenseName: "Boludo", address: "8 38TH ST W", lat: 44.93444, long: -93.27824 }, today).venue_type, null);
  assert.equal(mnAdapter({ licenseNumber: "LIC404929", licenseType: "BLWine", licenseStatus: "Approved", licenseName: "Clancey's" }, today), null);
});

test("Nevada (Las Vegas) keeps active L15 and L16 and drops expired ones", () => {
  const s = nvAdapter({ LICENSENO: "L15-00115", CATEGORY: "L15", LICSTATUS: "Active", EXPDTTM: 1806537600000, BUS_NAME: "COSTCO WHOLESALE 685",
    DBANAME: null, BUS_ADDRESS: "801 S Pavilion Center Dr", BUS_CITY: "Las Vegas", BUS_ZIP: "89144", _lat: 36.1628, _lng: -115.3330 }, today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.lat, 36.1628);
  assert.equal(nvAdapter({ LICENSENO: "L74-00007", CATEGORY: "L16", LICSTATUS: "Active", EXPDTTM: 1806537600000, BUS_NAME: "Alebrijes By Chef Paco",
    BUS_ADDRESS: "450 Fremont St 310", BUS_CITY: "Las Vegas", BUS_ZIP: "89101" }, today).venue_type, null);
  assert.equal(nvAdapter({ LICENSENO: "L70-00034", CATEGORY: "L16", LICSTATUS: "Active", EXPDTTM: 1790812800000,
    BUS_NAME: "Las Vegas Brewing Company" }, today), null);
  assert.equal(nvAdapter({ LICENSENO: "L10-1", CATEGORY: "L10", LICSTATUS: "Active", BUS_NAME: "Beer Shop" }, today), null);
});

test("New Jersey keeps plenary distribution (store) and consumption licences, drops inactive and limited", () => {
  const row = (o) => ({ "License Type": "Plenary Retail Distribution License", Establishment: "WINE DADS", Licensee: "WILLOW WINES LLC",
    "Inactivity Start Date": "", City: "HOBOKEN", "Premise Address": "341 14TH STREET\nHOBOKEN, NJ 07030", ...o });
  const s = njAdapter(row({ "License Number": "0905-44-004-002" }), today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.address, "341 14TH STREET");
  assert.equal(s.zip, "07030");
  assert.equal(njAdapter(row({ "License Number": "2", "License Type": "Plenary Retail Consumption License with Broad C" }), today).venue_type, null);
  assert.equal(njAdapter(row({ "License Number": "3", "Inactivity Start Date": "45000" }), today), null);
  assert.equal(njAdapter(row({ "License Number": "4", "License Type": "Limited Retail Distribution License" }), today), null);
  assert.equal(njAdapter(row({ "License Number": "5", "License Type": "Club License" }), today), null);
});

test("Pennsylvania keeps active restaurant and hotel liquor licences only (control state)", () => {
  const row = (o) => ({ "License Number": "R12427", "License Type": "Restaurant (Liquor)", Status: "Active", Licensee: "MIRRIC ENTERTAINMENT, LLC",
    Premises: "MIRRIC ENTERTAINMENT, LLC", "Premises Address": "100 WATERFRONT DR, PITTSBURGH PA 15222-4702", "Expiration Date": "May 31,2027", ...o });
  const r = paAdapter(row({}), today);
  assert.equal(r.venue_type, null);
  assert.equal(r.licence_expires_on, "2027-05-31");
  assert.equal(r.city, "Pittsburgh");
  assert.equal(paAdapter(row({ "License Type": "Hotel (Liquor)" }), today).venue_type, "restaurant");
  assert.equal(paAdapter(row({ Status: "Expired" }), today), null);
  assert.equal(paAdapter(row({ "License Type": "Distributor (Malt)" }), today), null);
  assert.equal(paAdapter(row({ "License Type": "Club (Liquor)" }), today), null);
});

test("Michigan keeps SDD (store) and Class C, drops SDM", () => {
  const row = (o) => ({ "Account Name": "B'S BEVERAGE HOUSE, INC.", DBA: "BEVERAGE WAREHOUSE", Address: "31111 Greenfield Rd, Beverly Hills, MI 48025-5658",
    Group: "Retail - Off Premises", Subtype: "Specially Designated Distributor", Status: "Active", Number: "L-000223352", ...o });
  const s = miAdapter(row({}), today);
  assert.equal(s.venue_type, "store");
  assert.equal(s.city, "Beverly Hills");
  assert.equal(miAdapter(row({ Number: "L-000477520", Group: "Retail - On Premises", Subtype: "Class C" }), today).venue_type, null);
  assert.equal(miAdapter(row({ Number: "L-1", Subtype: "Specially Designated Merchant" }), today), null);
  assert.equal(miAdapter(row({ Number: "L-2", Status: "Escrow" }), today), null);
  // Workbook layout of 5 Dec 2026: the class sits in "Type (Deprecated)", Subtype is a qualifier.
  const wb = (o) => row({ "Type (Deprecated)": "Specially Designated Distributor Resort", Subtype: "Resort", ...o });
  assert.equal(miAdapter(wb({}), today).venue_type, "store");
  assert.equal(miAdapter(wb({ "Type (Deprecated)": "Class C", Subtype: "Regular" }), today).venue_type, null);
  assert.equal(miAdapter(wb({ "Type (Deprecated)": "Specially Designated Merchant", Subtype: "N/A" }), today), null);
});
