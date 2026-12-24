// Polite fetching for the menu stage. Obeys robots.txt and noindex, at most one
// request per second per host, conditional requests, and never works around blocks.

import { hasNoindex, isAllowed, parseRobots, USER_AGENT } from "./robots.mjs";

const lastRequestAt = new Map();
const robotsCache = new Map();
export const MIN_INTERVAL_MS = 1000;

export async function throttle(host, now = () => Date.now(), sleep = (ms) => new Promise((r) => setTimeout(r, ms))) {
  const last = lastRequestAt.get(host) || 0;
  const wait = last + MIN_INTERVAL_MS - now();
  // Claim the slot before waiting, so parallel readers of one host still queue a second apart.
  lastRequestAt.set(host, now() + Math.max(0, wait));
  if (wait > 0) await sleep(wait);
}

async function rawGet(url, extraHeaders = {}, timeoutMs = 15000) {
  const u = new URL(url);
  await throttle(u.host);
  return fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "text/html,application/pdf;q=0.9,*/*;q=0.5", ...extraHeaders },
    redirect: "follow",
    signal: AbortSignal.timeout(timeoutMs),
  });
}

async function robotsFor(url) {
  const u = new URL(url);
  if (robotsCache.has(u.origin)) return robotsCache.get(u.origin);
  let groups = [];
  try {
    const res = await rawGet(`${u.origin}/robots.txt`);
    if (res.ok) groups = parseRobots(await res.text());
  } catch { /* no robots.txt reachable: treated as allowed */ }
  robotsCache.set(u.origin, groups);
  return groups;
}

// Interstitial pages served instead of the site (Cloudflare "Just a moment...", "Attention Required!").
export const BOT_CHECK_PAGE = /<title>\s*(just a moment\.*|attention required! \| cloudflare|access denied|please wait\.*)\s*<\/title>|window\._cf_chl_opt|cf-browser-verification/i;

/** True when the response is a bot check (Cloudflare marks challenges with cf-mitigated). */
export function isBotCheck(status, headers) {
  const get = (k) => (typeof headers?.get === "function" ? headers.get(k) : headers?.[k]) ?? "";
  return /challenge/i.test(get("cf-mitigated"));
}

/** Retry-After as seconds (number or HTTP date); null when absent or unreadable. */
export function retryAfterSeconds(value, now = Date.now()) {
  if (!value) return null;
  if (/^\d+$/.test(value.trim())) return Number(value.trim());
  const t = Date.parse(value);
  return Number.isNaN(t) ? null : Math.max(0, Math.round((t - now) / 1000));
}

/**
 * Fetch one page politely.
 * @returns {{ok:boolean, reason?:string, status?:number, contentType?:string, body?:Buffer, text?:string, etag?:string, lastModified?:string, notModified?:boolean}}
 * reason is one of the fixed failure reasons: blocked, timeout, parse_error, or "robots" / "noindex" (skipped, not a failure).
 */
export async function politeGet(url, { etag, lastModified } = {}) {
  const u = new URL(url);
  const groups = await robotsFor(url);
  if (!isAllowed(groups, `${u.pathname}${u.search}`)) return { ok: false, reason: "robots" };
  const cond = {};
  if (etag) cond["If-None-Match"] = etag;
  if (lastModified) cond["If-Modified-Since"] = lastModified;
  let res;
  try {
    res = await rawGet(url, cond);
  } catch (err) {
    return { ok: false, reason: err?.name === "TimeoutError" ? "timeout" : "parse_error", cause: err?.cause?.code };
  }
  // A redirect to another host lands under that host's own robots.txt.
  const finalUrl = res.url || url;
  const f = new URL(finalUrl);
  if (f.host !== u.host && !isAllowed(await robotsFor(finalUrl), `${f.pathname}${f.search}`)) return { ok: false, reason: "robots" };
  if (res.status === 304) return { ok: true, notModified: true, status: 304 };
  // A Cloudflare (or similar) bot check is a block: recorded and skipped, never worked around.
  if (isBotCheck(res.status, res.headers)) return { ok: false, reason: "blocked", botCheck: true, status: res.status };
  // 429 carries Retry-After so a caller reading many pages can back off and try again later.
  if (res.status === 429) return { ok: false, reason: "blocked", status: 429, retryAfter: retryAfterSeconds(res.headers.get("retry-after")) };
  if ([401, 403].includes(res.status)) return { ok: false, reason: "blocked", status: res.status };
  if (!res.ok) return { ok: false, reason: "parse_error", status: res.status };
  const contentType = res.headers.get("content-type") || "";
  let body;
  try { body = Buffer.from(await res.arrayBuffer()); } catch (err) { return { ok: false, reason: err?.name === "TimeoutError" ? "timeout" : "parse_error", cause: err?.cause?.code }; }
  const isText = /text\/html|text\/plain|xml/.test(contentType) || contentType === "";
  const text = isText ? body.toString("utf8") : undefined;
  if (text && BOT_CHECK_PAGE.test(text.slice(0, 4000))) return { ok: false, reason: "blocked", botCheck: true, status: res.status };
  if (hasNoindex(res.headers, text)) return { ok: false, reason: "noindex", status: res.status };
  return {
    ok: true, status: res.status, url: finalUrl, contentType, body, text,
    etag: res.headers.get("etag") || undefined,
    lastModified: res.headers.get("last-modified") || undefined,
  };
}

/** Links worth following from a venue site: menu, drinks, mezcal pages on the same host. At most `limit` pages. */
export function pickMenuLinks(html, baseUrl, limit = 5) {
  const base = new URL(baseUrl);
  const out = [];
  const seen = new Set([base.toString()]);
  const re = /<a\s+[^>]*href=["']([^"'#]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  const hint = /(menu|carta|mezcal|drinks|bebidas|cocktail|spirits|destilad|bar\b|karta)/i;
  let m;
  while ((m = re.exec(String(html))) && out.length < limit) {
    let href;
    try { href = new URL(m[1], base); } catch { continue; }
    if (!/^https?:$/.test(href.protocol)) continue;
    const label = m[2].replace(/<[^>]+>/g, " ");
    const sameHost = href.host === base.host;
    const isPdf = /\.pdf($|\?)/i.test(href.pathname);
    if (!sameHost && !isPdf) continue;
    if (!hint.test(href.pathname) && !hint.test(label)) continue;
    const key = href.toString();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(key);
  }
  return out;
}
