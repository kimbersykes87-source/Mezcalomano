import type { MetricRow } from "./store";

/**
 * Visitors and page views for mezcalomano.com from Vercel Web Analytics
 * (REST API /v1/query/web-analytics/visits/aggregate). Headline source for site
 * visits since 2026-12-07 (Kimber's decision); Cloudflare stays as `web_main`
 * for comparison and for the shop, which Vercel cannot see.
 *
 * Needs VERCEL_ANALYTICS_TOKEN: a Vercel access token on Kimber's account
 * (the project is a personal Hobby project, so no team id is sent).
 *
 * Hobby limits: only the latest 31 days can be queried, so the daily job is
 * what keeps the history. Own browsers are already out (the tracker does not
 * load with ?ignore=1), and previews are filtered out by environment.
 *
 * Metric names match the Cloudflare collector so the dashboard can read either.
 * "visits" here is Vercel's daily unique visitors.
 */

const PROJECT_ID = process.env.VERCEL_ANALYTICS_PROJECT_ID?.trim() || "prj_2ya4GDIktHXXe5GXFplt429wSkSc";
const API = "https://api.vercel.com/v1/query/web-analytics/visits/aggregate";

type Row = Record<string, string | number | undefined> & { visitors?: number; pageviews?: number };

async function aggregate(token: string, start: Date, end: Date, by: string, limit: number): Promise<Row[]> {
  const p = new URLSearchParams({
    projectId: PROJECT_ID,
    since: start.toISOString(),
    // The API rounds to the hour and includes the "until" hour, so stop one second before the next day.
    until: new Date(end.getTime() - 1000).toISOString(),
    by,
    limit: String(limit),
    filter: "environment eq 'production'",
  });
  const res = await fetch(`${API}?${p.toString()}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
  if (!res.ok) {
    let detail = "";
    try {
      const body = (await res.json()) as { error?: { message?: string } };
      detail = body.error?.message ? `: ${body.error.message}` : "";
    } catch {
      /* no body */
    }
    throw new Error(`Vercel Web Analytics returned HTTP ${res.status}${detail}`);
  }
  const json = (await res.json()) as { data?: Row[] };
  return json.data ?? [];
}

const label = (v: unknown, empty: string) => (typeof v === "string" && v.trim() ? v.trim() : empty);

/** The API folds everything past `limit` into one "Others" row; a top list is clearer without it. */
const named = (rows: Row[], key: string) => rows.filter((r) => r[key] !== "Others");

export async function collectVercel(start: Date, end: Date): Promise<MetricRow[]> {
  const token = process.env.VERCEL_ANALYTICS_TOKEN?.trim();
  if (!token) throw new Error("VERCEL_ANALYTICS_TOKEN is not set");

  const [total, paths, referrers, countries, devices] = await Promise.all([
    aggregate(token, start, end, "environment", 10),
    aggregate(token, start, end, "requestPath", 50),
    aggregate(token, start, end, "referrerHostname", 30),
    aggregate(token, start, end, "country", 30),
    aggregate(token, start, end, "deviceType", 10),
  ]);

  const head = total.find((r) => r.environment === "production");
  const rows: MetricRow[] = [
    { metric: "page_views", value: head?.pageviews ?? 0 },
    { metric: "visits", value: head?.visitors ?? 0 },
  ];
  for (const r of named(paths, "requestPath")) {
    const path = label(r.requestPath, "/");
    rows.push({ metric: "page_views_by_path", dimension: path, value: r.pageviews ?? 0 });
    rows.push({ metric: "visits_by_path", dimension: path, value: r.visitors ?? 0 });
  }
  for (const r of named(referrers, "referrerHostname")) rows.push({ metric: "visits_by_referrer", dimension: label(r.referrerHostname, "(direct)"), value: r.visitors ?? 0 });
  for (const r of named(countries, "country")) rows.push({ metric: "visits_by_country", dimension: label(r.country, "(unknown)"), value: r.visitors ?? 0 });
  for (const r of named(devices, "deviceType")) rows.push({ metric: "visits_by_device", dimension: label(r.deviceType, "(unknown)"), value: r.visitors ?? 0 });
  return rows;
}
