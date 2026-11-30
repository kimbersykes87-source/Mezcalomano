#!/usr/bin/env node
// OCR the image menus the city sweeps found but could not read: scanned PDF menus (pdf_image) and menu
// photos (image). Text is added to the saved menu text as kind "ocr", so it is kept apart from typed menus.
// OCR claims never count on their own in the normal re-analysis; this script reports what they would add.
// Usage: node scripts/venues/ocr_menus.mjs [concurrency=4]   (NODE_USE_ENV_PROXY=1 behind a proxy)

import fs from "node:fs";
import path from "node:path";
import { buildAliasTable } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { politeGet } from "./lib/http.mjs";
import { ocrImage, ocrPdf } from "./lib/menu_fetch.mjs";

const conc = Number(process.argv[2] || 4);
const TEXT = path.resolve(".cache/venues/menu_text");
const D = path.resolve(".cache/venues/city");
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const venues = new Map();
for (const f of fs.readdirSync(D).filter((x) => /^run_.*_reanalysed\.json$/.test(x))) for (const v of JSON.parse(fs.readFileSync(path.join(D, f), "utf8"))) if (v.text_id && !venues.has(v.text_id)) venues.set(v.text_id, v);

const jobs = [];
for (const v of venues.values()) {
  const file = path.join(TEXT, `${v.text_id}.json`);
  if (!fs.existsSync(file)) continue;
  const src = JSON.parse(fs.readFileSync(file, "utf8"));
  const done = new Set(src.filter((s) => s.kind === "ocr").map((s) => s.url));
  for (const s of src) if ((s.kind === "image" || s.kind === "pdf_image") && !done.has(s.url)) jobs.push({ v, url: s.url, kind: s.kind, file });
}
console.log(`${jobs.length} image menus to OCR`);
let i = 0, ok = 0, mezcal = 0;
const t0 = Date.now();
const lock = new Map();
await Promise.all(Array.from({ length: conc }, async () => {
  while (i < jobs.length) {
    const j = jobs[i++];
    let r;
    try { r = await politeGet(j.url); } catch { r = { ok: false }; }
    let text = "";
    if (r.ok && r.body) {
      try { text = j.kind === "pdf_image" || /pdf/i.test(r.contentType ?? "") ? ocrPdf(r.body) : ocrImage(r.body); } catch { text = ""; }
    }
    if (text.replace(/\s+/g, "").length > 100) {
      ok++;
      if (/mezcal|agave|maguey/i.test(text)) mezcal++;
      // One writer per venue file at a time.
      while (lock.get(j.file)) await new Promise((res) => setTimeout(res, 50));
      lock.set(j.file, true);
      const src = JSON.parse(fs.readFileSync(j.file, "utf8"));
      src.push({ url: j.url, kind: "ocr", from: j.kind, text, last_modified: r.lastModified ?? null });
      fs.writeFileSync(j.file, JSON.stringify(src));
      lock.delete(j.file);
    }
    if ((ok + 1) % 50 === 0) console.log(`${i}/${jobs.length} read ${ok}, mention mezcal ${mezcal}`);
  }
}));
console.log(`OCR done in ${Math.round((Date.now() - t0) / 60000)} min: ${jobs.length} files, ${ok} gave text, ${mezcal} mention mezcal or agave`);

// What OCR would add if accepted: analyse OCR text as a typed menu (counting), then combine with the venue's typed claims.
const report = [];
for (const v of venues.values()) {
  const file = path.join(TEXT, `${v.text_id}.json`);
  if (!fs.existsSync(file)) continue;
  const src = JSON.parse(fs.readFileSync(file, "utf8"));
  const ocr = src.filter((s) => s.kind === "ocr");
  if (!ocr.length) continue;
  const species = new Set(), lines = [];
  for (const s of ocr) {
    const a = analyzeMenu({ text: s.text, format: "pdf" }, table);
    for (const c of a.claims.filter((c) => c.counts && !c.angustifolia_variant)) { species.add(c.species_slug || c.species_group); lines.push(c.line_text.slice(0, 120)); }
  }
  if (!species.size) continue;
  const before = new Set(v.counted ?? []);
  const after = new Set([...before, ...species]);
  report.push({ venue: v.text_id, city: v.city, state: v.state, ocr_species: [...species], newly_verified: !v.qualifies && after.size >= 2, lines: [...new Set(lines)].slice(0, 6) });
}
fs.writeFileSync(path.join(D, "ocr_report.json"), JSON.stringify(report, null, 1));
console.log(`venues where OCR finds species: ${report.length}; would newly verify: ${report.filter((r) => r.newly_verified).length}`);
