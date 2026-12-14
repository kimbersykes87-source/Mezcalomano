/**
 * Set one CONTENT_DATES entry in src/lib/content-dates.ts to today (UTC), so the sitemap lastmod follows real edits.
 * Usage: node scripts/bump-content-date.mjs speciesData
 * The directory bots run this when they change data/Species_Final - Website.csv.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const FILE = path.join(ROOT, "src", "lib", "content-dates.ts");
const key = process.argv[2];
if (!key || !/^[A-Za-z]+$/.test(key)) {
  console.error("Usage: node scripts/bump-content-date.mjs <key>");
  process.exit(1);
}
const today = new Date().toISOString().slice(0, 10);
const src = fs.readFileSync(FILE, "utf8");
const re = new RegExp(`(\\n\\s*${key}: ")\\d{4}-\\d{2}-\\d{2}(")`);
if (!re.test(src)) {
  console.error(`No CONTENT_DATES entry named ${key}`);
  process.exit(1);
}
fs.writeFileSync(FILE, src.replace(re, `$1${today}$2`));
console.log(`CONTENT_DATES.${key} = ${today}`);
