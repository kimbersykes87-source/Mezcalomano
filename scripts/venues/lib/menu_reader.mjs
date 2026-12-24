// Menu reader v2 (plan v3, Step 2 of the bar research). Follows menu, drinks, bar, spirits and mezcal
// links up to two levels, recognises hosted menu platforms, extracts text PDFs, and classifies every
// menu source so we can measure what is readable. Deterministic; OCR only when asked.
// Same politeness as everything else: politeGet (1 request per second per host, robots.txt, noindex).

import { politeGet } from "./http.mjs";
import { pdfToText, ocrImage } from "./menu_fetch.mjs";
import { htmlToText, safeDecode } from "./text.mjs";

export const MAX_MENU_PAGES = 8;
const HINT = /(menu|menus|carta|drink|drinks|bebidas|bar[-_]?menu|\bbar\b|cocktail|spirits|agave|mezcal|tequila|beverage|happy[-_ ]?hour|wine[-_ ]?list|libations|liquor)/i;

// Hosted menu and ordering platforms seen on US restaurant sites. readable says whether a polite
// deterministic reader can get menu text from the public page without logging in or running a browser.
export const PLATFORMS = [
  { name: "bentobox", re: /getbento\.com|bentobox/i, readable: "html" },
  { name: "popmenu", re: /popmenu\.com|popmenucdn|POPMENU/i, readable: "embedded_json" },
  { name: "spothopper", re: /spothopperapp\.com|spothopper/i, readable: "html" },
  { name: "toast", re: /toasttab\.com|toastweb/i, readable: "js_app" },
  { name: "squarespace", re: /squarespace\.com|static1\.squarespace/i, readable: "html" },
  { name: "wix", re: /wixstatic\.com|parastorage\.com|wix\.com/i, readable: "js_app" },
  { name: "singleplatform", re: /singleplatform/i, readable: "js_widget" },
  { name: "untappd", re: /untappd\.com|business\.untappd/i, readable: "js_widget" },
  { name: "chownow", re: /chownow\.com/i, readable: "js_app" },
  { name: "clover", re: /clover\.com\/online-ordering|cloverstatic/i, readable: "js_app" },
  { name: "square_online", re: /square\.site|squareup\.com\/store|weebly/i, readable: "js_app" },
  { name: "owner_com", re: /owner\.com|ownerio/i, readable: "html" },
  { name: "menufy", re: /menufy\.com/i, readable: "js_app" },
  { name: "olo", re: /olo\.com|olocdn/i, readable: "js_app" },
  { name: "doordash_storefront", re: /order\.online|doordash\.com\/store/i, readable: "js_app" },
  { name: "godaddy", re: /img1\.wsimg\.com|godaddy/i, readable: "html" },
  { name: "wordpress", re: /wp-content\//i, readable: "html" },
];

export function detectPlatforms(html) {
  return PLATFORMS.filter((p) => p.re.test(String(html ?? ""))).map((p) => p.name);
}

/** Popmenu pages carry the menu in an embedded Apollo state. Pull dish and section names as text lines. */
export function popmenuText(html) {
  const m = String(html).match(/window\.POPMENU_APOLLO_STATE\s*=\s*(\{[\s\S]*?\});\s*<\/script>/) || String(html).match(/__APOLLO_STATE__\s*=\s*(\{[\s\S]*?\});/);
  if (!m) return "";
  let state;
  try { state = JSON.parse(m[1]); } catch { return ""; }
  const lines = [];
  for (const v of Object.values(state)) {
    if (!v || typeof v !== "object") continue;
    if (/MenuSection/.test(v.__typename ?? "") && v.name) lines.push(`## ${v.name}`);
    if (/Dish|MenuItem/.test(v.__typename ?? "") && v.name) lines.push(`${v.name}${v.description ? ` ${v.description}` : ""}`);
  }
  return lines.join("\n");
}

/** Visible text is tiny although the HTML is large: a JavaScript shell. */
export function looksLikeJsShell(html, text) {
  return String(html ?? "").length > 20000 && String(text ?? "").replace(/\s+/g, " ").trim().length < 400;
}

export function menuLinks(html, baseUrl, limit = 10) {
  const base = new URL(baseUrl), out = [], seen = new Set([base.toString()]);
  const re = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(String(html))) && out.length < limit) {
    let href;
    try { href = new URL(m[1], base); } catch { continue; }
    if (!/^https?:$/.test(href.protocol)) continue;
    const label = m[2].replace(/<[^>]+>/g, " ");
    const file = /\.(pdf|jpe?g|png|webp)($|\?)/i.test(href.pathname);
    const sameSite = href.host.replace(/^www\./, "") === base.host.replace(/^www\./, "");
    const platform = PLATFORMS.some((p) => p.re.test(href.host));
    if (!sameSite && !file && !platform) continue;
    if (!HINT.test(safeDecode(href.pathname)) && !HINT.test(label)) continue;
    if (/(instagram|facebook|reservations?|careers|jobs|gift|privacy|login|cart(?!a))/i.test(href.pathname)) continue;
    const key = href.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}

/** Read a venue's menus. Returns sources [{url, kind, text}], platforms and a summary of kinds. */
export async function readVenueMenus(website, { ocr = false, get = politeGet } = {}) {
  const home = await get(website);
  if (!home.ok) return { ok: false, reason: home.reason, sources: [], platforms: [] };
  const platforms = new Set(detectPlatforms(home.text));
  const sources = [];
  const homeText = htmlToText(home.text ?? "");
  sources.push({ url: website, kind: looksLikeJsShell(home.text, homeText) ? "js_shell" : "html_text", text: homeText + "\n" + popmenuText(home.text) });
  const queue = menuLinks(home.text ?? "", website).map((u) => ({ u, depth: 1 }));
  const seen = new Set([website]);
  while (queue.length && sources.length < MAX_MENU_PAGES) {
    const { u, depth } = queue.shift();
    if (seen.has(u)) continue;
    seen.add(u);
    const res = await get(u);
    if (!res.ok) { sources.push({ url: u, kind: `fail_${res.reason}`, text: "" }); continue; }
    const ct = res.contentType ?? "";
    if (/pdf/i.test(ct) || /\.pdf($|\?)/i.test(u)) {
      let text = "";
      try { text = pdfToText(res.body); } catch { /* bad pdf */ }
      if (text.replace(/\s+/g, "").length >= 200) sources.push({ url: u, kind: "pdf_text", text });
      else if (ocr) sources.push({ url: u, kind: "pdf_image_ocr", text: "" });
      else sources.push({ url: u, kind: "pdf_image", text: "", bytes: res.body.length });
      continue;
    }
    if (/^image\//i.test(ct)) {
      if (ocr) { let text = ""; try { text = ocrImage(res.body); } catch { /* ocr failed */ } sources.push({ url: u, kind: "image_ocr", text }); }
      else sources.push({ url: u, kind: "image", text: "", bytes: res.body.length });
      continue;
    }
    for (const p of detectPlatforms(res.text)) platforms.add(p);
    const text = htmlToText(res.text ?? "") + "\n" + popmenuText(res.text);
    sources.push({ url: u, kind: looksLikeJsShell(res.text, text) ? "js_shell" : "html_text", text });
    if (depth < 2) for (const l of menuLinks(res.text ?? "", u, 6)) queue.push({ u: l, depth: depth + 1 });
  }
  const kinds = {};
  for (const s of sources) kinds[s.kind] = (kinds[s.kind] ?? 0) + 1;
  return { ok: true, sources, platforms: [...platforms], kinds };
}
