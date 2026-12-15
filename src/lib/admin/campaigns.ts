import { pressDb } from "@/lib/press-links";
import { londonDayRange, londonToday } from "@/lib/metrics/time";
import { ga4AccessToken, ga4Report } from "@/lib/metrics/ga4-oauth";
import { LAUNCH_DAY } from "@/lib/admin/period";

/**
 * Data for the "Campaign links" card at the top of the admin dashboard.
 *
 * 1. UTM campaigns: rows in `campaign_events` (written by /api/track when a
 *    visitor lands with utm_campaign, see src/components/SiteAnalytics.tsx).
 *    Any new link with utm_campaign appears here on its own; add a friendly
 *    name to CAMPAIGN_NAMES if the raw campaign value is not clear enough.
 *    GA4 sessions for the same campaigns sit beside them once GA4 is connected
 *    (/api/ga4/connect, see src/lib/metrics/ga4-oauth.ts), back to launch.
 * 2. Tracked social links: `social_clicks` (mezcalomano.com/go/<source>-<target>,
 *    the email signatures first), bots left out.
 */

export const CAMPAIGN_NAMES: Record<string, string> = {
  "christmas-2026": "Christmas letter 2026",
};

const SOCIAL_SOURCES: Record<string, string> = { sig: "Email signature" };
const SOCIAL_TARGETS = ["ig", "tt", "pin"] as const;
export type SocialTarget = (typeof SOCIAL_TARGETS)[number];

export type CampaignRow = {
  campaign: string;
  name: string;
  via: string; // "xmas-letter / email"
  visits: number; // in the period
  shopVisits: number; // visits in the period that clicked through to the shop
  totalVisits: number; // since the first visit
  totalShopVisits: number;
  firstAt: string;
  lastAt: string;
  topClicks: { name: string; value: number }[]; // where visitors in the period clicked to
  ga4Sessions: number | null; // GA4 sessions in the period (null = GA4 not read)
  ga4TotalSessions: number | null; // GA4 sessions since launch
};

/** "connected", "not connected" or the error GA4 gave. */
export type Ga4Status = "connected" | "not connected" | string;

export type SocialRow = { source: string; name: string; period: Record<SocialTarget, number>; total: Record<SocialTarget, number> };

export type CampaignSummary = { campaigns: CampaignRow[]; social: SocialRow[]; error: string | null; ga4: Ga4Status };

type Ga4Campaign = { via: Map<string, number>; period: number; total: number; firstDay: string; lastDay: string };

/** GA4 sessions per campaign since launch. GA4 days are in the property's time zone (Los Angeles), so period edges are approximate. */
async function ga4Campaigns(from: string, to: string): Promise<{ status: Ga4Status; rows: Map<string, Ga4Campaign> }> {
  const rows = new Map<string, Ga4Campaign>();
  try {
    const token = await ga4AccessToken();
    if (!token) return { status: "not connected", rows };
    const report = await ga4Report(token, {
      dateRanges: [{ startDate: LAUNCH_DAY, endDate: londonToday() }],
      dimensions: [{ name: "sessionCampaignName" }, { name: "sessionSource" }, { name: "sessionMedium" }, { name: "date" }],
      metrics: [{ name: "sessions" }],
      limit: 10000,
    });
    for (const r of report) {
      const [rawCampaign, source, medium, d] = r.dims;
      const campaign = (rawCampaign ?? "").trim().toLowerCase();
      // GA4 puts its own channel names in brackets: (direct), (organic), (referral), (not set) ...
      if (!campaign || campaign.startsWith("(")) continue;
      const day = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
      const n = r.metrics[0] ?? 0;
      const row = rows.get(campaign) ?? { via: new Map(), period: 0, total: 0, firstDay: day, lastDay: day };
      const via = [source, medium].filter((v) => v && v !== "(not set)").join(" / ") || "(no source)";
      row.via.set(via, (row.via.get(via) ?? 0) + n);
      row.total += n;
      if (day >= from && day <= to) row.period += n;
      if (day < row.firstDay) row.firstDay = day;
      if (day > row.lastDay) row.lastDay = day;
      rows.set(campaign, row);
    }
    return { status: "connected", rows };
  } catch (err) {
    return { status: err instanceof Error ? err.message : "GA4 could not be read", rows };
  }
}

type EventRow = {
  created_at: string;
  type: "landing" | "click";
  visit_id: string;
  campaign: string;
  source: string | null;
  medium: string | null;
  target_url: string | null;
  target_host: string | null;
};

const isShop = (host: string | null) => !!host && /(^|\.)shop\.mezcalomano\.com$|myshopify\.com$/.test(host);

function clickName(url: string | null, host: string | null): string {
  if (!url) return host ?? "(unknown)";
  try {
    const u = new URL(url);
    const h = u.hostname.replace(/^www\./, "");
    return u.pathname && u.pathname !== "/" ? `${h}${u.pathname}` : h;
  } catch {
    return host ?? "(unknown)";
  }
}

const emptyTargets = (): Record<SocialTarget, number> => ({ ig: 0, tt: 0, pin: 0 });

export async function campaignSummary(from: string, to: string): Promise<CampaignSummary> {
  const db = pressDb();
  if (!db) return { campaigns: [], social: [], error: "Supabase is not set up for this deployment.", ga4: "not connected" };

  const start = londonDayRange(from).start.getTime();
  const end = londonDayRange(to).end.getTime();
  const inPeriod = (iso: string) => {
    const t = new Date(iso).getTime();
    return t >= start && t < end;
  };

  const [events, social, ga4] = await Promise.all([
    db
      .from("campaign_events")
      .select("created_at,type,visit_id,campaign,source,medium,target_url,target_host")
      .order("created_at", { ascending: true })
      .limit(20000),
    db.from("social_clicks").select("created_at,source,target").eq("is_bot", false).limit(20000),
    ga4Campaigns(from, to),
  ]);
  const ga4Read = ga4.status === "connected";

  const errors = [events.error?.message, social.error?.message].filter(Boolean);

  // UTM campaigns, grouped by campaign value.
  const byCampaign = new Map<string, EventRow[]>();
  for (const e of (events.data ?? []) as EventRow[]) {
    const list = byCampaign.get(e.campaign) ?? [];
    list.push(e);
    byCampaign.set(e.campaign, list);
  }

  const campaigns: CampaignRow[] = [];
  for (const [campaign, rows] of byCampaign) {
    const landings = rows.filter((r) => r.type === "landing");
    if (landings.length === 0) continue;
    const shopVisitIds = new Set(rows.filter((r) => r.type === "click" && isShop(r.target_host)).map((r) => r.visit_id));
    const periodLandings = landings.filter((r) => inPeriod(r.created_at));
    const periodIds = new Set(periodLandings.map((r) => r.visit_id));

    const clicks = new Map<string, number>();
    for (const r of rows) {
      if (r.type !== "click" || !periodIds.has(r.visit_id)) continue;
      const name = clickName(r.target_url, r.target_host);
      clicks.set(name, (clicks.get(name) ?? 0) + 1);
    }

    // The most common source / medium pair names the link.
    const pairs = new Map<string, number>();
    for (const r of landings) {
      const key = [r.source, r.medium].filter(Boolean).join(" / ") || "(no source)";
      pairs.set(key, (pairs.get(key) ?? 0) + 1);
    }
    const via = [...pairs.entries()].sort((a, b) => b[1] - a[1])[0][0];

    campaigns.push({
      campaign,
      name: CAMPAIGN_NAMES[campaign] ?? campaign,
      via,
      visits: periodLandings.length,
      shopVisits: [...periodIds].filter((id) => shopVisitIds.has(id)).length,
      totalVisits: landings.length,
      totalShopVisits: landings.filter((r) => shopVisitIds.has(r.visit_id)).length,
      firstAt: landings[0].created_at,
      lastAt: landings[landings.length - 1].created_at,
      topClicks: [...clicks.entries()]
        .map(([name, value]) => ({ name, value }))
        .sort((a, b) => b.value - a.value)
        .slice(0, 5),
      ga4Sessions: ga4Read ? (ga4.rows.get(campaign)?.period ?? 0) : null,
      ga4TotalSessions: ga4Read ? (ga4.rows.get(campaign)?.total ?? 0) : null,
    });
  }

  // Campaigns GA4 saw that the site's own counter never did (before it existed, or other landing hosts).
  for (const [campaign, g] of ga4.rows) {
    if (campaigns.some((c) => c.campaign === campaign)) continue;
    campaigns.push({
      campaign,
      name: CAMPAIGN_NAMES[campaign] ?? campaign,
      via: [...g.via.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "(no source)",
      visits: 0,
      shopVisits: 0,
      totalVisits: 0,
      totalShopVisits: 0,
      firstAt: `${g.firstDay}T12:00:00Z`,
      lastAt: `${g.lastDay}T12:00:00Z`,
      topClicks: [],
      ga4Sessions: g.period,
      ga4TotalSessions: g.total,
    });
  }
  campaigns.sort((a, b) => b.firstAt.localeCompare(a.firstAt)); // newest campaign first

  // Tracked social links (/go/), grouped by where the link was placed.
  // The email signature row always shows, even before its first click.
  const bySource = new Map<string, SocialRow>([
    ["sig", { source: "sig", name: SOCIAL_SOURCES.sig, period: emptyTargets(), total: emptyTargets() }],
  ]);
  for (const c of (social.data ?? []) as { created_at: string; source: string; target: SocialTarget }[]) {
    if (!SOCIAL_TARGETS.includes(c.target)) continue;
    const row =
      bySource.get(c.source) ??
      { source: c.source, name: SOCIAL_SOURCES[c.source] ?? c.source, period: emptyTargets(), total: emptyTargets() };
    row.total[c.target] += 1;
    if (inPeriod(c.created_at)) row.period[c.target] += 1;
    bySource.set(c.source, row);
  }

  return {
    campaigns,
    social: [...bySource.values()],
    ga4: ga4.status,
    error: errors.length ? `Could not read every table: ${errors.join("; ")}` : null,
  };
}
