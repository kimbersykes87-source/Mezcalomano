#!/usr/bin/env node
// Verify Common Crawl leads in the pilot states. For each lead site: read it live first (store catalog,
// sitemap, or menu pages, plus the exact mezcal addresses Common Crawl found). Only when the live site cannot
// be read, fall back to Common Crawl's archived copy of those addresses, dated to the crawl.
// Writes .cache/venues/cc/cc_verified.json. Usage: node scripts/venues/cc_verify.mjs   (NODE_USE_ENV_PROXY=1)

import fs from "node:fs";
import path from "node:path";
import Papa from "papaparse";
import { buildAliasTable } from "./lib/aliases.mjs";
import { analyzeMenu } from "./lib/extract.mjs";
import { politeGet } from "./lib/http.mjs";
import { analyzeCatalog, normalizeProducts } from "./lib/catalog.mjs";
import { analyzeSlugs, fetchSitemapUrls } from "./lib/sitemap.mjs";
import { readVenueMenus } from "./lib/menu_reader.mjs";
import { countClaims, fetchShopRange, rangeEvidence, summarizeRange } from "./lib/shop_range.mjs";
import { htmlToText } from "./lib/text.mjs";
import { fetchWarcRecord } from "./lib/ccarchive.mjs";

const DIR = path.resolve(process.env.CC_DIR || ".cache/venues/cc");
const table = buildAliasTable(fs.readFileSync("data/Species_Final - Website.csv", "utf8"));
const leads = Papa.parse(fs.readFileSync(path.join(DIR, "cc_leads.csv"), "utf8"), { header: true, skipEmptyLines: true }).data
  .filter((l) => Number(l.pilot_licences) > 0 || Number(l.overture_places) > 0)
  // Importers, distributors and brand sites are not venues (they show up as "beverage_supplier" or with brand portfolio pages).
  .filter((l) => !/(supplier|wholesale|distribut|manufactur|distillery|brewery|winery)/i.test(l.overture_category) && !/our-brands|\/brands?\//i.test(l.examples));
const hits = [];
for (const f of fs.readdirSync(DIR).filter((x) => /^hits_\d+\.csv$/.test(x))) hits.push(...Papa.parse(fs.readFileSync(path.join(DIR, f), "utf8"), { header: true, skipEmptyLines: true }).data.filter((r) => r.url && r.url !== "url"));
const root = (w) => { try { const p = new URL(/^https?:/.test(w) ? w : `https://${w}`).hostname.toLowerCase().replace(/^www\./, "").split("."); if (/(myshopify|square|wixsite|business|godaddysites|weebly)$/.test(p.at(-2) ?? "")) return p.join("."); const two = p.length > 2 && p.at(-1).length === 2 && /^(co|com|gob|gov|org|net|edu|ac)$/.test(p.at(-2)); return p.slice(two ? -3 : -2).join("."); } catch { return null; } };
const STORE_HINT = /(store|liquor|beverage|wine|spirits|bottle|cellar)/i;

// Groups (cuishe_group) never count as an agave; karwinskii names count one by one.
const countFrom = countClaims;

const out = [];
let i = 0;
await Promise.all(Array.from({ length: 6 }, async () => {
  while (i < leads.length) {
    const l = leads[i++];
    const site = `https://${l.domain}`;
    const urls = hits.filter((h) => root(h.url_host_name) === l.domain);
    const isStore = /store/.test(l.licence_types) || STORE_HINT.test(l.overture_category) || urls.some((h) => /\/(products?|shop|p)\//.test(h.url));
    const rec = { domain: l.domain, type: isStore ? "store" : "bar_or_restaurant", where: l.overture_where || l.pilot_states, licence: l.pilot_licences > 0, evidence: null };
    try {
      if (isStore) {
        // The whole mezcal range of the shop, not only the page it lands on (lib/shop_range.mjs).
        const range = await fetchShopRange(site, politeGet);
        if (range.ok) rec.evidence = rangeEvidence(range, summarizeRange(range.products, table));
        else if (range.botCheck) rec.skipped = "bot_check";
        if (!rec.evidence || rec.evidence.species.length < 2) {
          const s = await fetchSitemapUrls(site, politeGet);
          if (s.ok) { const e = { via: "live_sitemap", ...countFrom(analyzeSlugs(s.urls, table).result) }; if (!rec.evidence || e.species.length > rec.evidence.species.length) rec.evidence = e; }
        }
      } else {
        const m = await readVenueMenus(site);
        if (m.ok) {
          const text = m.sources.map((s) => s.text).join("\n");
          rec.evidence = { via: "live_menu", ...countFrom(analyzeMenu({ text, format: "html" }, table)) };
        }
      }
      // The exact addresses Common Crawl found: read them live, else from the archive.
      if (!rec.evidence || rec.evidence.species.length < 2) {
        const titles = [], texts = [];
        let archived = false;
        for (const h of urls.slice(0, 12)) {
          const live = await politeGet(h.url);
          let html = live.ok ? live.text : null;
          if (!html) {
            const w = await fetchWarcRecord(h.warc_filename, h.warc_record_offset, h.warc_record_length).catch(() => ({ ok: false }));
            if (w.ok && /html/.test(w.contentType)) { html = w.body.toString("utf8"); archived = true; rec.archived_date = w.date; }
          }
          if (!html) continue;
          const t = html.match(/<title[^>]*>([^<]{3,200})<\/title>/i)?.[1];
          if (t) titles.push(t.replace(/&amp;/g, "&").replace(/\s*[|\-–].*$/, ""));
          if (!isStore) texts.push(htmlToText(html));
        }
        const e = isStore
          ? { via: archived ? "archived_product_pages" : "live_product_pages", ...countFrom(analyzeCatalog(normalizeProducts({ products: titles.map((t) => ({ title: t, product_type: "Mezcal", variants: [{ price: "1" }] })) }, "shopify"), table)) }
          : { via: archived ? "archived_menu_pages" : "live_menu_pages", ...countFrom(analyzeMenu({ text: texts.join("\n"), format: "html" }, table)) };
        if (!rec.evidence || e.species.length > rec.evidence.species.length) rec.evidence = e;
      }
    } catch (err) { rec.error = String(err?.message ?? err).slice(0, 80); }
    rec.verified = Boolean(rec.evidence && rec.evidence.species.length >= 2 && rec.evidence.products >= 2);
    out.push(rec);
  }
}));
fs.writeFileSync(path.join(DIR, "cc_verified.json"), JSON.stringify(out, null, 1));
const v = out.filter((r) => r.verified);
console.log(`leads ${out.length}; verified ${v.length} (stores ${v.filter((r) => r.type === "store").length}, bars or restaurants ${v.filter((r) => r.type !== "store").length}); via ${JSON.stringify(v.reduce((m, r) => ((m[r.evidence.via] = (m[r.evidence.via] ?? 0) + 1), m), {}))}`);
for (const r of v) console.log(`${r.type} | ${r.domain} | ${r.where} | ${r.evidence.species.length} sp | ${r.evidence.via}`);
