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
  FL: { csv: "https://www2.myfloridalicense.com/sto/file_download/extracts/bd4006lic.csv", encoding: "latin1" },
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
  WI: { csv: "https://data.milwaukee.gov/dataset/1aba8821-f5f6-4031-b469-5c39c90e99c7/resource/45c027b5-fa66-4de2-aa7e-d9314292093d/download/liquorlicenses.csv" },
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
async function arcgis(layer) {
  const out = [];
  for (let offset = 0; ; offset += 1000) {
    const q = new URLSearchParams({ where: "1=1", outFields: "*", returnGeometry: "false", resultOffset: String(offset), resultRecordCount: "1000", f: "json" });
    const d = JSON.parse((await get(`${layer}/query?${q}`)).toString("utf8"));
    const f = d.features ?? [];
    out.push(...f.map((x) => x.attributes));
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
  if (src.json) return JSON.parse((await get(src.json)).toString("utf8"));
  if (src.arcgis) return arcgis(src.arcgis);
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

const states = process.argv.slice(2).map((s) => s.toUpperCase());
const run = states.length ? states : Object.keys(SOURCES);
fs.mkdirSync(OUT, { recursive: true });
const today = new Date().toISOString().slice(0, 10);
const all = [];
for (const st of run) {
  if (!SOURCES[st]) { console.error(`unknown state ${st}`); continue; }
  // One state's broken source link must not lose the states already downloaded.
  let rows;
  try { rows = await load(st); } catch (err) { console.error(`${st}: FAILED ${err.message}`); continue; }
  // Some lists carry one row per owner or manager (Missouri): one record per licence number.
  const adapted = [...new Map(rows.map((r) => ADAPTERS[st](r, today)).filter(Boolean).map((r) => [r.licence_number, r])).values()];
  const { kept, dropped } = prefilter(adapted);
  all.push(...kept);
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
