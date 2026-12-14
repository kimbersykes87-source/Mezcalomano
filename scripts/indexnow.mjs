/**
 * IndexNow: tell Bing (and Yandex, Seznam, Naver; Bing also feeds ChatGPT search) which pages changed, right after a
 * production deploy, so they recrawl in minutes instead of days. Google does not use IndexNow.
 *
 * Reads the live sitemap and submits the URLs whose lastmod is within the last DAYS days (default 2). No saved state:
 * deploy-triggered runs can't share the Actions cache (each runs on its own ref), so the dates do the job.
 * --all submits every URL (first setup, or after a site-wide change).
 * The key is public by design: it must be served at https://mezcalomano.com/<key>.txt (public/<key>.txt).
 *
 * Usage: node scripts/indexnow.mjs [--days 2] [--all] [--dry-run]
 */
const SITE = "https://mezcalomano.com";
const KEY = "50048a63348d105a84df883aa7772416";
const args = process.argv.slice(2);
const dryRun = args.includes("--dry-run");
const all = args.includes("--all");
const di = args.indexOf("--days");
const DAYS = di >= 0 ? Number(args[di + 1]) : 2;
const since = new Date(Date.now() - DAYS * 86400000).toISOString().slice(0, 10);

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
const changed = Object.keys(now).filter((u) => all || (now[u] && now[u].slice(0, 10) >= since));
console.log(`${Object.keys(now).length} URLs in the sitemap, ${changed.length} ${all ? "(all)" : `changed since ${since}`}.`);
for (const u of changed) console.log(`  ${u}`);

if (changed.length && !dryRun) {
  const res = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "content-type": "application/json; charset=utf-8" },
    body: JSON.stringify({ host: new URL(SITE).host, key: KEY, keyLocation: `${SITE}/${KEY}.txt`, urlList: changed.slice(0, 10000) }),
  });
  console.log(`IndexNow answered ${res.status} ${res.statusText}`);
  // 200 and 202 are both success (202 = key not checked yet).
  if (res.status !== 200 && res.status !== 202) process.exit(1);
}
