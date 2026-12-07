import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Admin Directory page (7 Dec 2026): the weekly directory scan's suggestions and the links its checker
 * cannot open, with the hand decisions on them. Server only.
 *
 * Reads:  bot-reports branch on GitHub (report.json, suggestions.json), the species CSV on main,
 *         the open suggestions pull request, and public.directory_reviews (service key).
 * Writes: public.directory_reviews only. Apply records Keep/Drop for the whole batch; the Directory apply
 *         workflow (.github/workflows/directory-apply.yml, every 15 minutes) writes the kept links into the
 *         species CSV on main, seeds Supabase, closes the suggestions pull request and marks them applied.
 *         So Vercel needs no GitHub token: the repository is public and only read here.
 */

export const OWNER = "kimbersykes87-source";
export const REPO = "Mezcalomano";
const BOT_BRANCH = "bot/directory-suggestions";
const CSV_PATH = "data/Species_Final - Website.csv";
const SHOPS_PATH = "data/us-shops.json";
const HAND_OK_DAYS = 30;

// ---------- small helpers (same rules as scripts/directory-weekly.mjs) ----------
const norm = (s: string) => (s || "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
export const toSlug = (n: string) => norm(n).trim().replace(/\s+/g, "_").replace(/[^a-z0-9_]/g, "");
export const cleanUrl = (u: string) => {
  try {
    const x = new URL(u);
    return `${x.origin}${x.pathname}`.replace(/\/$/, "");
  } catch {
    return u;
  }
};
export const producerKey = (s: string) => norm(s).replace(/\bmezcal(es)?\b/g, "").replace(/[^a-z0-9]+/g, " ").trim();
const host = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
};
export const reviewKey = (slug: string, url: string) => `${slug}|${cleanUrl(url)}`;
/**
 * The seeder's duplicate rule (scripts/lib/producer-data.mjs, duplicate_producer): one producer may appear twice on an
 * agave only with links on different shops. Same name and same host is refused, and the whole seed stops.
 */
export const shopKey = (producer: string, url: string) => `${norm(producer).replace(/\s+/g, " ").trim()}|${host(url).toLowerCase()}`;

/** Kept suggestions that would break that rule: against the agave's current links, and against each other. */
export function shopClashes(
  kept: { id: string; slug: string; producer: string; to: string; from?: string }[],
  pairsOf: (slug: string) => { producer: string; url: string }[],
): Map<string, string> {
  const out = new Map<string, string>();
  const taken = new Set<string>();
  for (const s of kept) {
    const k = `${s.slug}|${shopKey(s.producer, s.to)}`;
    const listed = pairsOf(s.slug).some(
      (p) => p.url !== s.from && cleanUrl(p.url) !== cleanUrl(s.to) && shopKey(p.producer, p.url) === shopKey(s.producer, s.to),
    );
    if (listed) out.set(s.id, `${s.producer} is already listed at ${host(s.to)} for this agave`);
    else if (taken.has(k)) out.set(s.id, `two ${s.producer} bottles at ${host(s.to)} for one agave: keep only one`);
    else taken.add(k);
  }
  return out;
}

// ---------- CSV ----------
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else q = false;
      } else field += c;
    } else if (c === '"') q = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field.length || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((v) => v !== ""));
}
const csvField = (v: string) => (/[",\r\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

type Pair = { producer: string; url: string };
type SpeciesRow = { name: string; slug: string; pairs: Pair[]; row: string[]; quoted: boolean };

/** The species table with producers and links as pairs; write() gives the CSV back in the same shape. */
export function readDirectory(raw: string) {
  const nl = raw.includes("\r\n") ? "\r\n" : "\n";
  const rows = parseCsv(raw);
  const h = rows[0];
  const iN = h.indexOf("common_name");
  const iP = h.indexOf("producers");
  const iL = h.indexOf("producer_links");
  const species: SpeciesRow[] = rows.slice(1).map((r) => {
    const quoted = r[iP].startsWith('"') && r[iP].endsWith('"');
    const names = r[iP].replace(/^"+|"+$/g, "").split(",").map((s) => s.trim()).filter(Boolean);
    const links = r[iL].split(",").map((s) => s.trim()).filter(Boolean);
    return { row: r, name: r[iN].trim(), slug: toSlug(r[iN]), quoted, pairs: names.map((n, i) => ({ producer: n, url: links[i] || "" })) };
  });
  return {
    species,
    write(): string {
      for (const s of species) {
        const p = s.pairs.map((x) => x.producer).join(",");
        s.row[iP] = s.quoted ? `"${p}"` : p;
        s.row[iL] = s.pairs.map((x) => x.url).join(",");
      }
      return rows.map((r) => r.map(csvField).join(",")).join(nl) + nl;
    },
  };
}

// ---------- GitHub (public repository, read only, no token) ----------
/** Files come from raw.githubusercontent.com, which has no API rate limit (it may lag a few minutes). */
async function ghFile(path: string, ref: string): Promise<string | null> {
  const url = `https://raw.githubusercontent.com/${OWNER}/${REPO}/${encodeURIComponent(ref).replace(/%2F/g, "/")}/${path.split("/").map(encodeURIComponent).join("/")}`;
  const r = await fetch(url, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub read ${path}@${ref}: HTTP ${r.status}`);
  return r.text();
}

async function openPullRequest(): Promise<{ number: number; url: string; created: string } | null> {
  const r = await fetch(`https://api.github.com/repos/${OWNER}/${REPO}/pulls?state=open&head=${OWNER}:${encodeURIComponent(BOT_BRANCH)}`, {
    headers: { Accept: "application/vnd.github+json", "User-Agent": "mezcalomano-admin" },
    cache: "no-store",
  });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const list = (await r.json()) as { number: number; html_url: string; created_at: string }[];
  return list[0] ? { number: list[0].number, url: list[0].html_url, created: list[0].created_at } : null;
}

// ---------- page data ----------
export type Suggestion = {
  id: string;
  action: "add" | "swap";
  species: string;
  slug: string;
  producer: string;
  from?: string;
  to: string;
  title: string;
  shop: string;
  price: number;
  newHost?: string;
};
type Report = {
  date: string;
  mode: string;
  linksChecked: number;
  catalogProducts: number;
  suggestions: Omit<Suggestion, "id">[];
  firstStrike: { species: string; producer: string; note: string; url: string }[];
  urgent: { species: string; producer: string; url: string; why: string }[];
  autoChanges: { action: string; species: string; producer: string; from: string; to?: string }[];
  noUs: string[];
  oneUs: string[];
  blocked: { species: string; slug?: string; producer: string; url: string }[];
  handChecked?: { species: string; slug: string; producer: string; url: string; checkedOn: string }[];
  pullRequest?: string;
  runUrl?: string;
};

export type SuggestionRow = Suggestion & {
  /** Links this producer already has for the species on the live site: at US shops, and anywhere else (often their own site). */
  listedUs: string[];
  listedOther: string[];
  /** An earlier suggestion in this batch is for the same producer and species. */
  sameBatch: boolean;
  /** This producer already has a link at this same shop for the agave: keeping it would stop the seed. */
  sameShopListed: boolean;
  smallBottle: boolean;
  limited: boolean;
  live: boolean;
  decision: "kept" | "dropped" | null;
  applied: boolean;
};
export type LinkRow = {
  species: string;
  slug: string;
  producer: string;
  url: string;
  host: string;
  last: { result: "ok" | "sold_out" | "gone"; on: string } | null;
  due: boolean;
};
export type PageData = {
  reportDate: string;
  reportMode: string;
  runUrl: string | null;
  linksChecked: number;
  catalogProducts: number;
  pr: { number: number; url: string } | null;
  suggestionsDate: string | null;
  suggestions: SuggestionRow[];
  links: LinkRow[];
  firstStrike: Report["firstStrike"];
  urgent: Report["urgent"];
  oneUs: string[];
  noUs: string[];
  /** Keep/Drop for this batch is saved and waiting for the Directory apply job (every 15 minutes). */
  waiting: boolean;
  dbReady: boolean;
  warnings: string[];
};

type ReviewRow = { kind: string; species_slug: string; url: string; result: string; created_at: string; applied_at: string | null };

async function latestReviews(db: SupabaseClient | null) {
  const map = new Map<string, ReviewRow>();
  if (!db) return { map, ready: false };
  const { data, error } = await db
    .from("directory_reviews")
    .select("kind,species_slug,url,result,created_at,applied_at")
    .order("created_at", { ascending: false })
    .limit(5000);
  if (error) return { map, ready: false };
  for (const r of (data ?? []) as ReviewRow[]) {
    const k = `${r.kind}|${reviewKey(r.species_slug, r.url)}`;
    if (!map.has(k)) map.set(k, r);
  }
  return { map, ready: true };
}

const suggestionId = (s: { slug: string; to: string }) => reviewKey(s.slug, s.to);

async function loadSuggestionsFile(report: Report): Promise<{ date: string; suggestions: Report["suggestions"] }> {
  const raw = await ghFile("suggestions.json", "bot-reports");
  if (raw) {
    const j = JSON.parse(raw) as { date: string; suggestions: Report["suggestions"] };
    return { date: j.date, suggestions: j.suggestions ?? [] };
  }
  // Before the first run that writes suggestions.json, the latest report is the only copy.
  return { date: report.date, suggestions: report.suggestions ?? [] };
}

export async function loadPage(db: SupabaseClient | null): Promise<PageData> {
  const warnings: string[] = [];
  const reportRaw = await ghFile("report.json", "bot-reports");
  if (!reportRaw) throw new Error("No report on the bot-reports branch yet.");
  const report = JSON.parse(reportRaw) as Report;
  const [csv, shopsRaw, pr, sugFile, reviews] = await Promise.all([
    ghFile(CSV_PATH, "main"),
    ghFile(SHOPS_PATH, "main"),
    openPullRequest().catch((e) => {
      warnings.push(`Could not look up the pull request (${(e as Error).message}); showing the last batch anyway.`);
      return { number: 0, url: `https://github.com/${OWNER}/${REPO}/pulls`, created: "" };
    }),
    loadSuggestionsFile(report),
    latestReviews(db),
  ]);
  if (!reviews.ready) warnings.push("The directory_reviews table is not reachable, so hand checks cannot be saved yet.");
  const dir = readDirectory(csv ?? "common_name,producers,producer_links\n");
  const usHosts = new Set(((JSON.parse(shopsRaw ?? "{}") as { hosts?: string[] }).hosts ?? []).map((h) => h.replace(/^www\./, "")));
  const isUs = (u: string) => usHosts.has(host(u));

  // Suggestions: only while their pull request is open.
  const suggestions: SuggestionRow[] = [];
  if (pr) {
    const seen = new Set<string>();
    for (const s of sugFile.suggestions) {
      const sp = dir.species.find((x) => x.slug === s.slug);
      const pk = producerKey(s.producer);
      const listed = (sp?.pairs ?? []).filter((p) => producerKey(p.producer) === pk && p.url !== s.from).map((p) => p.url);
      const batchKey = `${s.slug}|${pk}`;
      const live = Boolean(sp?.pairs.some((p) => cleanUrl(p.url) === cleanUrl(s.to)));
      const rev = reviews.map.get(`suggestion|${suggestionId(s)}`);
      suggestions.push({
        ...s,
        id: suggestionId(s),
        listedUs: listed.filter(isUs),
        listedOther: listed.filter((u) => !isUs(u)),
        sameShopListed: (sp?.pairs ?? []).some(
          (p) => p.url !== s.from && cleanUrl(p.url) !== cleanUrl(s.to) && shopKey(p.producer, p.url) === shopKey(s.producer, s.to),
        ),
        sameBatch: seen.has(batchKey),
        smallBottle: /\b(50|100|200|375)\s?ml\b/i.test(s.title),
        limited: /\b(edition|limited|batch|lote)\b/i.test(s.title),
        live,
        decision: rev ? (rev.result as "kept" | "dropped") : null,
        applied: Boolean(rev?.applied_at),
      });
      seen.add(batchKey);
    }
  }

  // Links the checker cannot open: those still due, and those checked by hand recently.
  const now = Date.now();
  const fromReport = [
    ...(report.blocked ?? []).map((b) => ({ ...b, slug: b.slug ?? toSlug(b.species) })),
    ...(report.handChecked ?? []),
  ];
  const uniq = new Map<string, (typeof fromReport)[number]>();
  for (const b of fromReport) uniq.set(reviewKey(b.slug, b.url), b);
  const links: LinkRow[] = [...uniq.values()].map((b) => {
    const rev = reviews.map.get(`link|${reviewKey(b.slug, b.url)}`);
    const last = rev ? { result: rev.result as "ok" | "sold_out" | "gone", on: rev.created_at.slice(0, 10) } : null;
    const due = !last || (last.result === "ok" && (now - Date.parse(last.on)) / 86400000 > HAND_OK_DAYS);
    return { species: b.species, slug: b.slug, producer: b.producer, url: b.url, host: host(b.url), last, due };
  });
  links.sort((a, b) => a.host.localeCompare(b.host) || a.species.localeCompare(b.species, "es"));

  return {
    reportDate: report.date,
    reportMode: report.mode,
    runUrl: report.runUrl ?? null,
    linksChecked: report.linksChecked,
    catalogProducts: report.catalogProducts,
    pr: pr ? { number: pr.number, url: pr.url } : null,
    suggestionsDate: pr ? sugFile.date : null,
    suggestions,
    links,
    firstStrike: report.firstStrike ?? [],
    urgent: report.urgent ?? [],
    oneUs: report.oneUs ?? [],
    noUs: report.noUs ?? [],
    waiting: suggestions.length > 0 && suggestions.every((s) => s.decision && !s.applied),
    dbReady: reviews.ready,
    warnings,
  };
}

// ---------- writes ----------
export async function saveLinkCheck(
  db: SupabaseClient,
  input: { slug: string; url: string; result: string; note?: string },
): Promise<{ on: string }> {
  if (!["ok", "sold_out", "gone"].includes(input.result)) throw new Error("Unknown result");
  const reportRaw = await ghFile("report.json", "bot-reports");
  const report = JSON.parse(reportRaw ?? "{}") as Report;
  const all = [...(report.blocked ?? []), ...(report.handChecked ?? [])];
  const hit = all.find((b) => reviewKey(b.slug ?? toSlug(b.species), b.url) === reviewKey(input.slug, input.url));
  if (!hit) throw new Error("That link is not in the latest report.");
  const { data, error } = await db
    .from("directory_reviews")
    .insert({ kind: "link", species_slug: input.slug, species: hit.species, producer: hit.producer, url: hit.url, result: input.result, note: input.note?.slice(0, 300) || null })
    .select("created_at")
    .single();
  if (error) throw new Error(error.message);
  return { on: String(data.created_at).slice(0, 10) };
}

type ApplyResult = { kept: number; dropped: number };

/**
 * Records Keep or Drop for every suggestion in the batch. The Directory apply workflow puts the kept ones
 * live within about 15 minutes; dropped ones are never suggested again.
 */
export async function applySuggestions(db: SupabaseClient, keep: string[], drop: string[]): Promise<ApplyResult> {
  const pr = await openPullRequest().catch(() => undefined);
  if (pr === null) throw new Error("There is no open suggestions pull request. It may already have been applied.");
  const reportRaw = await ghFile("report.json", "bot-reports");
  const sugFile = await loadSuggestionsFile(JSON.parse(reportRaw ?? "{}") as Report);
  const byId = new Map(sugFile.suggestions.map((s) => [suggestionId(s), s]));
  const keepSet = new Set(keep.filter((id) => byId.has(id)));
  const dropSet = new Set(drop.filter((id) => byId.has(id) && !keepSet.has(id)));
  if (keepSet.size + dropSet.size !== byId.size) throw new Error("Decide every suggestion (Keep or Drop) before applying.");

  // Refuse what the seeder would refuse, so one bad pair cannot stop the whole batch going live.
  const csv = await ghFile(CSV_PATH, "main");
  const dir = readDirectory(csv ?? "common_name,producers,producer_links\n");
  const kept = [...keepSet].map((id) => ({ ...byId.get(id)!, id }));
  const clashes = shopClashes(kept, (slug) => dir.species.find((x) => x.slug === slug)?.pairs ?? []);
  if (clashes.size) throw new Error(`Not saved: ${[...clashes.values()].join("; ")}.`);

  const { data: waiting, error: readErr } = await db
    .from("directory_reviews")
    .select("species_slug,url")
    .eq("kind", "suggestion")
    .is("applied_at", null);
  if (readErr) throw new Error(readErr.message);
  const already = new Set((waiting ?? []).map((r) => reviewKey(r.species_slug as string, r.url as string)));
  if ([...byId.keys()].some((id) => already.has(id))) throw new Error("This batch is already saved and waiting to go live.");

  const rows = [...byId.values()].map((s) => ({
    kind: "suggestion",
    species_slug: s.slug,
    species: s.species,
    producer: s.producer,
    url: s.to,
    from_url: s.action === "swap" ? (s.from ?? null) : null,
    result: keepSet.has(suggestionId(s)) ? "kept" : "dropped",
  }));
  const { error } = await db.from("directory_reviews").insert(rows);
  if (error) throw new Error(error.message);
  return { kept: keepSet.size, dropped: dropSet.size };
}
