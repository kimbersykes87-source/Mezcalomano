import { requireAdmin } from "@/lib/admin/auth";
import { buildSummary, latestRuns, SITE, type Period } from "@/lib/admin/summary";
import { latestInstagram, latestSnapshot, pinterestCards, postCards, tiktokCards } from "@/lib/admin/instagram-manual";
import { isCumulative, periodKey as readPeriod, periodRange, longDay } from "@/lib/admin/period";
import SocialView, { type SocialData, type Stat } from "./SocialView";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata = { title: "Social Media" };

const LEVELS = new Set(["followers", "following", "posts"]);

const TT_LEVELS = new Set(["followers", "following", "likes_total", "videos", "total_video_views", "total_reach", "total_new_followers", "total_profile_views"]);

const PIN_LEVELS = new Set(["followers", "following", "pins", "boards", "monthly_views"]);
const LEVELS_BY_SOURCE: Record<string, Set<string>> = { tiktok: TT_LEVELS, pinterest: PIN_LEVELS, pinterest_daily: new Set() };

function stat(cur: Period, prev: Period, key: string, label: string, help: string, metrics: string[], source = "instagram"): Stat {
  const metric = metrics.find((m) => cur.value(source, m) !== null) ?? metrics[0];
  const levels = LEVELS_BY_SOURCE[source] ?? LEVELS;
  return {
    key,
    label,
    value: cur.value(source, metric),
    previous: prev.value(source, metric),
    kind: (levels.has(metric) ? "level" : "flow") as Stat["kind"],
    help,
  };
}

const londonTime = (iso: string) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" });

export default async function Page({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  await requireAdmin("/social");
  const { p } = await searchParams;
  const key = readPeriod(p);
  const { from, to } = periodRange(key);
  const [summary, runs, ig, posts, tt, videos, pin, pins] = await Promise.all([
    buildSummary(from, to, { compare: !isCumulative(key) }),
    latestRuns(),
    latestInstagram(),
    postCards(),
    latestSnapshot("tiktok"),
    tiktokCards(),
    latestSnapshot("pinterest"),
    pinterestCards(),
  ]);
  const cur = summary.current;
  const prev = summary.previous;
  const run = runs.find((r) => r.source === "instagram");
  const followers = summary.headlines.find((h) => h.key === "ig_followers");
  const ttRun = runs.find((r) => r.source === "tiktok");
  const ttNotConnected = !tt && (!ttRun || /not connected yet/i.test(ttRun.detail ?? ""));
  const pinRun = runs.find((r) => r.source === "pinterest");
  const pinNotConnected = !pin && (!pinRun || /not connected yet/i.test(pinRun.detail ?? ""));

  const audience: Stat[] = [
    {
      key: "followers",
      label: "Followers",
      value: followers?.value ?? null,
      previous: followers?.previous ?? null,
      kind: "level" as const,
      help: "People following @mezcalomano",
    },
    stat(cur, prev, "following", "Following", "Accounts we follow", ["following"]),
    stat(cur, prev, "posts", "Posts", "Posts on the profile", ["posts"]),
  ].filter((s) => s.value !== null);

  const activity: Stat[] = [
    stat(cur, prev, "views", "Views", "Times posts and reels were seen", ["views"]),
    stat(cur, prev, "reach", "Viewers", "Different people who saw something", ["reach"]),
    stat(cur, prev, "profile_views", "Profile visits", "People who opened the profile", ["profile_views"]),
    stat(cur, prev, "interactions", "Interactions", "Likes, comments, saves and shares", ["total_interactions", "interactions"]),
    stat(cur, prev, "accounts_engaged", "Accounts engaged", "People who interacted at all", ["accounts_engaged"]),
    stat(cur, prev, "link_taps", "Link taps", "Taps on the link in the bio", ["profile_links_taps", "website_clicks"]),
  ].filter((s) => s.value !== null);

  const tapMetric = cur.value("instagram", "profile_links_taps") !== null ? "profile_links_taps" : "website_clicks";
  const socialVisits = cur
    .top(SITE, "visits_by_referrer", 40)
    .filter((r) => /instagram|tiktok|facebook|fb\.|meta|pinterest|pin\.it/i.test(r.name))
    .slice(0, 8);

  const data: SocialData = {
    periodKey: key,
    rangeText: `${longDay(from)} to ${longDay(to)} (London time).${key === "week" ? "" : " Includes today so far."}`,
    instagram: {
      ok: run ? run.ok : ig ? true : null,
      lastRun: run ? londonTime(run.ran_at) : null,
      figuresDay: ig?.day ?? null,
      tokenDays: ig?.values.token_days_left ?? null,
      detail: run?.detail ?? null,
    },
    audience,
    activity,
    viewsChart: [
      { name: "Views", color: "#dfb725", points: cur.series("instagram", "views") },
      { name: "Viewers", color: "#b86744", points: cur.series("instagram", "reach") },
    ],
    actionsChart: [
      { name: "Profile visits", color: "#dfb725", points: cur.series("instagram", "profile_views") },
      { name: "Link taps", color: "#b86744", points: cur.series("instagram", tapMetric) },
    ],
    posts: posts.cards,
    socialVisits,
    tiktok: {
      status: {
        ok: ttNotConnected ? null : ttRun ? ttRun.ok : tt ? true : null,
        lastRun: ttRun && !ttNotConnected ? londonTime(ttRun.ran_at) : null,
        figuresDay: tt?.day ?? null,
        tokenDays: tt?.values.token_days_left ?? null,
        detail: ttRun?.detail ?? null,
      },
      connected: !ttNotConnected,
      business: tt?.values.total_reach !== undefined,
      stats: [
        stat(cur, prev, "tt_followers", "Followers", "People following @mezcalomano", ["followers"], "tiktok"),
        stat(cur, prev, "tt_views", "Video views", "All views of the latest 100 videos", ["total_video_views"], "tiktok"),
        stat(cur, prev, "tt_reach", "People reached", "Viewers of the latest 100 videos, added up per video", ["total_reach"], "tiktok"),
        stat(cur, prev, "tt_new_followers", "Followers from videos", "New followers the latest 100 videos brought in", ["total_new_followers"], "tiktok"),
        stat(cur, prev, "tt_profile_views", "Profile visits from videos", "Profile visits from the latest 100 videos", ["total_profile_views"], "tiktok"),
        stat(cur, prev, "tt_likes", "Likes", "All likes on the account", ["likes_total"], "tiktok"),
        stat(cur, prev, "tt_videos", "Videos", "Videos on the profile", ["videos"], "tiktok"),
        stat(cur, prev, "tt_following", "Following", "Accounts we follow", ["following"], "tiktok"),
      ].filter((s) => s.value !== null),
      videos: videos.cards,
    },
    pinterest: {
      status: {
        ok: pinNotConnected ? null : pinRun ? pinRun.ok : pin ? true : null,
        lastRun: pinRun && !pinNotConnected ? londonTime(pinRun.ran_at) : null,
        figuresDay: pin?.day ?? null,
        tokenDays: pin?.values.token_days_left ?? null,
        detail: pinRun?.detail ?? null,
      },
      connected: !pinNotConnected,
      account: [
        stat(cur, prev, "pin_followers", "Followers", "People following the Pinterest profile", ["followers"], "pinterest"),
        stat(cur, prev, "pin_monthly", "Monthly views", "Pinterest's own count of views in the last 30 days", ["monthly_views"], "pinterest"),
        stat(cur, prev, "pin_pins", "Pins", "Pins on the profile", ["pins"], "pinterest"),
        stat(cur, prev, "pin_boards", "Boards", "Boards on the profile", ["boards"], "pinterest"),
      ].filter((s) => s.value !== null),
      activity: [
        stat(cur, prev, "pin_impr", "Impressions", "Times our Pins were shown", ["impressions"], "pinterest_daily"),
        stat(cur, prev, "pin_saves", "Saves", "Times people saved our Pins to their boards", ["saves"], "pinterest_daily"),
        stat(cur, prev, "pin_clicks", "Pin clicks", "Taps to open a Pin up close", ["pin_clicks"], "pinterest_daily"),
        stat(cur, prev, "pin_out", "Outbound clicks", "Clicks from a Pin through to the shop or site", ["outbound_clicks"], "pinterest_daily"),
      ].filter((s) => s.value !== null),
      impressionsChart: [{ name: "Impressions", color: "#dfb725", points: cur.series("pinterest_daily", "impressions") }],
      clicksChart: [
        { name: "Saves", color: "#dfb725", points: cur.series("pinterest_daily", "saves") },
        { name: "Outbound clicks", color: "#b86744", points: cur.series("pinterest_daily", "outbound_clicks") },
      ],
      pins: pins.cards,
    },
  };

  return <SocialView data={data} />;
}
