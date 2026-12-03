#!/usr/bin/env node
// Re-analyse a bar re-run offline with the current matcher (no fetching). Reads bar_rerun_<date>.json and
// the saved menu text, prints the before and after table by group, state and type, and writes an audit CSV
// with every counted claim and its evidence line. Usage: node scripts/venues/bar_reanalyze.mjs <bar_rerun.json>

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { buildAliasTable } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";

const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const file = process.argv[2];
const runs = JSON.parse(fs.readFileSync(file, "utf8"));
const TEXT_DIR = path.resolve(".cache/venues/menu_text");
const FOUR = { Castilla: /\bcastilla\b/i, Madrecuixe: /madre[\s-]?cui[sx]he/i, "Sierra Negra": /sierra\s+negra/i, Pulquero: /\bpulquero\b/i };
const audit = [];
for (const v of runs) {
  if (!v.text_id) continue;
  const sources = JSON.parse(fs.readFileSync(path.join(TEXT_DIR, `${v.text_id}.json`), "utf8"));
  const counted = new Set(), named = new Set(), countedLines = new Set();
  let mezcal = false;
  for (const s of sources) {
    if (!s.text) continue;
    if (/mezcal/i.test(s.text)) mezcal = true;
    const r = analyzeMenu({ text: s.text, format: s.kind === "pdf_text" ? "pdf" : "html" }, table);
    for (const c of r.claims) {
      const sp = c.species_slug || c.species_group;
      const ok = c.counts && !c.angustifolia_variant;
      if (ok) { counted.add(sp); countedLines.add(c.line_text); }
      if (ok || Object.values(FOUR).some((re) => re.test(c.line_text))) {
        named.add(sp);
        audit.push({ venue_ref: v.text_id, group: v.group, state: v.state, city: v.city ?? "", type: v.type, species: sp, counts: ok ? "yes" : "no",
          cleared_four: Object.entries(FOUR).find(([, re]) => re.test(c.line_text))?.[0] ?? "", reasons: c.reasons.join(";"),
          evidence_line: c.line_text.slice(0, 160), source_kind: s.kind, source_url: s.url });
      }
    }
  }
  // Two species from one ensemble bottle is one product: verification needs counted lines from 2 or more products.
  Object.assign(v, { mezcal_seen: mezcal, counted: [...counted], counted_lines: countedLines.size, qualifies: counted.size >= 2 && countedLines.size >= 2 });
}
const out = file.replace(/\.json$/, "_reanalysed.json");
fs.writeFileSync(out, JSON.stringify(runs));
const auditFile = file.replace(/\.json$/, "_claims.csv");
fs.writeFileSync(auditFile, Papa.unparse([...new Map(audit.map((a) => [`${a.venue_ref}|${a.species}|${a.evidence_line}`, a])).values()]));
console.log("group state type | tried | readable | mezcal on page | 1+ species | 2+ verified");
const keys = [...new Set(runs.map((x) => `${x.group} ${x.state} ${x.type}`))].sort();
for (const k of [...keys, "ALL"]) {
  const g = k === "ALL" ? runs : runs.filter((x) => `${x.group} ${x.state} ${x.type}` === k);
  console.log(`${k} | ${g.length} | ${g.filter((x) => x.readable).length} | ${g.filter((x) => x.mezcal_seen).length} | ${g.filter((x) => x.counted?.length >= 1).length} | ${g.filter((x) => x.qualifies).length}`);
}
console.log(`audit rows: ${auditFile}`);
