import { serviceClient } from "@/lib/metrics/store";
import { londonToday } from "@/lib/metrics/time";
import { addDays } from "./summary";

/**
 * Hand-entered Instagram figures (used until the Instagram API connection works).
 * Stored in metrics_daily under source 'instagram', dated the Sunday that ends
 * the week, so the dashboard and the Monday email read them like API data.
 * followers and posts are levels (the count on that day); the rest are the week's totals
 * (Instagram's last 7 days).
 */

/** The figures on Instagram's Professional dashboard (Insights), named as the dashboard names them. */
export const FIELDS = [
  { key: "followers", metric: "followers", label: "Total followers", required: true },
  { key: "profileVisits", metric: "profile_views", label: "Profile visits", required: true },
  { key: "views", metric: "views", label: "Views", required: false },
  { key: "viewers", metric: "reach", label: "Viewers", required: false },
  { key: "interactions", metric: "interactions", label: "Interactions", required: false },
  { key: "accountsEngaged", metric: "accounts_engaged", label: "Accounts engaged", required: false },
  { key: "linkTaps", metric: "website_clicks", label: "External link taps", required: false },
  { key: "posts", metric: "posts", label: "Posts", required: false },
] as const;

export type FieldKey = (typeof FIELDS)[number]["key"];
export type InstagramEntry = { weekEnd: string; values: Partial<Record<FieldKey, number>> };

const METRICS: string[] = FIELDS.map((f) => f.metric);

/** The week the form defaults to: the most recent Sunday on or before today (London), or the first Sunday after tracking began if that is earlier. */
export const FIRST_WEEK = "2026-10-25"; // baseline Sunday, the day before the figures start
const TRACKING_START = "2026-10-28";

export function upcomingSunday(): string {
  const today = londonToday();
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  return addDays(today, (7 - dow) % 7);
}

export function defaultWeekEnd(): string {
  const today = londonToday();
  const dow = new Date(`${today}T12:00:00Z`).getUTCDay();
  const recent = addDays(today, -dow);
  return recent < TRACKING_START ? upcomingSunday() : recent;
}

export function validateEntry(input: Record<string, unknown>): { ok: true; entry: InstagramEntry } | { ok: false; error: string } {
  const weekEnd = String(input.weekEnd ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(weekEnd) || Number.isNaN(Date.parse(weekEnd))) return { ok: false, error: "Pick a valid week." };
  if (new Date(`${weekEnd}T12:00:00Z`).getUTCDay() !== 0) return { ok: false, error: "The week must end on a Sunday." };
  if (weekEnd < FIRST_WEEK) return { ok: false, error: "Tracking starts on 28 Oct 2026." };
  if (weekEnd > upcomingSunday()) return { ok: false, error: "That week has not finished yet." };

  const values: InstagramEntry["values"] = {};
  for (const f of FIELDS) {
    const raw = input[f.key];
    const blank = raw === "" || raw == null;
    if (blank) {
      if (f.required) return { ok: false, error: `${f.label} is needed.` };
      continue;
    }
    const n = typeof raw === "number" ? raw : Number(String(raw).replace(/[, ]/g, ""));
    if (!Number.isInteger(n) || n < 0 || n > 100_000_000) return { ok: false, error: `${f.label} must be a whole number${f.required ? "" : ", or left blank"}.` };
    values[f.key] = n;
  }
  return { ok: true, entry: { weekEnd, values } };
}

export async function saveInstagramEntry(e: InstagramEntry, by: string): Promise<void> {
  const db = serviceClient();
  const del = await db.from("metrics_daily").delete().eq("day", e.weekEnd).eq("source", "instagram").in("metric", METRICS);
  if (del.error) throw new Error(del.error.message);
  const rows = FIELDS.filter((f) => e.values[f.key] !== undefined).map((f) => ({
    day: e.weekEnd,
    source: "instagram",
    dimension: "",
    metric: f.metric,
    value: e.values[f.key] as number,
  }));
  const ins = await db.from("metrics_daily").insert(rows);
  if (ins.error) throw new Error(ins.error.message);
  await db.from("metrics_runs").insert({
    day: e.weekEnd,
    source: "instagram_manual",
    ok: true,
    detail: `entered by hand (${by}): ${FIELDS.filter((f) => e.values[f.key] !== undefined).map((f) => `${f.label} ${e.values[f.key]}`).join(", ")}`,
  });
}

/** The entry already saved for a week, if any (to prefill the form). */
export async function savedEntry(weekEnd: string): Promise<Partial<Record<FieldKey, number>>> {
  const { data } = await serviceClient()
    .from("metrics_daily")
    .select("metric, value")
    .eq("day", weekEnd)
    .eq("source", "instagram")
    .eq("dimension", "")
    .in("metric", METRICS);
  const out: Partial<Record<FieldKey, number>> = {};
  for (const f of FIELDS) {
    const r = (data ?? []).find((x) => x.metric === f.metric);
    if (r) out[f.key] = Number(r.value);
  }
  return out;
}

export async function hasEntry(weekEnd: string): Promise<boolean> {
  const e = await savedEntry(weekEnd);
  if (e.followers !== undefined && e.profileVisits !== undefined) return true;
  // The nightly API pull saves yesterday's figures, so by Sunday evening the newest rows are dated Saturday.
  const d = await savedEntry(addDays(weekEnd, -1));
  return d.followers !== undefined && d.profileVisits !== undefined;
}

export type LatestInstagram = {
  day: string;
  values: Record<string, number>;
  prevDay: string | null;
  prev: Record<string, number>;
};

/** The newest Instagram snapshot (whatever its date) and the one before it, for the dashboard panel. */
export async function latestInstagram(): Promise<LatestInstagram | null> {
  return latestSnapshot("instagram");
}

/** The newest account level snapshot of a social source and the one before it. */
export async function latestSnapshot(source: string): Promise<LatestInstagram | null> {
  const { data } = await serviceClient()
    .from("metrics_daily")
    .select("day, metric, value")
    .eq("source", source)
    .eq("dimension", "")
    .order("day", { ascending: false })
    .limit(200);
  const rows = (data ?? []) as { day: string; metric: string; value: number }[];
  if (!rows.length) return null;
  const days = [...new Set(rows.map((r) => r.day))];
  const pick = (d: string) => Object.fromEntries(rows.filter((r) => r.day === d).map((r) => [r.metric, Number(r.value)]));
  return { day: days[0], values: pick(days[0]), prevDay: days[1] ?? null, prev: days[1] ? pick(days[1]) : {} };
}

export type PostCard = {
  shortcode: string;
  url: string;
  title: string;
  alt: string;
  thumb: string | null;
  postedOn: string | null;
  views: number;
  change: number | null;
  likes: number | null;
  comments: number | null;
  shares: number | null;
  /** Extra one-line figures, such as TikTok reach and watch time. */
  extra?: string[];
};

type PostMeta = { title: string | null; alt: string | null; thumb: string | null; postedOn: string | null; url: string | null };

/** Newest per post figures for a source, with the view change since the snapshot before, most viewed first. */
async function cardsFor(
  source: string,
  meta: Map<string, PostMeta>,
  fallback: { title: string; alt: string; url: (id: string) => string }
): Promise<{ day: string | null; cards: PostCard[] }> {
  const db = serviceClient();
  const metricQuery = (metric: string) =>
    db.from("metrics_daily").select("day, dimension, value").eq("source", source).eq("metric", metric).order("day", { ascending: false }).limit(1000);
  const [views, likesRes, commentsRes, sharesRes] = await Promise.all([
    metricQuery("post_views"),
    metricQuery("post_likes"),
    metricQuery("post_comments"),
    metricQuery("post_shares"),
  ]);
  const latest = new Map<string, { day: string; value: number }>();
  const before = new Map<string, number>();
  for (const r of (views.data ?? []) as { day: string; dimension: string; value: number }[]) {
    const prev = latest.get(r.dimension);
    if (!prev) latest.set(r.dimension, { day: r.day, value: Number(r.value) });
    else if (!before.has(r.dimension) && r.day < prev.day) before.set(r.dimension, Number(r.value));
  }
  const newest = (rows: { dimension: string; value: number }[] | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) if (!m.has(r.dimension)) m.set(r.dimension, Number(r.value));
    return m;
  };
  const likes = newest(likesRes.data as { dimension: string; value: number }[] | null);
  const comments = newest(commentsRes.data as { dimension: string; value: number }[] | null);
  const shares = newest(sharesRes.data as { dimension: string; value: number }[] | null);
  const keys = new Set([...meta.keys(), ...latest.keys()]);
  const cards = [...keys].map((k) => {
    const m = meta.get(k);
    const v = latest.get(k);
    return {
      shortcode: k,
      url: m?.url || fallback.url(k),
      title: m?.title || fallback.title,
      alt: m?.alt || m?.title || fallback.alt,
      thumb: m?.thumb ?? null,
      postedOn: m?.postedOn ?? null,
      views: v?.value ?? 0,
      change: v && before.has(k) ? v.value - (before.get(k) as number) : null,
      likes: likes.get(k) ?? null,
      comments: comments.get(k) ?? null,
      shares: shares.get(k) ?? null,
    };
  });
  cards.sort((a, b) => b.views - a.views);
  const day = [...latest.values()].map((x) => x.day).sort().pop() ?? null;
  return { day, cards };
}

/** Every known Instagram post with its newest figures, most viewed first. */
export async function postCards(): Promise<{ day: string | null; cards: PostCard[] }> {
  const { data } = await serviceClient().from("instagram_posts").select("shortcode, title, alt, thumb, posted_on");
  const meta = new Map<string, PostMeta>(
    (data ?? []).map((p) => [
      p.shortcode as string,
      { title: p.title as string, alt: p.alt as string, thumb: p.thumb as string, postedOn: p.posted_on as string, url: null },
    ])
  );
  return cardsFor("instagram", meta, { title: "New post", alt: "Instagram post", url: (k) => `https://www.instagram.com/p/${k}/` });
}

/** Every known TikTok video with its newest figures, most viewed first. */
export async function tiktokCards(): Promise<{ day: string | null; cards: PostCard[] }> {
  const { data } = await serviceClient().from("tiktok_videos").select("id, title, thumb, posted_on, share_url");
  const meta = new Map<string, PostMeta>(
    (data ?? []).map((v) => [
      v.id as string,
      { title: v.title as string, alt: null, thumb: v.thumb as string, postedOn: v.posted_on as string, url: v.share_url as string },
    ])
  );
  const result = await cardsFor("tiktok", meta, {
    title: "TikTok video",
    alt: "TikTok video cover",
    url: (k) => `https://www.tiktok.com/@mezcalomano/video/${k}`,
  });

  // TikTok API for Business adds reach and watch figures per video (none from the sandbox app).
  const db = serviceClient();
  const newestBy = async (metric: string) => {
    const { data: rows } = await db
      .from("metrics_daily")
      .select("day, dimension, value")
      .eq("source", "tiktok")
      .eq("metric", metric)
      .order("day", { ascending: false })
      .limit(500);
    const m = new Map<string, number>();
    for (const r of (rows ?? []) as { dimension: string; value: number }[]) if (!m.has(r.dimension)) m.set(r.dimension, Number(r.value));
    return m;
  };
  const [reach, avgWatch, fullRate, newFollowers] = await Promise.all([
    newestBy("post_reach"),
    newestBy("post_avg_watch"),
    newestBy("post_full_watch_rate"),
    newestBy("post_new_followers"),
  ]);
  for (const c of result.cards) {
    const extra: string[] = [];
    const r = reach.get(c.shortcode);
    if (r !== undefined) extra.push(`${r.toLocaleString("en-US")} reached`);
    const w = avgWatch.get(c.shortcode);
    if (w !== undefined) extra.push(`${w.toFixed(1)} s avg watch`);
    const f = fullRate.get(c.shortcode);
    if (f !== undefined) extra.push(`${Math.round(f <= 1 ? f * 100 : f)}% watched to the end`);
    const n = newFollowers.get(c.shortcode);
    if (n !== undefined && n > 0) extra.push(`${n} new followers`);
    if (extra.length) c.extra = extra;
  }
  return result;
}

/** Every known Pinterest Pin with its figures for the last 90 days, most impressions first. */
export async function pinterestCards(): Promise<{ day: string | null; cards: PostCard[] }> {
  const { data } = await serviceClient().from("pinterest_pins").select("id, title, thumb, posted_on");
  const meta = new Map<string, PostMeta>(
    (data ?? []).map((p) => [
      p.id as string,
      { title: p.title as string, alt: null, thumb: p.thumb as string, postedOn: p.posted_on as string, url: null },
    ])
  );
  return cardsFor("pinterest", meta, { title: "Pin", alt: "Pinterest Pin", url: (k) => `https://www.pinterest.com/pin/${k}/` });
}
