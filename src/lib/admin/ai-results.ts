import { addDays, buildSummary } from "@/lib/admin/summary";
import { ga4AccessToken, ga4Report } from "@/lib/metrics/ga4-oauth";
import { classifyOrder, fetchOrders } from "@/lib/metrics/orders";
import { searchConsoleAi, type SearchConsoleAi } from "@/lib/metrics/search-console";
import { londonDayRange, londonToday } from "@/lib/metrics/time";
import { classifyReferrer, normalizeHost } from "@/lib/press-referrers";

/**
 * What really happened, next to what the monthly check says the AIs answer (admin AI answers page).
 * Last 90 days, read when the page opens:
 *   - visits from AI assistants: GA4 for the main site, stored Cloudflare referrers for the shop
 *   - paid orders whose first or last visit came straight from an AI assistant (Shopify)
 *   - Google's own count of how often our pages showed in AI Overviews and AI Mode (Search Console)
 * Each part fails on its own: null plus a message, never a false zero.
 */

export const AI_RESULT_DAYS = 90;

type Part<T> = { data: T; error: null } | { data: null; error: string };

export type AiResults = {
  from: string;
  to: string;
  site: Part<{ visits: number; allVisits: number; pages: { assistant: string; path: string; visits: number }[] }>;
  shop: Part<{ visits: number }>;
  orders: Part<{ fromAi: number; paid: number; sourceKnown: number }>;
  google: SearchConsoleAi;
};

async function part<T>(label: string, read: () => Promise<T>): Promise<Part<T>> {
  try {
    return { data: await read(), error: null };
  } catch (err) {
    return { data: null, error: `${label}: ${err instanceof Error ? err.message : "could not be read"}` };
  }
}

async function siteVisits(from: string, to: string) {
  const token = await ga4AccessToken();
  if (!token) throw new Error("not connected");
  const dateRanges = [{ startDate: from, endDate: to }];
  const metrics = [{ name: "sessions" }];
  const [all, rows] = await Promise.all([
    ga4Report(token, { dateRanges, metrics }),
    ga4Report(token, {
      dateRanges,
      metrics,
      dimensions: [{ name: "sessionSource" }, { name: "landingPage" }],
      dimensionFilter: { filter: { fieldName: "sessionDefaultChannelGroup", stringFilter: { value: "AI Assistant" } } },
      orderBys: [{ metric: { metricName: "sessions" }, desc: true }],
      limit: 1000,
    }),
  ]);
  const pages = rows.map((r) => ({ assistant: r.dims[0], path: r.dims[1] && r.dims[1] !== "(not set)" ? r.dims[1] : "page not recorded", visits: r.metrics[0] ?? 0 }));
  return { visits: pages.reduce((n, p) => n + p.visits, 0), allVisits: all[0]?.metrics[0] ?? 0, pages: pages.slice(0, 10) };
}

async function shopVisits(from: string, to: string) {
  const s = await buildSummary(from, to, { compare: false });
  const rows = s.current.top("web_shop", "visits_by_referrer", 500);
  if (!rows.length) throw new Error("no referrers stored for this period");
  return { visits: rows.filter((r) => classifyReferrer(r.name) === "ai").reduce((n, r) => n + r.value, 0) };
}

async function aiOrders(from: string, to: string) {
  const nodes = await fetchOrders(londonDayRange(from).start, londonDayRange(to).end);
  const paid = nodes.filter((o) => classifyOrder(o) === "paid");
  // Some assistants (ChatGPT) also tag their links with utm_source, which survives when the referrer is hidden.
  const visits = paid.map((o) => [o.customerJourneySummary?.firstVisit, o.customerJourneySummary?.lastVisit].filter((v) => v != null));
  const isAi = (raw: string | null | undefined) => Boolean(raw) && classifyReferrer(normalizeHost(raw)) === "ai";
  return {
    paid: paid.length,
    sourceKnown: visits.filter((v) => v.some((x) => x.referrerUrl || x.utmParameters?.source)).length,
    fromAi: visits.filter((v) => v.some((x) => isAi(x.referrerUrl) || isAi(x.utmParameters?.source))).length,
  };
}

export async function aiResults(): Promise<AiResults> {
  const to = londonToday();
  const from = addDays(to, -(AI_RESULT_DAYS - 1));
  const [site, shop, orders, google] = await Promise.all([
    part("Google Analytics", () => siteVisits(from, to)),
    part("Shop visits", () => shopVisits(from, to)),
    part("Shopify orders", () => aiOrders(from, to)),
    searchConsoleAi(from, to),
  ]);
  return { from, to, site, shop, orders, google };
}
