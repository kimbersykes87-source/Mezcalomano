import { pressDb, isBotClick } from "@/lib/press-links";
import { shopifyAdminQuery } from "@/lib/shopify-subscribe";
import { TEST_DISCOUNT_CODES } from "@/lib/metrics/exclude";
import { londonDayRange } from "@/lib/metrics/time";
import { BIO_PLATFORMS, BIO_TARGETS, type BioTarget } from "@/lib/bio";

/**
 * Data for the "Link in bio" card on the admin dashboard.
 * Views and taps: Supabase `bio_events` (src/app/bio). Orders: Shopify orders
 * whose first or last visit carried utm_campaign=bio (the Shop button's UTMs).
 */

export type BioPlatformRow = { platform: string; name: string; views: number; shopTaps: number };

export type BioSummary = {
  views: number;
  taps: Record<BioTarget, number>;
  viewsWithShopTap: number;
  viewsWithNoTap: number;
  platforms: BioPlatformRow[];
  orders: { count: number; netSales: number } | null; // null = Shopify could not be read
  ordersError: string | null;
  totalViews: number;
  firstAt: string | null;
  error: string | null;
};

type Row = { created_at: string; type: "view" | "tap"; visit_id: string | null; platform: string; target: BioTarget | null; is_bot: boolean; user_agent: string | null };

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
        firstVisit: { utmParameters: { campaign: string | null } | null } | null;
        lastVisit: { utmParameters: { campaign: string | null } | null } | null;
      } | null;
    }[];
  };
};

const ORDERS = /* GraphQL */ `
  query BioOrders($q: String!, $after: String) {
    orders(first: 100, after: $after, query: $q) {
      pageInfo { hasNextPage endCursor }
      nodes {
        test tags cancelledAt discountCodes
        subtotalPriceSet { shopMoney { amount } }
        totalRefundedSet { shopMoney { amount } }
        customerJourneySummary {
          firstVisit { utmParameters { campaign } }
          lastVisit { utmParameters { campaign } }
        }
      }
    }
  }
`;

const num = (v: string | undefined) => {
  const x = Number(v);
  return Number.isFinite(x) ? x : 0;
};

async function bioOrders(startIso: string, endIso: string) {
  const testCodes = new Set(TEST_DISCOUNT_CODES.map((c) => c.toUpperCase()));
  let count = 0;
  let netSales = 0;
  let after: string | null = null;
  for (let page = 0; page < 30; page++) {
    const data: OrdersPage = await shopifyAdminQuery<OrdersPage>(ORDERS, {
      q: `created_at:>='${startIso}' created_at:<'${endIso}'`,
      after,
    });
    for (const o of data.orders.nodes) {
      if (o.test || o.tags.some((t) => t.toLowerCase() === "test") || o.cancelledAt) continue;
      if (o.discountCodes.some((c) => testCodes.has(c.toUpperCase()))) continue;
      const j = o.customerJourneySummary;
      const isBio = [j?.lastVisit?.utmParameters?.campaign, j?.firstVisit?.utmParameters?.campaign].some(
        (c) => c?.toLowerCase() === "bio",
      );
      if (!isBio) continue;
      count++;
      netSales += num(o.subtotalPriceSet.shopMoney.amount) - num(o.totalRefundedSet.shopMoney.amount);
    }
    if (!data.orders.pageInfo.hasNextPage) break;
    after = data.orders.pageInfo.endCursor;
  }
  return { count, netSales: Math.round(netSales * 100) / 100 };
}

const emptyTaps = (): Record<BioTarget, number> => ({ shop: 0, find: 0, directory: 0 });

export async function bioSummary(from: string, to: string): Promise<BioSummary> {
  const empty: BioSummary = {
    views: 0,
    taps: emptyTaps(),
    viewsWithShopTap: 0,
    viewsWithNoTap: 0,
    platforms: [],
    orders: null,
    ordersError: null,
    totalViews: 0,
    firstAt: null,
    error: null,
  };
  const db = pressDb();
  if (!db) return { ...empty, error: "Supabase is not set up for this deployment." };

  const start = londonDayRange(from).start;
  const end = londonDayRange(to).end;

  const events = await db
    .from("bio_events")
    .select("created_at,type,visit_id,platform,target,is_bot,user_agent")
    .order("created_at", { ascending: true })
    .limit(50000);

  if (events.error) return { ...empty, error: `Could not read bio_events: ${events.error.message}` };

  const rows = ((events.data ?? []) as Row[]).filter((r) => !r.is_bot && !isBotClick(r.user_agent));
  const views = rows.filter((r) => r.type === "view");
  const t0 = start.getTime();
  const t1 = end.getTime();
  const inPeriod = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= t0 && t < t1;
  };

  const periodViews = views.filter((r) => inPeriod(r.created_at));
  const periodTaps = rows.filter((r) => r.type === "tap" && inPeriod(r.created_at));

  const taps = emptyTaps();
  for (const t of periodTaps) if (t.target && BIO_TARGETS.includes(t.target)) taps[t.target]++;

  const tappedIds = new Set(periodTaps.map((t) => t.visit_id).filter(Boolean));
  const shopIds = new Set(periodTaps.filter((t) => t.target === "shop").map((t) => t.visit_id).filter(Boolean));

  const byPlatform = new Map<string, BioPlatformRow>();
  for (const v of periodViews) {
    const p = byPlatform.get(v.platform) ?? { platform: v.platform, name: BIO_PLATFORMS[v.platform]?.name ?? v.platform, views: 0, shopTaps: 0 };
    p.views++;
    byPlatform.set(v.platform, p);
  }
  for (const t of periodTaps) {
    if (t.target !== "shop") continue;
    const p = byPlatform.get(t.platform) ?? { platform: t.platform, name: BIO_PLATFORMS[t.platform]?.name ?? t.platform, views: 0, shopTaps: 0 };
    p.shopTaps++;
    byPlatform.set(t.platform, p);
  }
  const order = ["ig", "tt", "pin", "other"];

  // Shopify is only asked once the page has had visitors, so the dashboard stays fast before launch.
  const orders = periodViews.length
    ? await bioOrders(start.toISOString(), end.toISOString()).then(
        (o) => ({ ok: true as const, o }),
        (err: unknown) => ({ ok: false as const, err: err instanceof Error ? err.message : "Shopify could not be read" }),
      )
    : { ok: true as const, o: { count: 0, netSales: 0 } };

  return {
    views: periodViews.length,
    taps,
    viewsWithShopTap: periodViews.filter((v) => v.visit_id && shopIds.has(v.visit_id)).length,
    viewsWithNoTap: periodViews.filter((v) => !v.visit_id || !tappedIds.has(v.visit_id)).length,
    platforms: [...byPlatform.values()].sort((a, b) => order.indexOf(a.platform) - order.indexOf(b.platform)),
    orders: orders.ok ? orders.o : null,
    ordersError: orders.ok ? null : orders.err,
    totalViews: views.length,
    firstAt: views[0]?.created_at ?? null,
    error: null,
  };
}
