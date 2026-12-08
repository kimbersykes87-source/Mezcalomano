// Bottles per agave: read each Mezcalistas brand page for facts we can cross-check (8 Dec 2026).
// Brand name, producer website, agaves named and the expressions listed. Image URLs are recorded as candidates
// only (they are Mezcalistas' or the brands' files: never shown or copied without clearance, see images.json).
// robots.txt allows /brand/ pages. Same manners as the other readers: politeGet, one request a second.
//
//   node scripts/bottles/mezcalistas.mjs   ->  .bot/bottles/mezcalistas.json

import fs from "node:fs";
import path from "node:path";
import { politeGet } from "../venues/lib/http.mjs";

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..", "..");
const slugs = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bottles", "mezcalistas-brands.json"), "utf8")).slugs;
const SOCIAL = /facebook|instagram|twitter|x\.com|youtube|tiktok|pinterest|linkedin|mezcalistas\.com|wp\.com|gravatar|google|wordpress|cloudflare|amazon-adsystem/i;
const AGAVES = /esp[aá]d[ií]n|tobal[aá]|tepeztate|tepextate|cuishe|madrecuixe|madrecuishe|arroque[nñ]o|jabal[ií]|barril|coyote|mexicano|bicuixe|tobaziche|sierra negra|cenizo|papalote|salmiana|pulquero|castilla|lamparillo|tepemete|verde|wocomahi|cincoa[nñ]ero|chahuiqui|lechuguilla|ensamble/gi;

const strip = (s) => String(s ?? "").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;/g, "'").replace(/&#8211;|&#8212;/g, "-").replace(/\s+/g, " ").trim();

export function parseBrand(html, slug) {
  const body = html.match(/<article[\s\S]*?<\/article>/i)?.[0] ?? html;
  const name = strip(html.match(/<h1[^>]*>([\s\S]*?)<\/h1>/i)?.[1] ?? slug);
  const links = [...body.matchAll(/<a[^>]+href=["'](https?:\/\/[^"']+)["']/gi)].map((m) => m[1]).filter((u) => !SOCIAL.test(new URL(u).host));
  const images = [...body.matchAll(/<img[^>]+>/gi)].map((m) => {
    const tag = m[0];
    const src = tag.match(/(?:data-src|data-lazy-src|src)=["']([^"']+)["']/i)?.[1];
    const big = tag.match(/srcset=["']([^"']+)["']/i)?.[1]?.split(",").map((x) => x.trim().split(" ")[0]).pop();
    return { src: (big ?? src ?? "").replace(/-\d+x\d+(\.\w+)$/, "$1"), alt: strip(tag.match(/alt=["']([^"']*)["']/i)?.[1] ?? "") };
  }).filter((i) => /wp-content\/uploads/.test(i.src));
  const captions = [...body.matchAll(/<(?:h[2-4]|figcaption|strong)[^>]*>([\s\S]*?)<\/(?:h[2-4]|figcaption|strong)>/gi)].map((m) => strip(m[1])).filter((t) => t && t.length < 90);
  const text = strip(body);
  const agaves = [...new Set((text.match(AGAVES) ?? []).map((a) => a.toLowerCase()))];
  return { slug, name, website: links[0] ?? null, otherLinks: links.slice(1, 4), agaves, expressions: captions.slice(0, 30), images, words: text.split(" ").length };
}

async function main() {
  const out = {};
  for (const slug of slugs) {
    const res = await politeGet(`https://www.mezcalistas.com/brand/${slug}/`);
    if (!res.ok) { out[slug] = { slug, failure: res.reason, status: res.status ?? null }; console.log(slug, res.reason); continue; }
    out[slug] = parseBrand(res.text ?? res.body.toString("utf8"), slug);
    console.log(slug, out[slug].website, out[slug].images.length, "images");
  }
  fs.mkdirSync(path.join(ROOT, ".bot", "bottles"), { recursive: true });
  fs.writeFileSync(path.join(ROOT, ".bot", "bottles", "mezcalistas.json"), JSON.stringify({ readAt: new Date().toISOString(), brands: out }, null, 1));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
