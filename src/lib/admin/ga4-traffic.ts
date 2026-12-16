import { ga4AccessToken, ga4Report } from "@/lib/metrics/ga4-oauth";
import { eachDay } from "@/lib/admin/period";

/**
 * Live GA4 figures for the Traffic section of the dashboard (read on page
 * open through the hola@ sign-in, see src/lib/metrics/ga4-oauth.ts):
 *   - daily sessions for the whole selected range (GA4 keeps full history,
 *     Vercel's API only 31 days)
 *   - sessions by channel (search, AI assistants, referral, social, direct...)
 *   - top pages with average engagement time (do people actually read?)
 * GA4 days are Los Angeles days (the property's time zone), so edges are approximate.
 */

export type Ga4Traffic = {
  status: "connected" | "not connected" | string;
  daily: { day: string; value: number | null }[];
  channels: { name: string; sessions: number; engagedRate: number }[];
  pages: { path: string; views: number; avgSeconds: number }[];
  totalSessions: number;
};

const empty = (from: string, to: string, status: string): Ga4Traffic => ({
  status,
  daily: eachDay(from, to).map((day) => ({ day, value: null })),
  channels: [],
  pages: [],
  totalSessions: 0,
});

export async function ga4Traffic(from: string, to: string): Promise<Ga4Traffic> {
  try {
    const token = await ga4AccessToken();
    if (!token) return empty(from, to, "not connected");
    const range = [{ startDate: from, endDate: to }];
    const [daily, channels, pages] = await Promise.all([
      ga4Report(token, { dateRanges: range, dimensions: [{ name: "date" }], metrics: [{ name: "sessions" }], limit: 1000 }),
      ga4Report(token, {
        dateRanges: range,
        dimensions: [{ name: "sessionDefaultChannelGroup" }],
        metrics: [{ name: "sessions" }, { name: "engagedSessions" }],
        orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
        limit: 20,
      }),
      ga4Report(token, {
        dateRanges: range,
        dimensions: [{ name: "pagePath" }],
        metrics: [{ name: "screenPageViews" }, { name: "activeUsers" }, { name: "userEngagementDuration" }],
        orderBys: [{ metric: { metricName: "screenPageViews" }, desc: true }],
        limit: 15,
      }),
    ]);

    const byDay = new Map(daily.map((r) => [`${r.dims[0].slice(0, 4)}-${r.dims[0].slice(4, 6)}-${r.dims[0].slice(6, 8)}`, r.metrics[0] ?? 0]));
    return {
      status: "connected",
      daily: eachDay(from, to).map((day) => ({ day, value: byDay.get(day) ?? 0 })),
      channels: channels.map((r) => ({
        name: r.dims[0] || "(other)",
        sessions: r.metrics[0] ?? 0,
        engagedRate: r.metrics[0] ? (r.metrics[1] ?? 0) / r.metrics[0] : 0,
      })),
      pages: pages.map((r) => ({
        path: r.dims[0] || "/",
        views: r.metrics[0] ?? 0,
        avgSeconds: r.metrics[1] ? (r.metrics[2] ?? 0) / r.metrics[1] : 0,
      })),
      totalSessions: daily.reduce((n, r) => n + (r.metrics[0] ?? 0), 0),
    };
  } catch (err) {
    return empty(from, to, err instanceof Error ? err.message : "GA4 could not be read");
  }
}

/** 95 -> "1m 35s", 12 -> "12s". */
export function fmtDuration(seconds: number): string {
  const s = Math.round(seconds);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}
