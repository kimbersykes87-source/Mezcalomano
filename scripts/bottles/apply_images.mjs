// Bottles per agave, images step 3: bring the collected pictures into the site (8 Dec 2026).
// Reads the claude/bottles-images branch checkout, writes data/bottles/image-manifest.json (compact) and copies the
// webp files whose tier images.json says to show into public/bottles/. Then run build.mjs to set image and credit.
//
//   node scripts/bottles/apply_images.mjs <path to the claude/bottles-images checkout>

import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const src = process.argv[2];
if (!src) { console.error("usage: apply_images.mjs <checkout of claude/bottles-images>"); process.exit(1); }
const { report, manifest } = JSON.parse(fs.readFileSync(path.join(src, "manifest.json"), "utf8"));
const policy = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "images.json"), "utf8"));
const pub = path.join(ROOT, "public", "bottles");
fs.rmSync(pub, { recursive: true, force: true });
fs.mkdirSync(pub, { recursive: true });
const pictures = {};
let copied = 0;
for (const [id, m] of Object.entries(manifest)) {
  if (!m.file) continue;
  pictures[id] = { tier: m.tier, src: m.src, page: m.page, host: m.host, w: m.w, h: m.h };
  if (!policy.baseUrl && policy.tiers?.[m.tier]?.show) { fs.copyFileSync(path.join(src, m.file), path.join(pub, m.file)); copied++; }
}
fs.writeFileSync(path.join(ROOT, "data", "bottles", "image-manifest.json"), JSON.stringify({ _about: "Written by apply_images.mjs from the claude/bottles-images branch.", report, pictures }));
console.log(`${Object.keys(pictures).length} pictures collected (${JSON.stringify(report.tiers)}), ${copied} copied to public/bottles for the shown tiers.`);
