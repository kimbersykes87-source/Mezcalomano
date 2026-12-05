import test from "node:test";
import assert from "node:assert/strict";
import { vaAdapter, meAdapter, maStatewideAdapter, inAdapter, ksAdapter, ndAdapter, hiAdapter, vtAdapter, mtAdapter, ADAPTERS }
  from "../lib/licences/index.mjs";

const today = "2026-12-05";

// Rows shaped like the hand-downloaded files of 5 Dec 2026 (third pass), trimmed to the columns the adapters read.
// Business licensees only.

test("Virginia keeps active mixed beverage restaurants and hotels only", () => {
  const row = { "LICENSE #": "013063844", "ESTABLISHMENT TYPE": "Restaurant with Caterer", "MIXED BEVERAGE STATUS": "Active",
    "MIXED BEVERAGE EXPIRATION DATE": "12/31/2026", "FACILITY OR ESTABLISHMENT NAME": "Napa Kitchen", "COMPANY / APPLICANT NAME": "NKW1 LLC",
    ADDRESS: "15825 WC Main ST", CITY: "Midlothian", ZIP: "23113" };
  const r = vaAdapter(row, today);
  assert.equal(r.name, "Napa Kitchen");
  assert.equal(r.venue_type, null);
  assert.equal(r.licence_expires_on, "2026-12-31");
  assert.equal(vaAdapter({ ...row, "ESTABLISHMENT TYPE": "Hotel with Restaurant" }, today).venue_type, "restaurant");
  assert.equal(vaAdapter({ ...row, "MIXED BEVERAGE STATUS": "" }, today), null); // beer and wine only
  assert.equal(vaAdapter({ ...row, "ESTABLISHMENT TYPE": "Private Club" }, today), null);
});

test("Maine keeps agency liquor stores and on-premises spirits, lounges as bars", () => {
  const store = { "License Type": "Off-Premises: Agency Liquor Store", "Premises Type Name": "Agency Liquor Store", "License Status": "Active",
    "License Number": "AGN-01-100724", "Premises Name": "Rooper's", "Legal Entity Name": "Roopers, Inc.", "Premises Address Line 1": "686 MAIN ST",
    "Premises City/Town": "LEWISTON", "Premises Zip Code": "04240-5801", "License Expiration Date": "2027-10-17 00:00:00" };
  const r = meAdapter(store, today);
  assert.equal(r.venue_type, "store");
  assert.equal(r.zip, "04240");
  assert.equal(r.licence_expires_on, "2027-10-17");
  assert.equal(meAdapter({ ...store, "License Type": "On-Premises: Beer, Wine & Spirits", "Premises Type Name": "Class A Lounge" }, today).venue_type, "bar");
  assert.equal(meAdapter({ ...store, "License Type": "Reselling Agent" }, today), null);
  assert.equal(meAdapter({ ...store, "License Type": "On-Premises: Beer & Wine", "Premises Type Name": "Class A Restaurant" }, today), null);
});

test("Massachusetts statewide keeps all alcohol package stores and restaurants, leaves Boston to the Boston list", () => {
  const row = { LICENSE_NO: "00000-PK-0001", LICENSE_TYPE: "Off Premise Retail", EXPIRATION_STATUS: "Active", EXPIRATION_DATE: "2026-12-31 00:00:00",
    OFF_TYPE: "Package Store", OFF_CATEGORY: "All Alcoholic Beverages", ON_TYPE: "", ON_CATEGORY: "", DBA: "EXAMPLE WINE SHOP",
    BUSINESS_NAME: "Example Wine Shop Inc", ST_NO: "65", ADDRESS1: "Example Street", ADDRESS2: "", CITY: "Needham", ZIP: "2494" };
  const r = maStatewideAdapter(row, today);
  assert.equal(r.venue_type, "store");
  assert.equal(r.address, "65 Example Street");
  assert.equal(r.zip, "02494");
  assert.equal(maStatewideAdapter({ ...row, OFF_CATEGORY: "Wines and Malt" }, today), null);
  assert.equal(maStatewideAdapter({ ...row, CITY: "Boston" }, today), null);
  const rest = { ...row, OFF_TYPE: "", OFF_CATEGORY: "", ON_TYPE: "Restaurant", ON_CATEGORY: "All Alcoholic Beverages" };
  assert.equal(maStatewideAdapter(rest, today).venue_type, "restaurant");
  assert.equal(maStatewideAdapter({ ...rest, ON_TYPE: "Club" }, today), null);
  // The MA entry picks the adapter by part.
  assert.equal(ADAPTERS.MA({ ...row, _source: "statewide" }, today).licence_number, "00000-PK-0001");
});

test("Indiana keeps beer, wine and liquor package stores, restaurants and hotels", () => {
  const row = { "License No.": "RR0000001", "License Type": "Beer Wine & Liquor - Restaurant (210)", "License Status": "Active",
    "Expiration Date": "06/05/2027", Name: "Example Bistro LLC", DBA: "Example Bistro", Address: "100 Example St", "Line 2": "", City: "Indianapolis", Zip: "46202" };
  assert.equal(inAdapter(row, today).venue_type, "restaurant");
  assert.equal(inAdapter({ ...row, "License Type": "Beer Wine & Liquor - Package Store" }, today).venue_type, "store");
  assert.equal(inAdapter({ ...row, "License Type": "Beer Wine & Liquor - Drug Store" }, today), null);
  assert.equal(inAdapter({ ...row, "License Type": "Beer & Wine Retailer - Restaurant" }, today), null);
  assert.equal(inAdapter({ ...row, "License Status": "In Escrow" }, today), null);
});

test("Kansas splits its one-string address, double spaces inside the street included", () => {
  const row = { "License Type": "Retailer's License", "License Number": "01024001802", "Business Name": "State Street Liquors",
    Owner: "Black Jack Liquors LLC", Address: "110 S State Street  Iola KS  66749-3146  Allen", "License Effective To": "11/07/2028" };
  const r = ksAdapter(row, today);
  assert.deepEqual([r.address, r.city, r.zip, r.venue_type], ["110 S State Street", "Iola", "66749", "store"]);
  const r2 = ksAdapter({ ...row, Address: "602 E Santa Fe  Street  Ellinwood KS  67526  Barton" }, today);
  assert.deepEqual([r2.address, r2.city], ["602 E Santa Fe Street", "Ellinwood"]);
  assert.equal(ksAdapter({ ...row, "License Type": "Drinking Establishment" }, today).venue_type, null);
  assert.equal(ksAdapter({ ...row, "License Type": "Caterer" }, today), null);
  assert.equal(ksAdapter({ ...row, "License Effective To": "11/07/2025" }, today), null);
});

test("North Dakota and Maui rows from the converted PDFs", () => {
  const nd = { licence: "AA4221", legal_name: "001 LLC", dba: "FORT SALOON", address: "505 BROADWAY", city: "ABERCROMBIE", zip: "58001",
    expires: "12/31/2026", status: "Issued" };
  const r = ndAdapter(nd, today);
  assert.deepEqual([r.name, r.city, r.venue_type], ["FORT SALOON", "Abercrombie", null]);
  assert.equal(ndAdapter({ ...nd, status: "Pending" }, today), null);
  const hi = { lic: "106", trade_name: "7 POOLS LOUNGE", licensee: "HAOLEPINOS OF MAUI, INC.", location: "331 HOOKAHI STREET", town: "WAILUKU", class_kind: "DISP GEN" };
  assert.deepEqual([hiAdapter(hi, today).licence_number, hiAdapter(hi, today).venue_type], ["MAUI-106", "bar"]);
  assert.equal(hiAdapter({ ...hi, class_kind: "RET B/W" }, today), null);
});

test("Vermont and Montana agency store lists give stable store records", () => {
  const vt = vtAdapter({ name: "Pearl Street Beverage", address: "240 Pearl Street", city: "Burlington", zip: "05401" });
  assert.deepEqual([vt.licence_number, vt.venue_type], ["VT-802-PEARL-STREET-BEVERAGE-05401", "store"]);
  const mt = mtAdapter({ store_no: "193", city: "Bozeman", address: "2063 Oak St" });
  assert.deepEqual([mt.licence_number, mt.name, mt.venue_type], ["MT-AGENCY-193", "Agency Liquor Store Bozeman", "store"]);
});
