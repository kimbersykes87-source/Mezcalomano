// Licence list adapters for the pilot states (plan v3, Phase 1).
// Each adapter turns one raw row into a common record, or null when the row is not a retail venue
// we want (grocery, convenience, wholesale, delivery, temporary, inactive). Pure functions, no network.
// Output: { licence_state, licence_number, licence_type, licence_status, licence_expires_on,
//           name, dba, address, city, zip, lat, lng, venue_type }
// venue_type is 'store', 'bar', 'restaurant' or null when the licence alone cannot say.

const clean = (v) => String(v ?? "").replace(/\s+/g, " ").trim();
const title = (v) => clean(v).toLowerCase().replace(/\b[a-z]/g, (c) => c.toUpperCase());
const dateOnly = (v) => {
  const s = clean(v);
  if (!s) return null;
  // California ABC writes "31-DEC-2026".
  const mon = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/);
  const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  if (mon && MONTHS.includes(mon[2].toUpperCase()))
    return `${mon[3]}-${String(MONTHS.indexOf(mon[2].toUpperCase()) + 1).padStart(2, "0")}-${mon[1].padStart(2, "0")}`;
  const m = s.match(/^(\d{4})[-/](\d{2})[-/](\d{2})/) || s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (!m) return null;
  return m[1].length === 4 ? `${m[1]}-${m[2]}-${m[3]}` : `${m[3]}-${m[1].padStart(2, "0")}-${m[2].padStart(2, "0")}`;
};
const activeByDate = (iso, today) => (iso ? iso >= today : true);

function base(state, number, type, status, expires, name, dba, address, city, zip, lat, lng, venueType) {
  const nm = clean(dba) || clean(name);
  if (!nm || !number) return null;
  return {
    licence_state: state, licence_number: clean(number), licence_type: type, licence_status: status,
    licence_expires_on: expires, name: nm, legal_name: clean(name) || null,
    address: clean(address) || null, city: title(city) || null, zip: clean(zip).slice(0, 5) || null,
    lat: Number.isFinite(lat) ? lat : null, lng: Number.isFinite(lng) ? lng : null, venue_type: venueType,
  };
}

// New York. Dataset 9s3h-dpkz (active list). Keep stores, restaurants, bars, clubs, hotels.
const NY_KEEP = new Map([
  ["liquor store", "store"], ["restaurant", "restaurant"], ["food & beverage business", "restaurant"],
  ["additional bar", "bar"], ["club", "bar"], ["hotel", "restaurant"],
  ["tavern", "bar"], ["bar", "bar"],
]);
export function nyAdapter(row, today) {
  const desc = clean(row.description).toLowerCase();
  if (!NY_KEEP.has(desc)) return null;
  const expires = dateOnly(row.expirationdate);
  if (!activeByDate(expires, today)) return null;
  const coords = row.georeference?.coordinates;
  return base("NY", row.licensepermitid, clean(row.description), "active", expires, row.legalname, row.dba,
    row.actualaddressofpremises, row.city, row.zipcode,
    coords ? Number(coords[1]) : NaN, coords ? Number(coords[0]) : NaN, NY_KEEP.get(desc));
}

// Texas. Dataset 7hf9-qc9f on data.texas.gov. P = package store, MB = mixed beverage (bars and restaurants).
// Codes beyond these two are beer and wine or non retail and are dropped. Confirm against the TABC code list.
const TX_KEEP = new Map([["P", "store"], ["MB", null]]);
export function txAdapter(row, today) {
  const code = clean(row.license_type).toUpperCase();
  if (!TX_KEEP.has(code)) return null;
  const status = clean(row.license_status).toLowerCase();
  if (status && !/^(active|a|in effect)/.test(status) && !/active/.test(clean(row.primary_status).toLowerCase())) return null;
  const expires = dateOnly(row.expiration_date);
  if (!activeByDate(expires, today)) return null;
  return base("TX", row.license_id, code, "active", expires, row.owner, row.trade_name,
    row.address, row.city, row.zip, NaN, NaN, TX_KEEP.get(code));
}

// California. ABC Daily Data Export. 21 off sale general, 47 on sale general eating place, 48 on sale general public premises.
const CA_KEEP = new Map([["21", "store"], ["47", "restaurant"], ["48", "bar"]]);
export function caAdapter(row, today) {
  const code = clean(row["License Type"]);
  if (!CA_KEEP.has(code)) return null;
  if (clean(row["Lic or App"]).toUpperCase() !== "LIC" || clean(row["Type Status"]).toUpperCase() !== "ACTIVE") return null;
  const expires = dateOnly(row["Expir Date"]) || (/^\d{8}$/.test(clean(row["Expir Date"]))
    ? `${clean(row["Expir Date"]).slice(0, 4)}-${clean(row["Expir Date"]).slice(4, 6)}-${clean(row["Expir Date"]).slice(6, 8)}` : null);
  if (!activeByDate(expires, today)) return null;
  return base("CA", `${code}-${clean(row["File Number"])}`, code, "active", expires, row["Primary Name"], row["DBA Name"],
    clean(row[" Prem Addr 1"] ?? row["Prem Addr 1"]), row[" Prem City"] ?? row["Prem City"],
    row[" Prem Zip"] ?? row["Prem Zip"], NaN, NaN, CA_KEEP.get(code));
}

// Colorado. Dataset ier5-5ms2 (active list, public domain). Drop delivery, manufacturing, wholesale and event permits.
export function coAdapter(row, today) {
  const t = clean(row.license_type).toLowerCase();
  let venue = null;
  if (/^retail liquor store/.test(t)) venue = "store";
  else if (/^tavern/.test(t)) venue = "bar";
  else if (/^(hotel and restaurant|hotel & restaurant|restaurant|club|arts|racetrack|optional premises|beer and wine)/.test(t)) venue = "restaurant";
  if (!venue || /delivery|permit|wholesale|manufactur/.test(t)) return null;
  const expires = dateOnly(row.expiration);
  if (!activeByDate(expires, today)) return null;
  const c = row.location?.coordinates;
  return base("CO", row.license_number, clean(row.license_type), "active", expires, row.licensee_name, row.doing_business_as,
    row.street_address, row.city, row.zip, c ? Number(c[1]) : NaN, c ? Number(c[0]) : NaN, venue);
}

// Oregon. OLCC dataset srxe-qkm2. Spirits retail in Oregon is the state's own agency stores (not licensees), so only
// full on-premises licences are kept; they cannot tell a bar from a restaurant.
export function orAdapter(row, today) {
  const t = clean(row.license_type).toUpperCase();
  if (clean(row.license_expired) !== "No" || !/^FULL ON-PREMISES SALES - (COMMERCIAL|OTHER PUBLIC LOCATIONS)/.test(t)) return null;
  const expires = dateOnly(row.license_expires);
  if (!activeByDate(expires, today)) return null;
  const a = clean(row.physical_address);
  const zip = (a.match(/\b(\d{5})(-\d{4})?\s*$/) || [])[1] || "";
  const street = a.replace(new RegExp(`\\s+${clean(row.city)}\\s+OR\\s+.*$`, "i"), "");
  return base("OR", row.license_number, t, "active", expires, row.licensee_name, row.trade_name, street, row.city, zip, NaN, NaN, "restaurant");
}

// Missouri. Dataset yyhn-562y (active alcohol licences). Original package liquor = store (includes grocery and fuel);
// retail by the drink = bar or restaurant.
export function moAdapter(row, today) {
  if (clean(row.state) !== "Missouri") return null;
  const t = clean(row.primary_type);
  let venue = null;
  if (t === "Original Package Liquor") venue = "store";
  else if (/^Retail by Drink( - Resort)?$/.test(t)) venue = "restaurant";
  if (!venue) return null;
  return base("MO", row.primary_license, t, "active", null, row.licensee, row.dbaname,
    `${clean(row.street_number)} ${clean(row.street)}`, row.city, row.zipcode, NaN, NaN, venue);
}

// Connecticut. Dataset gwv2-eswx (liquor permits). Prefix: LIP package store, LIR restaurant, LCA cafe, LTR tavern,
// LIH hotel, LIC club.
const CT_KEEP = new Map([["LIP", "store"], ["LIR", "restaurant"], ["LCA", "bar"], ["LTR", "bar"], ["LIH", "restaurant"], ["LIC", "bar"]]);
export function ctAdapter(row, today) {
  const pre = clean(row.credential).slice(0, 3);
  if (clean(row.status) !== "ACTIVE" || !CT_KEEP.has(pre)) return null;
  const expires = dateOnly(row.expire_date);
  if (!activeByDate(expires, today)) return null;
  return base("CT", row.credential, pre, "active", expires, row.backer, row.dba, row.permit_address || row.backer_address,
    row.permit_city || row.backer_city, row.permit_zip || row.backer_zip, NaN, NaN, CT_KEEP.get(pre));
}

export const ADAPTERS = { NY: nyAdapter, TX: txAdapter, CA: caAdapter, CO: coAdapter, OR: orAdapter, MO: moAdapter, CT: ctAdapter };

// ---- Licence states added 2026-12-01 (doc VENUES_LICENCE_SOURCES_2026-12-01). Only licences that allow spirits are kept:
// beer and wine only, grocery, caterer, club, wholesale, manufacturer, delivery and temporary licences are dropped.

// Excel serial day (1900 system) to ISO date.
const excelDate = (v) => {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 20000 || n > 80000) return dateOnly(v);
  return new Date(Date.UTC(1899, 11, 30) + n * 86400000).toISOString().slice(0, 10);
};
const ymd = (v) => { const s = clean(v); return /^\d{8}$/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : dateOnly(s); };

// Florida. DBPR "Retail Alcoholic Beverage Licenses" extract bd4006lic.csv (daily). Status 20 current, 21 temporary certificate.
// Series 3*PS package store with liquor; 4COP to 8COP quota and special liquor licences for on-premises consumption.
// A modifier starting with S marks a special licence (SFS food service, SH hotel and others), so a restaurant.
// A plain 4COP (quota licence, no modifier) also allows package sales, so many liquor shops hold one: it is marked
// package_sales and links to a shop as well as a bar. Special licences (S modifiers) do not allow package sales of spirits.
export function flAdapter(row, today) {
  const series = clean(row.Series).toUpperCase();
  const mod = clean(row.Modifier).toUpperCase();
  if (!["20", "21"].includes(clean(row["Primary Status"]))) return null;
  let venue;
  if (/^3[A-D]?PS$/.test(series)) venue = "store";
  else if (/^[4-8]COP$/.test(series)) venue = mod.startsWith("S") ? "restaurant" : "bar";
  else return null;
  const expires = dateOnly(row["Expiration Date"]);
  if (!activeByDate(expires, today)) return null;
  const addr = [row["Location Address 1"], row["Location Address 2"]].map(clean).filter(Boolean).join(" ");
  const lic = base("FL", row["License Number"], `${series}${mod ? " " + mod : ""}`, "active", expires, row["Owner Name"], row.DBA,
    addr, row["Location City"], row["Location ZIP"], NaN, NaN, venue);
  if (lic && series === "4COP" && !mod) lic.package_sales = true;
  return lic;
}

// District of Columbia. ABCA "Alcohol License Business Locations" (opendata.dc.gov, CC BY 4.0). Class A liquor store,
// Class C on-premises with liquor. Class B (grocery beer and wine) and D (beer and wine on premises) are dropped.
const DC_ON = new Map([["restaurant", "restaurant"], ["hotel", "restaurant"], ["tavern", "bar"], ["nightclub", "bar"], ["multipurpose", "bar"]]);
export function dcAdapter(row, today) {
  if (clean(row.STATUS).toUpperCase() !== "ACTIVE") return null;
  const cls = clean(row.CLASS).toUpperCase(), type = clean(row.TYPE).toLowerCase();
  let venue = null;
  if (cls === "A" && type === "retail - liquor store") venue = "store";
  else if (cls === "C" && DC_ON.has(type)) venue = DC_ON.get(type);
  if (!venue) return null;
  const expires = dateOnly(row.EXPIRATION_DATE);
  if (!activeByDate(expires, today)) return null;
  return base("DC", row.LICENSE, clean(row.TYPE), "active", expires, row.APPLICANT, row.TRADE_NAME, row.ADDRESS, "Washington",
    row.ZIPCODE, Number(row.LATITUDE), Number(row.LONGITUDE), venue);
}

// Washington. LCB "Frequently Requested Lists": On Premise and Off Premise licensee workbooks (weekly). Spirits restaurant
// lounges and service bars, hotels and nightclubs are kept on premises; spirits retailers (including former state and contract
// stores) off premises. Private clubs, beer and wine privileges and grocery beer and wine are dropped.
export function waAdapter(row, today) {
  const priv = clean(row.Privilege).toUpperCase();
  if (clean(row.Status).toUpperCase() !== "ACTIVE (ISSUED)") return null;
  let venue = null;
  if (/^SPIRITS\/BR\/WN REST (LOUNGE|SERVICE BAR)/.test(priv) || priv === "HOTEL") venue = "restaurant";
  else if (priv === "NIGHTCLUB") venue = "bar";
  else if (/^(CLS |SLS )?SPIRITS RETAILER$/.test(priv) || /^COMBO SPECIALTY OFF PREM S\/B\/W/.test(priv)) venue = "store";
  if (!venue) return null;
  const expires = ymd(row["Expire Date"]);
  if (!activeByDate(expires, today)) return null;
  const addr = [row["Loc Address"], row["Loc Room"]].map(clean).filter(Boolean).join(" ");
  return base("WA", row["License Number"] ?? row["License Numner"], priv, "active", expires, row.Licensee, row.Tradename,
    addr, row["Loc City"], row["Loc Zip"], NaN, NaN, venue);
}

// Oklahoma. ABLE "Listing of Licensees by License Type" (monthly workbooks). The list file decides the type, passed in as
// row._list: mixed_beverage (bars and restaurants, cannot tell which), hotel_beverage, retail_spirits.
const OK_LIST = new Map([["mixed_beverage", null], ["hotel_beverage", "restaurant"], ["retail_spirits", "store"]]);
export function okAdapter(row, today) {
  if (!OK_LIST.has(row._list)) return null;
  const expires = excelDate(row["DATE EXPIRATION"]);
  if (!activeByDate(expires, today)) return null;
  return base("OK", row["License #"], row._list, "active", expires, null, row["DBA NAME"],
    row["FULL ADDRESS"] ?? row["STREET NBR"], row.CITY, row.ZIP, NaN, NaN, OK_LIST.get(row._list));
}

// Maryland has no state list: licences are issued by county boards. Two county sources are used.
// Montgomery County ABS licensee data (Socrata c6rw-fazn, public domain, monthly). Spirits retail there is the county's own
// stores, so only on-premises beer, wine and liquor (BWL) licences are kept: class B restaurant, class D tavern.
export function mdMontgomeryAdapter(row) {
  const cls = clean(row.licenseclass).toUpperCase();
  if (clean(row.licensetype).toUpperCase() !== "BWL") return null;
  const venue = cls === "B" ? "restaurant" : cls === "D" ? "bar" : null;
  if (!venue) return null;
  return base("MD", `MC-${clean(row.licensee_number)}`, `${cls} BWL`, "active", null, row.account_name, row.licensee_name,
    row.street, row.city, row.zip, Number(row.location?.latitude), Number(row.location?.longitude), venue);
}
// Baltimore City Board of Liquor License Commissioners (Open Baltimore, CC BY 3.0). One row per licensee person, so the
// ingest keeps one record per licence. Beer, wine and liquor only; non-profits, adult venues, arenas, breweries dropped.
const BALT = new Map([["tavern", "bar"], ["tavern license", "bar"], ["restaurant", "restaurant"], ["restaurant license", "restaurant"],
  ["hotel/motel", "restaurant"], ["package goods only", "store"]]);
export function mdBaltimoreAdapter(row, today) {
  if (clean(row.SubClass).toUpperCase() !== "BWL" || ["closed"].includes(clean(row.LicenseStatus).toLowerCase())) return null;
  const venue = BALT.get(clean(row.EstablishmentDesc).toLowerCase());
  if (!venue) return null;
  const expires = row.LicenseEndDate ? new Date(Number(row.LicenseEndDate)).toISOString().slice(0, 10) : null;
  if (!activeByDate(expires, today)) return null;
  return base("MD", `BC-${clean(row.LicenseClass)}-${clean(row.LicenseNumber)}`, clean(row.LicenseClass), "active", expires,
    row.CorpName, row.TradeName, row.AddrStreet, "Baltimore", row.AddrZip, NaN, NaN, venue);
}
export function mdAdapter(row, today) {
  return row._source === "baltimore" ? mdBaltimoreAdapter(row, today) : mdMontgomeryAdapter(row, today);
}

// Illinois has no free state list (ILCC: lookup or FOIA). Chicago business licences (Socrata r5kz-chrr) cover the city:
// Tavern = bar, Package Goods = store (includes groceries, so the name prefilter applies), Consumption on Premises -
// Incidental Activity = restaurants and other venues that serve alcohol (bar or restaurant cannot be told apart).
const CHI = new Map([["tavern", "bar"], ["package goods", "store"], ["consumption on premises - incidental activity", null]]);
export function ilAdapter(row, today) {
  const d = clean(row.license_description).toLowerCase();
  if (!CHI.has(d) || clean(row.license_status).toUpperCase() !== "AAI") return null;
  const expires = dateOnly(row.expiration_date);
  if (!activeByDate(expires, today)) return null;
  return base("IL", `CHI-${clean(row.license_number)}`, clean(row.license_description), "active", expires, row.legal_name,
    row.doing_business_as_name, row.address, row.city, row.zip_code, Number(row.latitude), Number(row.longitude), CHI.get(d));
}

// Wisconsin licences are municipal. Milwaukee city clerk "Liquor Licenses" (data.milwaukee.gov, CC BY, nightly, active only).
// Class B Tavern (beer and liquor, bars and restaurants alike) and Class A liquor (stores). Beer-only classes dropped.
export function wiAdapter(row, today) {
  const t = clean(row.LIC_TYPE).toUpperCase();
  const venue = t === "BTAVN" ? null : /^ALQ/.test(t) ? "store" : undefined;
  if (venue === undefined) return null;
  const expires = dateOnly(row.EXP_DATE);
  if (!activeByDate(expires, today)) return null;
  const addr = [row.HOUSE_NR, row.SDIR, row.STREET, row.STTYPE].map(clean).filter(Boolean).join(" ");
  return base("WI", `MKE-${t}-${clean(row.TAXKEY_NUMBER || row.TAXKEY)}-${clean(row.HOUSE_NR)}`, clean(row["License Type Full Name"]),
    "active", expires, row.CORP_NAME, row.TRADE_NAME, addr, "Milwaukee", "", NaN, NaN, venue);
}

Object.assign(ADAPTERS, { FL: flAdapter, DC: dcAdapter, WA: waAdapter, OK: okAdapter, MD: mdAdapter, IL: ilAdapter, WI: wiAdapter });

// ---- Sources added 2026-12-05 (docs/VENUES_LICENCE_SOURCES_2026-12-05.md). Same rule: spirits licences only.

// "Street, City, ST 12345-6789" (one string, sometimes over two lines) into street, city and ZIP. cityHint (the list's own
// town column) splits "450 FIRST STREET HOBOKEN, NJ 07030", which has no comma after the street.
export function splitAddress(v, cityHint = "") {
  const s = clean(String(v ?? "").replace(/_x000D_/g, " ").replace(/[\r\n]+/g, ", ")).replace(/\s+,/g, ",").replace(/,+/g, ",")
    .replace(/,?\s*(USA|United States)\s*$/i, ""); // NJ ABC report ends each address with a "USA" line
  const tail = s.match(/,?\s+[A-Z]{2}\.?\s+(\d{5})(?:-?\d{4})?\s*$/);
  if (!tail) return { street: s, city: "", zip: "" };
  const head = s.slice(0, tail.index).replace(/,\s*$/, "").trim();
  const hint = clean(cityHint).toUpperCase();
  if (hint && head.toUpperCase().endsWith(` ${hint}`)) return { street: head.slice(0, -hint.length).replace(/[,\s]+$/, ""), city: head.slice(-hint.length), zip: tail[1] };
  const c = head.lastIndexOf(",");
  if (c > 0) return { street: head.slice(0, c).trim(), city: head.slice(c + 1).trim(), zip: tail[1] };
  return { street: head, city: "", zip: tail[1] };
}
const msDate = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? new Date(Number(v)).toISOString().slice(0, 10) : dateOnly(v));

// Georgia. DOR "Active Alcohol Licenses" workbook (quarterly). Retail or consumption-on-premises accounts with the liquor flag.
// No trading name and no expiry in the file: the legal name is the only name, so links rest on the address.
export function gaAdapter(row, today) {
  if (clean(row["Account Status"]) !== "Active" || clean(row.Liquor) !== "True") return null;
  const t = clean(row["License Type"]);
  const venue = t === "Retail" ? "store" : t === "Consumption on Premises" ? null : undefined;
  if (venue === undefined) return null;
  return base("GA", row["License Number"], t, "active", null, row["Legal Name"], null, row.Street, row.City,
    row.ZIP, NaN, NaN, venue);
}

// Nebraska. LCC Active License Roster (weekly). D off sale beer, wine and spirits (store); C on and off sale; I on sale.
// Beer only (A, B), wine (K, W, Y), craft and shippers dropped.
const NE_KEEP = new Map([["D", "store"], ["C", null], ["I", null]]);
export function neAdapter(row, today) {
  const cls = clean(row.Class).toUpperCase();
  if (clean(row["License State"]) !== "Active" || !NE_KEEP.has(cls)) return null;
  const expires = excelDate(row["Monthly Current Expiration Date"]);
  if (!activeByDate(expires, today)) return null;
  const a = splitAddress(row.Address);
  return base("NE", row["License Number"], cls, "active", expires, row.Licensee, row["Trade Name"], a.street,
    row.City || a.city, a.zip, NaN, NaN, NE_KEEP.get(cls));
}

// Kentucky, Louisville (Jefferson County). Louisville Metro "ABC State Licenses" layer, active state ABC licences (weekly).
// Quota retail package = store; quota and NQ1 to NQ3 retail drink = bar or restaurant. Malt only, tobacco, suppliers dropped.
export function kyAdapter(row, today) {
  const t = clean(row.LicenseType);
  const venue = t === "Quota Retail Package License" ? "store"
    : /^(Quota Retail Drink|NQ[123] Retail Drink) License$/.test(t) ? null : undefined;
  if (venue === undefined || clean(row.Status) !== "Active") return null;
  const expires = msDate(row.ExpiryDate);
  if (!activeByDate(expires, today)) return null;
  const cs = clean(row.PremisesCityState);
  return base("KY", row.LicenseNumber, t, "active", expires, row.Licensee, row.DBA, row.PremisesStreet,
    cs.replace(/,\s*KY.*$/, ""), (cs.match(/\b(\d{5})\b/) || [])[1] ?? "", Number(row.Latitude), Number(row.Longitude), venue);
}

// Massachusetts, Boston only. Licensing Board "Liquor Licenses" (data.boston.gov, PDDL, weekly). Retail All Alc. = store;
// common victualler, innholder and general on-premises all alcohol (including restricted ones) = bar or restaurant.
// Clubs, malt and wine, and cordials (Malt Wine Liq.) dropped. Applicant, manager and phone columns are never read.
export function maAdapter(row, today) {
  const t = clean(row.license_type);
  let venue;
  if (t === "Retail All Alc.") venue = "store";
  else if (/^(CV7?|Inn\.?|GOP|Gen Prem|CV &)\b.*All Alc/i.test(t) || /^(CV7|GOP|INN)ALN\b/i.test(t)) venue = null;
  else return null;
  if (clean(row.status) !== "Active") return null;
  const expires = dateOnly(row.expires);
  if (!activeByDate(expires, today)) return null;
  const street = clean(row.address).replace(/^(\d+[A-Z]?)-\s+/, "$1 ").replace(/-\s+(\d)/, "-$1");
  return base("MA", row.license_num, t, "active", expires, row.business_name, row.dba_name, street,
    row.city, clean(row.zip).padStart(5, "0"), NaN, NaN, venue);
}

// Minnesota, Minneapolis only. Open Data Minneapolis On_Sale_Liquor and Off_Sale_Liquor layers (copyright waived, monthly).
// BLLiquor (on sale, full liquor) and BLLiqOff (off sale); beer and wine licences dropped.
export function mnAdapter(row, today) {
  const t = clean(row.licenseType);
  const venue = t === "BLLiqOff" ? "store" : t === "BLLiquor" ? null : undefined;
  if (venue === undefined || clean(row.licenseStatus) !== "Approved") return null;
  const expires = msDate(row.expirationDate);
  if (!activeByDate(expires, today)) return null;
  return base("MN", row.licenseNumber, t, "active", expires, null, row.licenseName, title(row.address), "Minneapolis", "",
    Number(row.lat), Number(row.long), venue);
}

// New Jersey. ABC "Retail License Report" workbook (monthly). The host refuses scripts, so Kimber downloads it by hand
// (see the sources doc). Plenary retail distribution = store; plenary consumption (with or without broad C) and hotel =
// bar or restaurant. Clubs, limited distribution (beer) and inactive (pocket) licences dropped. All renew on 30 June.
export function njAdapter(row, today) {
  const t = clean(row["License Type"]);
  const venue = t === "Plenary Retail Distribution License" ? "store"
    : /^Plenary Retail Consumption License/.test(t) || /^Hotel\/?Motel/i.test(t) ? null : undefined;
  if (venue === undefined || clean(row["Inactivity Start Date"])) return null;
  const a = splitAddress(row["Premise Address"], row.City);
  return base("NJ", row["License Number"], t, "active", null, row.Licensee, row.Establishment, a.street,
    a.city || row.City, a.zip, NaN, NaN, venue);
}

// Pennsylvania. PLCB+ "License Search / Data Export" CSV (live). robots.txt disallows scripts there, so Kimber downloads it
// by hand. Control state: packaged spirits are sold only in the state's own stores, which are not licensees, so only
// on-premises liquor licences are kept (restaurant, hotel, airport, public venue, economic development restaurant).
const PA_KEEP = /^(Restaurant|Hotel|Airport Restaurant|Economic Development Restaurant|Privately-Owned Public Golf Course Rest) \(Liquor\)$|^Public Venue Restaurant$/;
export function paAdapter(row, today) {
  const t = clean(row["License Type"]);
  if (clean(row.Status) !== "Active" || !PA_KEEP.test(t)) return null;
  const exp = clean(row["Expiration Date"]).match(/^([A-Za-z]{3}) (\d{1,2}),\s*(\d{4})$/);
  const MON = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const expires = exp ? `${exp[3]}-${String(MON[exp[1].toLowerCase()]).padStart(2, "0")}-${exp[2].padStart(2, "0")}` : null;
  if (!activeByDate(expires, today)) return null;
  const a = splitAddress(row["Premises Address"]);
  return base("PA", row["License Number"], t, "active", expires, row.Licensee, row.Premises, a.street, a.city, a.zip,
    NaN, NaN, /^Hotel/.test(t) ? "restaurant" : null);
}

// Michigan. MLCC Master License List workbook (weekly). The host refuses scripts, so Kimber downloads it by hand. The state
// is the spirits wholesaler; private SDD licensees are the liquor stores. Class C and B-Hotel are on-premises with spirits.
// SDM (beer and wine to go), tavern (beer and wine), clubs and escrowed licences dropped.
export function miAdapter(row, today) {
  // The licence class is in "Type (Deprecated)" in the Dec 2026 workbook; "Subtype" there only says Regular, Resort, DDA.
  const sub = clean(row["Type (Deprecated)"] || row.Type || row.Subtype || row["Sub Type"]);
  const venue = /^Specially Designated Distributor/i.test(sub) || /^SDD/i.test(sub) ? "store"
    : /^Class C/i.test(sub) || /^B-?Hotel/i.test(sub) ? null : undefined;
  if (venue === undefined || !/^(Active|Conditional)$/i.test(clean(row.Status))) return null;
  const a = splitAddress(row.Address);
  return base("MI", row.Number || row["License Number"], sub, "active", null, row["Account Name"], row.DBA, a.street, a.city, a.zip,
    NaN, NaN, venue);
}

Object.assign(ADAPTERS, { GA: gaAdapter, NE: neAdapter, KY: kyAdapter, MA: maAdapter, MN: mnAdapter, NJ: njAdapter, PA: paAdapter, MI: miAdapter });

// Nevada, Las Vegas city only. City business licence layer LIVE_CLV_BUS (daily). L15 package alcohol = store, L16 full
// alcohol on premises = bar or restaurant. Beer and wine (L01, L10), brew pubs, caterers and wholesale dropped.
const NV_KEEP = new Map([["L15", "store"], ["L16", null]]);
export function nvAdapter(row, today) {
  const cat = clean(row.CATEGORY).toUpperCase();
  if (!NV_KEEP.has(cat) || clean(row.LICSTATUS) !== "Active") return null;
  const expires = msDate(row.EXPDTTM);
  if (!activeByDate(expires, today)) return null;
  return base("NV", row.LICENSENO, cat, "active", expires, row.BUS_NAME, row.DBANAME, row.BUS_ADDRESS, row.BUS_CITY || "Las Vegas",
    row.BUS_ZIP, Number(row._lat), Number(row._lng), NV_KEEP.get(cat));
}
ADAPTERS.NV = nvAdapter;

// ---- Gap states, added 2026-12-05 (docs/VENUES_LICENCE_SOURCES_2026-12-05.md, "Gap states").
// Wisconsin statewide: Department of Revenue retail licence search (JSON behind the public search page; clerks report
// each July). Flags: AL "Class A" liquor = store, BL "Class B" liquor = bar or restaurant. Beer, cider and wine only dropped.
// The list has no licence number, so the number is built from municipality, zip and street (stable across runs).
// Milwaukee city stays on the city clerk list (wiAdapter), so its rows here are skipped and linked numbers do not change.
const wiKey = (v) => clean(v).toUpperCase().replace(/[^A-Z0-9 ]/g, "").replace(/ /g, "-");
export function wiDorAdapter(row, today) {
  const al = Number(row.AL) === 1, bl = Number(row.BL) === 1;
  if (!al && !bl) return null;
  if (clean(row.municipality).toUpperCase() === "MILWAUKEE" && clean(row.munitype).toUpperCase() === "CITY") return null;
  const expires = dateOnly(row.expireDate);
  if (!activeByDate(expires, today)) return null;
  const type = [bl && "Class B liquor", al && "Class A liquor"].filter(Boolean).join(", ");
  return base("WI", `DOR-${wiKey(row.municipality)}-${clean(row.zip).slice(0, 5)}-${wiKey(row.address)}`, type, "active", expires,
    row.entityName, row.businessName, row.address, row.city, row.zip, NaN, NaN, bl ? null : "store");
}
ADAPTERS.WI = (row, today) => (row._source === "dor" ? wiDorAdapter(row, today) : wiAdapter(row, today));

// Arizona, Phoenix only: city liquor map service (hourly), one layer per state series. Spirits series kept:
// 6 bar, 9 liquor store, 11 hotel/motel, 12 restaurant. The number is the state licence number. AGENT_NAME can be a
// person, so it is never read.
const AZ_KEEP = new Map([[6, null], [9, "store"], [11, null], [12, "restaurant"]]);
export function azAdapter(row) {
  const series = Number(row.LICENSE_SERIES);
  if (!AZ_KEEP.has(series) || clean(row.LICENSE_STATUS).toUpperCase() !== "ACTIVE") return null;
  return base("AZ", row.STATE_LICENSE, `Series ${series} ${clean(row.LICENSE_TYPE)}`, "active", null, "", row.BUSINESS_NAME,
    row.BUSINESS_ADDRESS, "Phoenix", row.ZIP_CODE, Number(row._lat), Number(row._lng), AZ_KEEP.get(series));
}
ADAPTERS.AZ = azAdapter;

// ---- Sources added 2026-12-05, third pass (docs/VENUES_LICENCE_SOURCES_2026-12-05.md, part 3). All are files Kimber
// downloads by hand into .cache/venues/licences/manual/; scripts/venues/manual_convert.py turns the .xls, UTF-16 and PDF
// ones into CSV first. Same rule: spirits licences only.

// Virginia. ABC "Find a License" export (LicenseSearchReport.xlsx). Control state: packaged spirits are sold only in ABC
// stores, so only active mixed beverage licences are kept. Virginia has no bar licence; hotels count as restaurants.
const VA_KEEP = /^(Restaurant|Restaurant with Caterer|Restaurant Limited|Hotel with Restaurant.*|Resort Complex with Restaurant.*|Culinary Lodging Resort.*)$/;
export function vaAdapter(row, today) {
  const t = clean(row["ESTABLISHMENT TYPE"]);
  if (clean(row["MIXED BEVERAGE STATUS"]) !== "Active" || !VA_KEEP.test(t)) return null;
  const expires = dateOnly(row["MIXED BEVERAGE EXPIRATION DATE"]);
  if (!activeByDate(expires, today)) return null;
  return base("VA", row["LICENSE #"], `Mixed Beverage ${t}`, "active", expires, row["COMPANY / APPLICANT NAME"],
    row["FACILITY OR ESTABLISHMENT NAME"], row.ADDRESS, row.CITY, row.ZIP, NaN, NaN, /^Restaurant/.test(t) ? null : "restaurant");
}

// Maine. BABLO licence data extract (Excel, monthly). Control state: agency liquor stores are private shops that resell the
// state's spirits (store). On-premises beer, wine and spirits: lounges are bars, the rest restaurants. Clubs, caterers,
// vessels, arenas and manufacturers dropped.
const ME_ON = new Map([["Class A Lounge", "bar"], ["Class A Restaurant/Lounge", null], ["Class A Restaurant", "restaurant"],
  ["Restaurant (not Class A)", "restaurant"], ["Hotel", "restaurant"], ["Hotel (Food Optional)", "restaurant"],
  ["Bed and Breakfast", "restaurant"], ["Golf Course", "restaurant"], ["Bowling Center", "bar"]]);
export function meAdapter(row, today) {
  const t = clean(row["License Type"]), p = clean(row["Premises Type Name"]);
  let venue;
  if (t === "Off-Premises: Agency Liquor Store") venue = "store";
  else if (t === "On-Premises: Beer, Wine & Spirits" && ME_ON.has(p)) venue = ME_ON.get(p);
  else return null;
  if (clean(row["License Status"]) !== "Active") return null;
  const expires = dateOnly(row["License Expiration Date"]);
  if (!activeByDate(expires, today)) return null;
  const addr = [row["Premises Address Line 1"], row["Premises Address Line 2"]].map(clean).filter(Boolean).join(" ");
  return base("ME", row["License Number"], `${t} (${p})`, "active", expires, row["Legal Entity Name"], row["Premises Name"],
    addr, row["Premises City/Town"], row["Premises Zip Code"], NaN, NaN, venue);
}

// Massachusetts statewide. ABCC "Retail Active License Report" (all towns; .xls, converted to MA_statewide.csv). All alcohol
// package stores are stores; on premises with spirits: restaurants and innholders are restaurants, general on-premises and
// taverns are bars. Clubs, farm pouring permits, wine and malt only dropped. Boston rows stay on the Boston list (part one).
const MA_SPIRITS = /^(All Alcoholic Beverages|All Alcohol Converted from Wine and Malt|Distilled Spirits.*)$/;
const MA_ON = new Map([["Restaurant", "restaurant"], ["Hotel/Innkeeper", "restaurant"], ["General On-Premises", "bar"], ["Tavern", "bar"]]);
export function maStatewideAdapter(row, today) {
  let venue;
  if (clean(row.OFF_TYPE) === "Package Store" && MA_SPIRITS.test(clean(row.OFF_CATEGORY))) venue = "store";
  else if (MA_ON.has(clean(row.ON_TYPE)) && MA_SPIRITS.test(clean(row.ON_CATEGORY))) venue = MA_ON.get(clean(row.ON_TYPE));
  else return null;
  if (clean(row.EXPIRATION_STATUS) !== "Active" || clean(row.CITY).toUpperCase() === "BOSTON") return null;
  const expires = dateOnly(row.EXPIRATION_DATE);
  if (!activeByDate(expires, today)) return null;
  const addr = [`${clean(row.ST_NO)} ${clean(row.ADDRESS1)}`, row.ADDRESS2].map(clean).filter(Boolean).join(" ");
  return base("MA", row.LICENSE_NO, `${clean(row.LICENSE_TYPE)} ${clean(row.OFF_TYPE || row.ON_TYPE)}`, "active", expires,
    row.BUSINESS_NAME, row.DBA, addr, row.CITY, clean(row.ZIP).padStart(5, "0"), NaN, NaN, venue);
}

// Indiana. ATC permit database, Tableau crosstab export (converted to IN_utf8.csv). Beer, wine and liquor permits only:
// package store = store; restaurant (209, 210, 210-1) and hotel = restaurant. Drug stores, clubs, river boats, caterers dropped.
export function inAdapter(row, today) {
  const t = clean(row["License Type"]);
  const venue = t === "Beer Wine & Liquor - Package Store" ? "store"
    : /^Beer Wine & Liquor - (Restaurant \(\d+(-\d)?\)|Hotel)$/.test(t) ? "restaurant" : undefined;
  if (venue === undefined || clean(row["License Status"]) !== "Active") return null;
  const expires = dateOnly(row["Expiration Date"]);
  if (!activeByDate(expires, today)) return null;
  const addr = [row.Address ?? row["Address "], row["Line 2"]].map(clean).filter(Boolean).join(" ");
  return base("IN", row["License No."], t, "active", expires, row.Name, row.DBA, addr, row.City, row.Zip, NaN, NaN, venue);
}

// Kansas. KDOR active liquor licensee lists, saved as CSV: retailers (package liquor stores) and drinking establishments
// (classes 12 to 08). Clubs and caterers alone dropped. The address is one string: "street  City KS  zip  County".
export function ksAdapter(row, today) {
  const t = clean(row["License Type"]);
  const venue = t === "Retailer's License" ? "store"
    : /^(Drinking Establishment|Hotel Drinking Establishment)/.test(t) || t === "Public Venue License" ? null : undefined;
  if (venue === undefined) return null;
  const expires = dateOnly(row["License Effective To"]);
  if (!activeByDate(expires, today)) return null;
  // The city follows the last double space before "KS"; street names can hold double spaces too ("602 E Santa Fe  Street").
  const m = String(row.Address ?? "").match(/^(.*?)\s+KS\s+(\d{5})/i);
  const parts = (m ? m[1] : String(row.Address ?? "")).split(/\s{2,}/).map(clean).filter(Boolean);
  const city = m && parts.length > 1 ? parts.pop() : "";
  return base("KS", row["License Number"], t, "active", expires, row.Owner, row["Business Name"], parts.join(" "),
    city, m ? m[2] : "", NaN, NaN, venue);
}

// North Dakota. Attorney General licence list, retail alcoholic beverage licences (PDF, converted to ND.csv). One state
// licence covers on and off sale of beer, wine and liquor, so the list cannot tell a bar from a store.
export function ndAdapter(row, today) {
  if (clean(row.status) !== "Issued" || !/^AA\d+$/.test(clean(row.licence))) return null;
  const expires = dateOnly(row.expires);
  if (!activeByDate(expires, today)) return null;
  return base("ND", row.licence, "Retail alcoholic beverage (A)", "active", expires, row.legal_name, row.dba, row.address,
    row.city, row.zip, NaN, NaN, null);
}

// Hawaii, Maui County only. Department of Liquor Control list of licensees, fiscal year 2026 to 2027 (PDF, converted to
// HI_maui.csv). GEN (general) classes allow spirits: retail = store, dispenser = bar, restaurant and hotel = restaurant.
// Beer and wine (B/W), clubs, caterers, wholesale and manufacturers dropped. Licences run to 30 June 2027.
const HI_KEEP = new Map([["RET GEN", "store"], ["DISP GEN", "bar"], ["REST GEN", "restaurant"], ["HOTEL", "restaurant"]]);
export function hiAdapter(row, today) {
  const k = clean(row.class_kind).toUpperCase();
  if (!HI_KEEP.has(k)) return null;
  return base("HI", `MAUI-${clean(row.lic)}`, `Maui ${k}`, "active", "2027-06-30", row.licensee, row.trade_name,
    row.location, row.town, "", NaN, NaN, HI_KEEP.get(k));
}

// Vermont and Montana sell spirits only through state agency stores run by private agents. The state store lists (pasted
// from 802spirits.com/OurStores and revenue.mt.gov, saved as CSV) stand in for a licence list: stores only, no expiry.
const slug = (v) => clean(v).toUpperCase().replace(/[^A-Z0-9]+/g, "-").replace(/^-|-$/g, "");
export function vtAdapter(row) {
  return base("VT", `VT-802-${slug(row.name)}-${clean(row.zip)}`, "802Spirits agency store", "active", null, null, row.name,
    row.address, row.city, row.zip, NaN, NaN, "store");
}
export function mtAdapter(row) {
  return base("MT", `MT-AGENCY-${clean(row.store_no)}`, "Agency liquor store", "active", null, null,
    `Agency Liquor Store ${clean(row.city)}`, row.address, row.city, "", NaN, NaN, "store");
}

Object.assign(ADAPTERS, {
  VA: vaAdapter, ME: meAdapter, IN: inAdapter, KS: ksAdapter, ND: ndAdapter, HI: hiAdapter, VT: vtAdapter, MT: mtAdapter,
  MA: (row, today) => (row._source === "statewide" ? maStatewideAdapter(row, today) : maAdapter(row, today)),
});
