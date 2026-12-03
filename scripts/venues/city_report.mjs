#!/usr/bin/env node
// City by city report from sweep results (.cache/venues/city/run_<City>_reanalysed.json and _claims.csv).
// Prints one table row per city and the cleared-four lines. Usage: node scripts/venues/city_report.mjs

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";

const DIR = path.resolve(".cache/venues/city");
const rows = [];
const four = [];
for (const f of fs.readdirSync(DIR).filter((x) => /^run_.*_reanalysed\.json$/.test(x)).sort()) {
  const city = f.replace(/^run_|_reanalysed\.json$/g, "").replace(/_/g, " ");
  const runs = JSON.parse(fs.readFileSync(path.join(DIR, f), "utf8"));
  const claimsFile = path.join(DIR, f.replace("_reanalysed.json", "_claims.csv"));
  const claims = fs.existsSync(claimsFile) ? Papa.parse(fs.readFileSync(claimsFile, "utf8"), { header: true, skipEmptyLines: true }).data : [];
  const species = new Set(claims.filter((c) => c.counts === "yes").map((c) => c.species));
  for (const c of claims.filter((c) => c.cleared_four)) four.push({ city, ...c });
  rows.push({
    city, state: runs[0]?.state ?? "", tried: runs.length, readable: runs.filter((r) => r.readable).length,
    mezcal: runs.filter((r) => r.mezcal_seen).length, one: runs.filter((r) => r.counted?.length >= 1).length,
    verified: runs.filter((r) => r.qualifies).length, species: [...species].sort().join(", "),
    four: [...new Set(claims.filter((c) => c.cleared_four).map((c) => c.cleared_four))].join(", "),
  });
}
console.log("city | tried | readable | mezcal on page | 1+ species | verified 2+ | species counted | cleared four");
for (const r of rows) console.log(`${r.city}, ${r.state} | ${r.tried} | ${r.readable} | ${r.mezcal} | ${r.one} | ${r.verified} | ${r.species} | ${r.four || "none"}`);
fs.writeFileSync(path.join(DIR, "city_report.csv"), Papa.unparse(rows));
fs.writeFileSync(path.join(DIR, "cleared_four_lines.csv"), Papa.unparse(four));
