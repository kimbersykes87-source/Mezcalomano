import { shopifyAdminQuery } from "@/lib/shopify-subscribe";
import { TEST_DISCOUNT_CODES } from "@/lib/metrics/exclude";
import { londonToday } from "@/lib/metrics/time";
import { addDays } from "@/lib/admin/summary";
import { pressDb } from "@/lib/press-links";
import { classifyReferrer, matchOutlet, normalizeHost } from "@/lib/press-referrers";
import { section, type Section } from "./cache";

/**
 * Sites that sent visitors to mezcalomano.com and shop.mezcalomano.com in the
 * last 30 days, with or without one of our tracked links: visits from the
 * stored Cloudflare referrer counts, orders from Shopify matched on the
 * referring site of the buyer's last (then first) visit. Search, social, AI,
 * webmail, direct and our own domain are left out (see press-referrers.ts).
 */

export type SiteRow = {
  host: string;
  outlet: string | null;
  visits: number;
  visits7: number;
  orders: number;
  netSales: number;
};

export type SitesData = { rows: SiteRow[]; days: number; orders: Section<{ checked: number }> };

type OrdersPage = {
  orders: {
    pageInfo: { hasNextPage: boolean; endCursor: string | null };
    nodes: {
      test: boolean;
      tags: string[];
      cancelledAt: string | null;
      discountCodes: string[];
      subtotalPriceSet: { shopMoney: { amount: string } };
      totalRefundedSet: { shopMoney: { amount: string } };
      customerJourneySummary: {
        firstVisit: { referrerUrl: string | null } | null;
        lastVisit: { referrerUrl: string | null } | null;
      } | null;
    }[];
  };
};

const ORDERS = /* GraphQL */ `
  query SiteOrders($q: String!, $after: String) {
    orders(first: 100, after: $after, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes {
        test tags cancelledAt discountCodes
        subtotalPriceSet { shopMoney { amount } }
        totalRefundedSet { shopMoney { amount } }
        customerJourneySummary {
          firstVisit { referrerUrl }
          lastVisit { referrerUrl }
        }
      }
    }
  }
`;

const num = (v: string | undefined) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

async function ordersBySite(since: string) {
  const testCodes = new Set(TEST_DISCOUNT_CODES.map((c) => c.toUpperCase()));
  const found = new Map<string, { orders: number; netSales: number }>();
  let checked = 0;
  let after: string | null = null;
  for (let page = 0; page < 20; page++) {
    const data: OrdersPage = await shopifyAdminQuery<OrdersPage>(ORDERS, { q: `created_at:>='${since}'`, after });
    for (const o of data.orders.nodes) {
      if (o.test || o.tags.some((t) => t.toLowerCase() === "test") || o.cancelledAt) continue;
      if (o.discountCodes.some((c) => testCodes.has(c.toUpperCase()))) continue;
      checked++;
      const j = o.customerJourneySummary;
      const isSite = (u: string | null | undefined) => (u ? classifyReferrer(u) === "site" : false);
      const url = isSite(j?.lastVisit?.referrerUrl) ? j?.lastVisit?.referrerUrl : isSite(j?.firstVisit?.referrerUrl) ? j?.firstVisit?.referrerUrl : null;
      if (!url) continue;
      const host = normalizeHost(url);
      const f = found.get(host) ?? { orders: 0, netSales: 0 };
      f.orders++;
      f.netSales = Math.round((f.netSales + num(o.subtotalPriceSet.shopMoney.amount) - num(o.totalRefundedSet.shopMoney.amount)) * 100) / 100;
      found.set(host, f);
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }
  return { found, checked };
}

export async function livePressSites(days = 30): Promise<SitesData> {
  const db = pressDb();
  if (!db) throw new Error("Supabase service role is not configured");
  const today = londonToday();
  const from = addDays(today, -(days - 1));
  const from7 = addDays(today, -6);

  const [{ data: metrics, error: me }, { data: links, error: le }, ordersSection] = await Promise.all([
    db
      .from("metrics_daily")
      .select("day, dimension, value")
      .eq("metric", "visits_by_referrer")
      .in("source", ["web_main", "web_shop"])
      .gte("day", from)
      .limit(50000),
    db.from("press_links").select("outlet, name"),
    section(() => ordersBySite(from)),
  ]);
  if (me) throw new Error(`Referrers: ${me.message}`);
  if (le) throw new Error(`Outlets: ${le.message}`);

  const outlets = [...new Set((links ?? []).flatMap((l) => [l.outlet, l.name]).filter((x): x is string => Boolean(x)))];
  const rows = new Map<string, SiteRow>();
  const row = (host: string) => {
    let r = rows.get(host);
    if (!r) {
      r = { host, outlet: matchOutlet(host, outlets), visits: 0, visits7: 0, orders: 0, netSales: 0 };
      rows.set(host, r);
    }
    return r;
  };
  for (const m of metrics ?? []) {
    if (classifyReferrer(m.dimension) !== "site") continue;
    const r = row(normalizeHost(m.dimension));
    r.visits += Number(m.value);
    if (m.day >= from7) r.visits7 += Number(m.value);
  }
  if (ordersSection.ok) {
    for (const [host, o] of ordersSection.data.found) {
      const r = row(host);
      r.orders += o.orders;
      r.netSales = Math.round((r.netSales + o.netSales) * 100) / 100;
    }
  }
  const list = [...rows.values()].sort((a, b) => b.orders - a.orders || b.visits - a.visits || a.host.localeCompare(b.host)).slice(0, 40);
  return {
    rows: list,
    days,
    orders: ordersSection.ok ? { ok: true, data: { checked: ordersSection.data.checked } } : ordersSection,
  };
}
