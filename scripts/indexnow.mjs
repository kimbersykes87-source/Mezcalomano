/**
 * IndexNow: tell Bing (and Yandex, Seznam, Naver; Bing also feeds ChatGPT search) which pages changed, right after a
 * production deploy, so they recrawl in minutes instead of days. Google does not use IndexNow.
 *
 * Reads the live sitemap, compares each URL's lastmod with the copy saved by the last run (STATE file, kept in the
 * Actions cache), and submits only new or changed URLs. With no saved copy it submits everything once.
 * The key is public by design: it must be served at https://mezcalomano.com/<key>.txt (public/<key>.txt).
 *
 * Usage: node scripts/indexnow.mjs [--state .indexnow/state.json] [--dry-run]
 */
import fs from "node:fs";
import path from "node:path";

const SITE = "https://mezcalomano.com";
const KEY = "50048a63348d105a84df883aa7772416";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const si = args.indexOf("--state");
const STATE = si >= 0 ? args[si + 1] : ".indexnow/state.json";

async function sitemap() {
  const res = await fetch(`${SITE}/sitemap.xml`, { headers: { "cache-control": "no-cache" } });
  if (!res.ok) throw new Error(`sitemap ${res.status}`);
  const xml = await res.text();
  const out = {};
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/g)) {
    const loc = /<loc>([^<]+)<\/loc>/.exec(m[1])?.[1]?.trim();
    const mod = /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1]?.trim() ?? "";
    if (loc) out[loc] = mod;
  }
  return out;
}

const now = await sitemap();
let before = null;
try {
  before = JSON.parse(fs.readFileSync(STATE, "utf8"));
} catch {
  before = null;
}
const changed = Object.keys(now).filter((u) => !before || before[u] !== now[u]);
console.log(`${Object.keys(now).length} URLs in the sitemap, ${changed.length} new or changed${before ? "" : " (first run)"}.`);
for (const u of changed) console.log(`  ${u}`);

if (changed.length && !dryRun) {
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: changed.slice(0, 10000) }),
  });
  console.log(`IndexNow answered ${res.status} ${res.statusText}`);
  // 200 and 202 are both success (202 = key not checked yet). Anything else: keep the old state so the next run retries.
  if (res.status !== 200 && res.status !== 202) process.exit(1);
}
if (!dryRun) {
  fs.mkdirSync(path.dirname(STATE), { recursive: true });
  fs.writeFileSync(STATE, JSON.stringify(now, null, 2));
}
