// Bottles per agave, images step 1: the producers' own sites (8 Dec 2026).
// For every producer with a website (hand set hosts and the Mezcalistas brand page link), read the sitemap and each
// page's title and main image, so bottles that no shop feed gave a producer photo can still get one.
// Output .bot/bottles/producer-pages.json: { "<Producer>": { website, pages: [{ url, title, image }] } }
//
//   node scripts/bottles/images_producers.mjs [--mezcalistas path] [--max-pages 60]

import fs from "node:fs";
import path from "node:path";
import { politeGet } from "../venues/lib/http.mjs";
import { sitemapUrls, pageInfo } from "./lib/sitemap.mjs";
import { bare } from "./lib/producers.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const MAX_PAGES = Number(opt("--max-pages", 60));
const NOT_SITES = /facebook|instagram|linkedin|youtube|twitter|tiktok|amazon|shopify\.com$|wordpress|linktr\.ee|google|apple|wine-searcher|untappd|vivino|drizly|totalwine|klwines|astorwines|minibar|reservebar|flaviar|masterofmalt|mezcalistas/i;

const PRODUCTS = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "producers.json"), "utf8")).producers;
const CONFIG = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "producer-config.json"), "utf8"));
const mzPath = opt("--mezcalistas", path.join(ROOT, ".bot", "bottles", "mezcalistas.json"));
const MZ = fs.existsSync(mzPath) ? JSON.parse(fs.readFileSync(mzPath, "utf8")).brands : {};

const sites = new Map(); // producer name -> origin
for (const [host, name] of Object.entries(CONFIG.hostProducer)) sites.set(name, `https://${host}`);
for (const p of PRODUCTS) {
  if (sites.has(p.name)) continue;
  const slug = p.mezcalistas?.match(/brand\/([^/]+)/)?.[1];
  const site = slug ? MZ[slug]?.website : null;
  if (site) { try { const u = new URL(site); if (!NOT_SITES.test(u.host)) sites.set(p.name, u.origin); } catch { /* bad link */ } }
}

const out = {};
for (const [name, origin] of sites) {
  try {
    const urls = await sitemapUrls(origin, politeGet);
    // Homepage links when there is no sitemap.
    const pages = [];
    const list = urls.length ? urls : [origin];
    const sample = list.length > MAX_PAGES ? list.filter((u) => /mezcal|product|tienda|shop|expres|botella|agave|tobal|espad|tepez|tepex|cuish|arroq|jabal|coyote|barril|ensamble/i.test(u)).slice(0, MAX_PAGES) : list;
    for (const url of sample) {
      const res = await politeGet(url);
      if (!res.ok) continue;
      const info = pageInfo(res.text ?? res.body.toString("utf8"), url);
      if (info?.image) pages.push({ url, title: info.title, image: new URL(info.image, url).toString() });
    }
    out[name] = { website: origin, bare: bare(name), pages };
    console.log(name, origin, `${pages.length} pages with an image of ${sample.length}`);
  } catch (e) { out[name] = { website: origin, error: String(e?.message ?? e).slice(0, 100), pages: [] }; console.log(name, "failed", e?.message); }
}
fs.mkdirSync(path.join(ROOT, ".bot", "bottles"), { recursive: true });
fs.writeFileSync(path.join(ROOT, ".bot", "bottles", "producer-pages.json"), JSON.stringify(out, null, 1));
console.log(`${Object.keys(out).length} producer sites, ${Object.values(out).filter((v) => v.pages.length).length} with product images.`);
