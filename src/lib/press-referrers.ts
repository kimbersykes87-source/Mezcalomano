/**
 * Which sites sent us visitors, with search engines, social apps, AI assistants,
 * webmail, direct visits and our own domain left out, so what remains is press,
 * blogs, newsletters and other people's pages. Pure functions, no network.
 */

export type RefKind = "own" | "direct" | "search" | "social" | "ai" | "email" | "site";

const AI_HOSTS = /(^|\.)(chatgpt\.com|chat\.openai\.com|openai\.com|gemini\.google\.com|bard\.google\.com|claude\.ai|perplexity\.ai|copilot\.microsoft\.com|you\.com|poe\.com)$/i;
const EMAIL_HOSTS = /(^|\.)(mail\.google\.com|outlook\.live\.com|outlook\.office\.com|outlook\.office365\.com|mail\.yahoo\.com|mail\.proton\.me|webmail\.[a-z0-9.-]+)$/i;
const SEARCH = new Set(["google", "bing", "duckduckgo", "ecosia", "yahoo", "brave", "yandex", "baidu", "startpage", "qwant", "kagi", "naver", "seznam"]);
const SOCIAL = new Set(["facebook", "fb", "instagram", "tiktok", "twitter", "x", "t", "reddit", "linkedin", "lnkd", "pinterest", "youtube", "youtu", "threads", "whatsapp", "snapchat"]);
const SECOND_LEVEL = new Set(["co", "com", "org", "net", "ac", "gov"]);
/** Blog and newsletter platforms: the site is the subdomain (name.substack.com), never the platform itself. */
const PLATFORMS = new Set(["substack", "medium", "wordpress", "blogspot", "beehiiv", "ghost", "tumblr", "wixsite", "squarespace", "linktr", "beacons", "bio", "carrd", "notion", "weebly"]);

/** Lower case, no protocol or path, and no www. or m. in front. */
export function normalizeHost(raw: string | null | undefined): string {
  let h = (raw ?? "").trim().toLowerCase();
  h = h.replace(/^[a-z]+:\/\//, "").replace(/[/?#].*$/, "").replace(/:\d+$/, "");
  return h.replace(/^(www|m|l|lm|mobile)\./, "");
}

/** The registrable part of a host, e.g. blog.example.co.uk gives example.co.uk. */
export function baseDomain(host: string): string {
  const labels = host.split(".").filter(Boolean);
  if (labels.length <= 2) return labels.join(".");
  const sl = labels[labels.length - 2];
  return SECOND_LEVEL.has(sl) && labels[labels.length - 1].length === 2 ? labels.slice(-3).join(".") : labels.slice(-2).join(".");
}

export function classifyReferrer(raw: string | null | undefined): RefKind {
  const host = normalizeHost(raw);
  if (!host || host === "(direct)" || host === "(unknown)" || host === "(none)") return "direct";
  const base = baseDomain(host);
  if (base === "mezcalomano.com") return "own";
  if (AI_HOSTS.test(host)) return "ai";
  if (EMAIL_HOSTS.test(host)) return "email";
  const label = base.split(".")[0];
  if (SEARCH.has(label)) return "search";
  if (SOCIAL.has(label)) return "social";
  return "site";
}

const compact = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/** The outlet whose name matches this site, e.g. www.mezcalculture.com matches "Mezcal Culture". */
export function matchOutlet(raw: string, outlets: string[]): string | null {
  const host = normalizeHost(raw);
  const base = baseDomain(host);
  const first = host.split(".")[0];
  const onPlatform = PLATFORMS.has(base.split(".")[0]);
  // On a platform only the subdomain says who it is; the bare platform matches nothing.
  const candidates = (onPlatform ? (host === base ? [] : [compact(first)]) : [compact(host), compact(first), compact(base.split(".")[0])]).filter((c) => c.length >= 5);
  for (const outlet of outlets) {
    const o = compact(outlet);
    if (o.length < 5) continue;
    if (candidates.some((c) => o.includes(c) || c.includes(o))) return outlet;
  }
  return null;
}

export type SiteVisits = { host: string; visits: number };

/** Adds up rows per site and keeps only real sites (no search, social, AI, email, direct or our own). */
export function siteVisits(rows: { name: string; value: number }[]): SiteVisits[] {
  const by = new Map<string, number>();
  for (const r of rows) {
    if (classifyReferrer(r.name) !== "site") continue;
    const host = normalizeHost(r.name);
    by.set(host, (by.get(host) ?? 0) + r.value);
  }
  return [...by].map(([host, visits]) => ({ host, visits })).sort((a, b) => b.visits - a.visits || a.host.localeCompare(b.host));
}
