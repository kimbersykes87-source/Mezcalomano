#!/usr/bin/env node
// Download the open licence lists for the pilot states, adapt them, label chains, and write
// .cache/venues/licences/<STATE>.json plus a summary. Usage: node scripts/venues/licences_ingest.mjs [NY TX CA CO]
// Needs no keys. Free lists only. Run with NODE_USE_ENV_PROXY=1 behind a proxy.

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import Papa from "papaparse";
import { ADAPTERS } from "./lib/licences/index.mjs";
import { labelChains } from "./lib/chain.mjs";
import { prefilter } from "./lib/prefilter.mjs";
import { USER_AGENT } from "./lib/robots.mjs";
import { readXlsx, readHtmlTable } from "./lib/licences/xlsx.mjs";

const OUT = path.resolve(".cache/venues/licences");
const SOURCES = {
  NY: { json: "https://data.ny.gov/resource/9s3h-dpkz.json?$limit=100000" },
  CO: { json: "https://data.colorado.gov/resource/ier5-5ms2.json?$limit=50000" },
  OR: { json: "https://data.oregon.gov/resource/srxe-qkm2.json?$limit=50000&$where=" + encodeURIComponent("license_expired='No'") },
  MO: { json: "https://data.mo.gov/resource/yyhn-562y.json?$limit=100000&$where=" + encodeURIComponent("state='Missouri'") },
  CT: { json: "https://data.ct.gov/resource/gwv2-eswx.json?$limit=100000&$where=" + encodeURIComponent("status='ACTIVE' AND credential not like 'LBD%'") },
  TX: { json: "https://data.texas.gov/resource/7hf9-qc9f.json?$limit=100000&$where=" + encodeURIComponent("license_type in('P','MB')") },
  CA: { zip: "https://www.abc.ca.gov/wp-content/uploads/DailyExport-CSV.zip" },
  // Added 2026-12-01. Detail and terms: Project doc VENUES_LICENCE_SOURCES_2026-12-01.
  // The DBPR host now puts a Cloudflare check in front of scripts: a copy Kimber saves by hand as manual/FL.csv wins.
  FL: { csv: "https://www2.myfloridalicense.com/sto/file_download/extracts/bd4006lic.csv", encoding: "latin1", manual: "FL.csv",
        from: "https://www2.myfloridalicense.com/alcoholic-beverages-and-tobacco/public-records/ (Retail Alcoholic Beverage Licenses)" },
  DC: { csv: "https://opendata.dc.gov/api/download/v1/items/cabe9dcef0b344518c7fae1a3def7de1/csv?layers=5" },
  WA: { page: "https://lcb.wa.gov/records/frequently-requested-lists", xlsx: [/On%20Premise\d+(_\d+)?\.xlsx/, /Off%20Premise\d+(_\d+)?\.xlsx/] },
  OK: { page: "https://oklahoma.gov/able-commission/brand-registration/brand-registration-reports/listing-of-licensees-by-license-type.html",
        // File names change month to month (underscores, then "%20" with a version number), so both forms match.
        htmlxls: { mixed_beverage: /\/Mixed(_|%20)Beverage(_|%20)Licensee(_|%20)List((_|%20)\d+)?\.xls/,
                   hotel_beverage: /\/Hotel(_|%20)Beverage(_|%20)Licensee(_|%20)List((_|%20)\d+)?\.xls/,
                   retail_spirits: /\/Retail(_|%20)Spirits(_|%20)Store(_|%20)Licensee(_|%20)List((_|%20)\d+)?\.xls/ } },
  MD: { parts: [
    { _source: "montgomery", json: "https://data.montgomerycountymd.gov/resource/c6rw-fazn.json?$limit=50000" },
    { _source: "baltimore", arcgis: "https://baltegis.baltimorecity.gov/mapping/rest/services/CityView/Licenses/FeatureServer/0" },
  ] },
  IL: { json: "https://data.cityofchicago.org/resource/r5kz-chrr.json?$limit=500000&$where=" + encodeURIComponent(
    "license_status='AAI' AND license_description in('Tavern','Package Goods','Consumption on Premises - Incidental Activity')") },
  // Milwaukee city clerk list, plus the statewide Department of Revenue search for the rest of the state (added 2026-12-05).
  WI: { parts: [
    { _source: "mke", csv: "https://data.milwaukee.gov/dataset/1aba8821-f5f6-4031-b469-5c39c90e99c7/resource/45c027b5-fa66-4de2-aa7e-d9314292093d/download/liquorlicenses.csv" },
    { _source: "dor", json: "https://ww2.revenue.wi.gov/WebServicesPublicWeb/rest/liquor/all?search=&city=&rn_low=0&rn_high=2147483647&AB=0&AC=0&AL=0&BB=0&BL=0&CW=0", key: "subject" },
  ] },
  // Added 2026-12-05. Detail and terms: docs/VENUES_LICENCE_SOURCES_2026-12-05.md.
  GA: { page: "https://dor.georgia.gov/active-alcohol-licenses", xlsx: [/alcohol-accounts-active-[a-z]+-\d{4}xlsx\/download/] },
  NE: { page: "https://lcc.nebraska.gov/licensing-sdl/active-license-roster", xlsx: [/Active%20Roster%20\d{8}\.xlsx/] },
  KY: { arcgis: "https://services1.arcgis.com/79kfd2K6fskCAkyg/arcgis/rest/services/ABC_State_ActiveLicenses/FeatureServer/0" },
  // Boston: the dataset page has a bot check, the resource file does not. If the file name changes, take the new one
  // from https://data.boston.gov/dataset/liquor-licenses in a browser.
  MA: { parts: [
    { _source: "boston", csv: "https://data.boston.gov/dataset/47d501bf-8bfa-4076-944f-da0aedb60c8a/resource/aab353c1-c797-4053-a3fc-e893f5ccf547/download/tmpg3_vq710.csv" },
    // Every other town: ABCC retail report, converted by manual_convert.py from the .xls download.
    { _source: "statewide", manual: "MA_statewide.csv", from: "https://www.mass.gov/info-details/abcc-active-licenses (ABCC ePLACE, Retail Active License Report .xls)" },
  ] },
  MN: { parts: [
    { _source: "on", arcgis: "https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/On_Sale_Liquor/FeatureServer/0" },
    { _source: "off", arcgis: "https://services.arcgis.com/afSMGVsC7QlRK1kZ/arcgis/rest/services/Off_Sale_Liquor/FeatureServer/0" },
  ] },
  // Las Vegas city only (not North Las Vegas, unincorporated Clark County or Reno). Daily.
  NV: { arcgis: "https://services1.arcgis.com/F1v0ufATbBQScMtY/arcgis/rest/services/LIVE_CLV_BUS/FeatureServer/3",
        where: "LICENSETYPE='Liq'", fields: "LICENSENO,CATEGORY,LICSTATUS,EXPDTTM,BUS_NAME,DBANAME,BUS_ADDRESS,BUS_CITY,BUS_ZIP", geometry: true },
  // Phoenix only (city map service, hourly): state series 6 bar, 9 liquor store, 11 hotel, 12 restaurant, one layer each.
  AZ: { parts: [4, 7, 9, 10].map((id) => ({ _source: `series-layer-${id}`, arcgis: `https://maps.phoenix.gov/pub/rest/services/Public/LIQUOR_RACMap/MapServer/${id}`,
    fields: "LICENSE_SERIES,LICENSE_TYPE,LICENSE_STATUS,STATE_LICENSE,BUSINESS_NAME,BUSINESS_ADDRESS,ZIP_CODE", geometry: true })) },
  // Free lists whose hosts refuse scripts (bot filter, or robots.txt for PA): Kimber downloads them in a browser into
  // .cache/venues/licences/manual/ under these names. The ingest never fetches them.
  NJ: { manual: "NJ.xlsx", header: /^License Number$/, from: "https://www.njoag.gov/ (ABC, Retail License Report, monthly xlsx)" },
  PA: { manual: "PA.csv", from: "https://plcbplus.pa.gov/pub/LicenseExport.aspx (PLCB+ License Search, Data Export)" },
  MI: { manual: "MI.xlsx", header: /^(LARA Business ID|Account Name)$/, from: "https://www.michigan.gov/lara (MLCC Master License List xlsx)" },
  // Third pass, 5 Dec 2026 (sources doc, part 3). Run python3 -I scripts/venues/manual_convert.py first for IN, ND and HI.
  VA: { manual: "VA.xlsx", header: /^LICENSE #$/, from: "https://www.abc.virginia.gov/licenses/find-a-license (licensee export)" },
  ME: { manual: "ME.xlsx", header: /^Premises Name$/, from: "https://www.maine.gov/dafs/bablo/liquor-licensing/license-data" },
  IN: { manual: "IN_utf8.csv", from: "https://www.in.gov/atc/alcohol-permit-resources/alcohol-permit-database (Tableau crosstab, then manual_convert.py)" },
  KS: { parts: [
    { _source: "retail", manual: "KS_retail.csv", encoding: "latin1", from: "https://www.kdor.ks.gov/Apps/LiquorLicensee/Active.aspx (retailers)" },
    { _source: "onprem", manual: "KS_onprem.csv", encoding: "latin1", from: "https://www.kdor.ks.gov/Apps/LiquorLicensee/Active.aspx (drinking establishments)" },
  ] },
  ND: { manual: "ND.csv", from: "https://attorneygeneral.nd.gov (Licensees-AlcoholBeverage.pdf, then manual_convert.py)" },
  HI: { manual: "HI_maui.csv", from: "https://www.mauicounty.gov (List of Licensees by DBA pdf, then manual_convert.py)" },
  VT: { manual: "VT_802spirits.csv", from: "https://www.802spirits.com/OurStores (page text saved as CSV)" },
  MT: { manual: "MT_agency_stores.csv", from: "https://revenue.mt.gov/card/alcoholic-beverages/agency-liquor-stores/list (table saved as CSV)" },
};

const pause = () => new Promise((r) => setTimeout(r, 1100)); // one request a second per host

// Find a dated file link on an agency page (the file name changes every month or week).
async function linkFrom(page, re) {
  const html = (await get(page)).toString("utf8");
  const m = html.match(new RegExp(`href="([^"]*${re.source}[^"]*)"`));
  if (!m) throw new Error(`no link matching ${re} on ${page}`);
  return new URL(m[1].replace(/&amp;/g, "&"), page).href;
}

// ArcGIS feature layer, paged, attributes only.
// where and fields narrow the query (Las Vegas: liquor rows only, and never the contact columns); geometry adds _lat, _lng.
async function arcgis(layer, { where = "1=1", fields = "*", geometry = false } = {}) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ where, outFields: fields, returnGeometry: String(geometry), outSR: "4326", resultOffset: String(offset), resultRecordCount: "1000", f: "json" });
    const d = JSON.parse((await get(`${layer}/query?${q}`)).toString("utf8"));
    const f = d.features ?? [];
    out.push(...f.map((x) => (geometry && x.geometry ? { ...x.attributes, _lat: x.geometry.y, _lng: x.geometry.x } : x.attributes)));
    if (f.length < 1000) return out;
    await pause();
  }
}

async function get(url) {
  const res = await fetch(url, { headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(120000) });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return Buffer.from(await res.arrayBuffer());
}

async function loadPart(src) {
  if (src.manual) {
    const f = path.join(OUT, "manual", src.manual);
    // A manual file is optional where the agency link still exists (Florida): without it, the link is tried.
    if (!fs.existsSync(f) && !src.csv) throw new Error(`no ${f}: download it by hand from ${src.from}`);
  }
  if (src.manual && fs.existsSync(path.join(OUT, "manual", src.manual))) {
    const f = path.join(OUT, "manual", src.manual);
    if (/\.csv$/i.test(f)) return Papa.parse(fs.readFileSync(f, src.encoding ?? "utf8").replace(/^﻿/, ""), { header: true, skipEmptyLines: true }).data;
    return readXlsx(f, src.header);
  }
  if (src.json) { const d = JSON.parse((await get(src.json)).toString("utf8")); return src.key ? d[src.key] ?? [] : d; }
  if (src.arcgis) return arcgis(src.arcgis, src);
  if (src.csv) return Papa.parse((await get(src.csv)).toString(src.encoding ?? "utf8").replace(/^\uFEFF/, ""), { header: true, skipEmptyLines: true }).data;
  if (src.xlsx) {
    const rows = [];
    for (const re of src.xlsx) {
      const f = path.join(OUT, `tmp_${re.source.replace(/\W/g, "")}.xlsx`);
      fs.writeFileSync(f, await get(await linkFrom(src.page, re)));
      rows.push(...readXlsx(f));
      fs.rmSync(f);
      await pause();
    }
    return rows;
  }
  if (src.htmlxls) {
    const rows = [];
    for (const [list, re] of Object.entries(src.htmlxls)) {
      rows.push(...readHtmlTable((await get(await linkFrom(src.page, re))).toString("utf8")).map((r) => ({ ...r, _list: list })));
      await pause();
    }
    return rows;
  }
  return null;
}

async function load(state) {
  const src = SOURCES[state];
  if (src.parts) {
    const rows = [];
    for (const p of src.parts) { rows.push(...(await loadPart(p)).map((r) => ({ ...r, _source: p._source }))); await pause(); }
    return rows;
  }
  const rows = await loadPart(src);
  if (rows) return rows;
  const zip = path.join(OUT, "ca.zip");
  fs.writeFileSync(zip, await get(src.zip));
  const csv = execFileSync("unzip", ["-p", zip], { maxBuffer: 1 << 30 }).toString("utf8").replace(/^﻿/, "");
  return Papa.parse(csv.split("\n").slice(1).join("\n"), { header: true, skipEmptyLines: true }).data;
}

// --raw also keeps the unfiltered rows in .cache/venues/licences/raw/<STATE>.json, so match_live.mjs can tell a beer and
// wine or lapsed licence from a place that is not on the list. Cache only: never committed (public repository).
const KEEP_RAW = process.argv.includes("--raw");
const states = process.argv.slice(2).filter((s) => !s.startsWith("--")).map((s) => s.toUpperCase());
const run = states.length ? states : Object.keys(SOURCES);
fs.mkdirSync(OUT, { recursive: true });
const today = new Date().toISOString().slice(0, 10);
const all = [];
for (const st of run) {
  if (!SOURCES[st]) { console.error(`unknown state ${st}`); continue; }
  // One state's broken source link must not lose the states already downloaded.
  let rows;
  try { rows = await load(st); } catch (err) { console.error(`${st}: FAILED ${err.message}`); continue; }
  if (KEEP_RAW) { fs.mkdirSync(path.join(OUT, "raw"), { recursive: true }); fs.writeFileSync(path.join(OUT, "raw", `${st}.json`), JSON.stringify(rows)); }
  // Some lists carry one row per owner or manager (Missouri): one record per licence number.
  const adapted = [...new Map(rows.map((r) => ADAPTERS[st](r, today)).filter(Boolean).map((r) => [r.licence_number, r])).values()];
  const { kept, dropped } = prefilter(adapted);
  all.push(...kept);
  // The name prefilter drops grocery-looking stores ("Wally's Market"). match_live.mjs still links a verified place to
  // them, so they are kept apart in <STATE>.dropped.json, which nothing else reads.
  fs.writeFileSync(path.join(OUT, `${st}.dropped.json`), JSON.stringify(dropped));
  console.log(`${st}: raw ${rows.length}, adapted ${adapted.length}, prefilter dropped ${dropped.length}, kept ${kept.length}`);
}
// Chain labels need every state together so national chains are counted across the pilot.
const labelled = labelChains(all);
for (const st of run.filter((s) => all.some((r) => r.licence_state === s))) {
  const file = path.join(OUT, `${st}.json`);
  // Keep coordinates from an earlier geocode run so a re-ingest never throws them away.
  const prior = fs.existsSync(file) ? new Map(JSON.parse(fs.readFileSync(file, "utf8")).filter((r) => r.lat != null).map((r) => [r.licence_number, r])) : new Map();
  const rows = labelled.filter((r) => r.licence_state === st).map((r) => {
    const p = prior.get(r.licence_number);
    return r.lat == null && p && p.address === r.address ? { ...r, lat: p.lat, lng: p.lng, geocode_match: p.geocode_match } : r;
  });
  fs.writeFileSync(file, JSON.stringify(rows));
  const chains = rows.filter((r) => r.chain_status === "chain").length;
  console.log(`${st}: wrote ${rows.length} (chains ${chains}, with coordinates ${rows.filter((r) => r.lat != null).length})`);
}
