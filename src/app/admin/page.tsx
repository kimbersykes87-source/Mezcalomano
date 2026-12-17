import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { buildSummary, fmtMoney, fmtNumber, headlineChange, latestRuns, SITE, type Headline, type Period } from "@/lib/admin/summary";
import { latestInstagram } from "@/lib/admin/instagram-manual";
import { PERIODS, isCumulative, periodRange, longDay } from "@/lib/admin/period";
import PeriodSwitch from "./PeriodSwitch";
import LineChart from "./LineChart";
import AdminActions from "./AdminActions";
import CampaignLinks from "./CampaignLinks";
import BioLinks from "./BioLinks";
import { bioSummary } from "@/lib/admin/bio";
import { campaignSummary } from "@/lib/admin/campaigns";
import { ga4Traffic, fmtDuration } from "@/lib/admin/ga4-traffic";

export const metadata: Metadata = { title: "Dashboard" };
export const dynamic = "force-dynamic";

function Change({ h }: { h: Headline }) {
  const c = headlineChange(h);
  if (!c) return <div className="adm-tile-change">&nbsp;</div>;
  const cls = c.startsWith("+") || c === "new" ? "adm-up" : c.startsWith("-") ? "adm-down" : "";
  return (
    <div className="adm-tile-change">
      <span className={cls}>{c}</span> vs previous
    </div>
  );
}

function TopTable({ title, rows, unit, money }: { title: string; rows: { name: string; value: number }[]; unit: string; money?: boolean }) {
  return (
    <div>
      <h2>{title}</h2>
      {rows.length === 0 ? (
        <p className="adm-empty">Nothing yet for this period.</p>
      ) : (
        <table className="adm-table">
          <thead>
            <tr>
              <th>Name</th>
              <th className="num">{unit}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.name}>
                <td className="name">{r.name}</td>
                <td className="num">{money ? fmtMoney(r.value) : fmtNumber(r.value)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

function Funnel({ steps }: { steps: { label: string; value: number | null }[] }) {
  const first = steps[0]?.value ?? 0;
  if (!first) return <p className="adm-empty">No shop sessions in this period yet.</p>;
  return (
    <div>
      {steps.map((s) => {
        const v = s.value ?? 0;
        const share = first ? v / first : 0;
        return (
          <div className="adm-funnel-row" key={s.label}>
            <span>{s.label}</span>
            <div className="adm-funnel-bar" style={{ width: `${Math.max(share * 100, 0.5)}%` }} />
            <span className="num" style={{ textAlign: "right" }}>
              {fmtNumber(v)} <span className="adm-sub">{Math.round(share * 100)}%</span>
            </span>
          </div>
        );
      })}
    </div>
  );
}

function notesFor(p: Period, sources: string[]) {
  return sources.flatMap((s) => p.notes(s).map((n) => `${s}: ${n}`));
}

const SOURCE_NAMES: Record<string, string> = {
  web_vercel: "Website visits (Vercel, headline)",
  web_main: "Website visits (Cloudflare, backup)",
  web_shop: "Shop visits (Cloudflare)",
  shop: "Shop and orders (Shopify)",
  email: "Email list",
  contact: "Contact messages",
  clicks: "Outbound clicks",
  instagram: "Instagram (API)",
  instagram_manual: "Instagram (browser or form)",
  tiktok: "TikTok",
  pinterest: "Pinterest",
  weekly_email: "Monday email",
  weekly_email_test: "Monday email (test)",
  instagram_reminder: "Sunday reminder",
};

const KEY_TILES = ["orders", "net_sales", "site_visits", "shop_sessions", "ig_followers", "list_total"];

function Tile({ h }: { h: Headline }) {
  return (
    <div className="adm-tile">
      <div className="adm-tile-label">{h.label}</div>
      <div className="adm-tile-value">{h.format === "money" ? fmtMoney(h.value) : fmtNumber(h.value)}</div>
      <Change h={h} />
    </div>
  );
}

export default async function AdminDashboard({ searchParams }: { searchParams: Promise<{ p?: string }> }) {
  await requireAdmin();
  const { p = "7" } = await searchParams;
  const key = PERIODS.some((x) => x.key === p) ? p : "7";
  const { from, to } = periodRange(key);
  const [summary, runs, ig, campaigns, ga4, bio] = await Promise.all([
    buildSummary(from, to, { compare: !isCumulative(key) }),
    latestRuns(),
    latestInstagram(),
    campaignSummary(from, to),
    ga4Traffic(from, to),
    bioSummary(from, to),
  ]);
  const ga4On = ga4.status === "connected";
  const cur = summary.current;
  const notes = notesFor(cur, ["shop", "instagram", "tiktok", "pinterest"]);
  const head = (k: string) => summary.headlines.find((h) => h.key === k);
  // A source that is simply not connected yet (TikTok) is shown in the table but is not a fault.
  const notConnected = (r: { ok: boolean; detail: string | null }) => !r.ok && /not connected yet/i.test(r.detail ?? "");
  const failing = runs.filter((r) => !r.ok && !notConnected(r) && !r.source.endsWith("_test"));
  const connectedCount = runs.filter((r) => !notConnected(r)).length;
  const lastRun = runs.length ? new Date(Math.max(...runs.map((r) => new Date(r.ran_at).getTime()))) : null;
  const lastRunText = lastRun ? lastRun.toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" }) : "never";
  const tiktok = head("tt_followers");
  const tiktokViews = head("tt_views");
  const tiles = KEY_TILES.map(head).filter((h): h is Headline => Boolean(h));
  const hasTikTok = tiktok && tiktok.value !== null;
  const igRows = ig
    ? ([
        ["Followers", "followers", true],
        ["Views", "views", false],
        ["Profile visits", "profile_views", false],
      ] as const).filter(([, m]) => ig.values[m] !== undefined)
    : [];

  return (
    <div className="adm-wrap">
      <header className="adm-top">
        <div>
          <div className="adm-brand">
            Mezcal<span>ó</span>mano <span>dashboard</span>
          </div>
          <div className="adm-sub">
            {longDay(from)} to {longDay(to)} (London time). Counting started 28 Oct 2026. Figures update every night.
          </div>
        </div>
        <div className="adm-top-right">
          <details className={`adm-health${failing.length ? " adm-health-bad" : ""}`}>
            <summary>
              <span className="adm-dot" aria-hidden="true" />
              {failing.length
                ? `${failing.length} source${failing.length === 1 ? "" : "s"} need attention`
                : `All ${connectedCount} sources OK, last run ${lastRunText}`}
            </summary>
            <div className="adm-health-body">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Source</th>
                    <th>Last run</th>
                    <th>Result</th>
                  </tr>
                </thead>
                <tbody>
                  {runs.map((r) => (
                    <tr key={r.source}>
                      <td>{SOURCE_NAMES[r.source] ?? r.source}</td>
                      <td>
                        {new Date(r.ran_at).toLocaleString("en-GB", { timeZone: "Europe/London", dateStyle: "medium", timeStyle: "short" })}
                        <div className="adm-sub">for {longDay(r.day)}</div>
                      </td>
                      <td className={r.ok ? "adm-ok" : notConnected(r) ? "adm-sub" : "adm-err"}>{r.ok ? "OK" : notConnected(r) ? "Not connected yet" : r.detail}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {notes.length > 0 && (
                <ul className="adm-sub" style={{ marginTop: 10 }}>
                  {notes.map((n) => (
                    <li key={n}>{n}</li>
                  ))}
                </ul>
              )}
            </div>
          </details>
          <PeriodSwitch base="/admin" active={key} />
          {key !== "week" && <div className="adm-sub">Includes today so far</div>}
        </div>
      </header>

      <nav className="adm-sections" aria-label="Sections">
        <a href="#campaigns">Campaign links</a>
        <a href="#bio">Link in bio</a>
        <a href="#sales">Sales</a>
        <a href="#traffic">Traffic</a>
        <a href="#audience">Audience</a>
        <a href="#engagement">Engagement</a>
      </nav>

      <section className="adm-grid" aria-label="Key numbers">
        {tiles.map((h) => (
          <Tile key={h.key} h={h} />
        ))}
        {hasTikTok && tiktok && <Tile h={tiktok} />}
        {hasTikTok && tiktokViews && tiktokViews.value !== null && <Tile h={tiktokViews} />}
      </section>

      <CampaignLinks data={campaigns} />

      <BioLinks data={bio} />

      <section className="adm-section" id="sales">
        <h2>Sales</h2>
        <div className="adm-cols">
          <div>
            <h3 className="adm-h3">Shop funnel</h3>
            <Funnel steps={summary.funnel} />
          </div>
          <div>
            <h3 className="adm-h3">Orders per day</h3>
            <LineChart label="Orders per day" series={[{ name: "Orders", color: "#dfb725", points: cur.series("shop", "orders") }]} />
          </div>
        </div>
      </section>

      <section className="adm-section" id="traffic">
        <h2>Traffic</h2>
        <LineChart
          label="Daily visits to mezcalomano.com and shop sessions"
          series={[
            { name: "mezcalomano.com visits", color: "#dfb725", points: cur.series(SITE, "visits") },
            { name: "Shop sessions (Shopify)", color: "#b86744", points: cur.series("shop", "sessions") },
            ...(ga4On ? [{ name: "mezcalomano.com sessions (GA4, full history)", color: "#8a9a5b", points: ga4.daily }] : []),
          ]}
        />
        {ga4On ? (
          <div className="adm-cols" style={{ marginTop: 16 }}>
            <div>
              <h2>How visitors found us (GA4)</h2>
              {ga4.channels.length === 0 ? (
                <p className="adm-empty">Nothing yet for this period.</p>
              ) : (
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Channel</th>
                      <th className="num">Sessions</th>
                      <th className="num">Share</th>
                      <th className="num">Engaged</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ga4.channels.map((c) => (
                      <tr key={c.name}>
                        <td className="name">{c.name}</td>
                        <td className="num">{fmtNumber(c.sessions)}</td>
                        <td className="num">{ga4.totalSessions ? `${Math.round((c.sessions / ga4.totalSessions) * 100)}%` : ""}</td>
                        <td className="num">{`${Math.round(c.engagedRate * 100)}%`}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
            <div>
              <h2>Time on page (GA4)</h2>
              {ga4.pages.length === 0 ? (
                <p className="adm-empty">Nothing yet for this period.</p>
              ) : (
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Page</th>
                      <th className="num">Views</th>
                      <th className="num">Avg time</th>
                    </tr>
                  </thead>
                  <tbody>
                    {ga4.pages.map((r) => (
                      <tr key={r.path}>
                        <td className="name">{r.path}</td>
                        <td className="num">{fmtNumber(r.views)}</td>
                        <td className="num">{fmtDuration(r.avgSeconds)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>
          </div>
        ) : (
          <p className="adm-note" style={{ marginTop: 16 }}>
            {ga4.status === "not connected" ? "GA4 is not connected, so channels and time on page are hidden." : `GA4 could not be read (${ga4.status}).`}{" "}
            <a href="/api/ga4/connect">Connect GA4 as hola@</a>.
          </p>
        )}
        <p className="adm-sub" style={{ marginTop: 8 }}>
          Engaged = stayed 10 s or more, saw 2+ pages, or clicked something (GA4&apos;s rule). Avg time = engagement time per
          visitor. GA4 counts by Los Angeles days and leaves out visitors who block it, so it reads a little lower than Vercel.
        </p>
        <div className="adm-cols" style={{ marginTop: 16 }}>
          <TopTable title="Top pages, mezcalomano.com" rows={cur.top(SITE, "page_views_by_path")} unit="Views" />
          <TopTable title="Where site visitors came from" rows={cur.top(SITE, "visits_by_referrer")} unit="Visits" />
          <TopTable title="Where shop sessions came from" rows={cur.top("shop", "sessions_by_referrer")} unit="Sessions" />
        </div>
      </section>

      <section className="adm-section" id="audience">
        <h2>Audience</h2>
        <h3 className="adm-h3">Instagram, latest figures</h3>
        {ig ? (
          <>
            <div className="adm-mini-grid">
              {igRows.map(([label, m, level]) => {
                const diff = level && ig.prev[m] !== undefined ? ig.values[m] - ig.prev[m] : null;
                return (
                  <div className="adm-mini" key={m}>
                    <div className="adm-tile-label">{label}</div>
                    <div className="adm-mini-value">{fmtNumber(ig.values[m])}</div>
                    <div className={`adm-tile-change ${diff && diff > 0 ? "adm-up" : diff && diff < 0 ? "adm-down" : ""}`}>
                      {diff === null ? "\u00a0" : diff === 0 ? "no change" : `${diff > 0 ? "+" : ""}${fmtNumber(diff)}`}
                    </div>
                  </div>
                );
              })}
            </div>
            <a className="adm-link-more" href="/admin/social">
              All Instagram figures, charts and posts on Social Media
            </a>
          </>
        ) : (
          <p className="adm-empty">No Instagram figures yet.</p>
        )}
        <div className="adm-cols" style={{ marginTop: 18 }}>
          <TopTable title="New email subscribers by source" rows={cur.top("email", "new_subscribers_by_source")} unit="People" />
        </div>
      </section>

      <section className="adm-section" id="engagement">
        <h2>Engagement</h2>
        <div className="adm-mini-grid" style={{ marginBottom: 16 }}>
          {(["producer_clicks", "new_subscribers", "contact"] as const).map((k) => {
            const h = head(k);
            return h ? (
              <div className="adm-mini" key={k}>
                <div className="adm-tile-label">{h.label}</div>
                <div className="adm-mini-value">{fmtNumber(h.value)}</div>
                <Change h={h} />
              </div>
            ) : null;
          })}
        </div>
        <div className="adm-cols">
          <TopTable title="Producer clicks by species" rows={cur.top("clicks", "producer_clicks_by_species")} unit="Clicks" />
          <TopTable title="Outbound clicks by site" rows={cur.top("clicks", "clicks_by_host")} unit="Clicks" />
        </div>
      </section>

      <details className="adm-section adm-more">
        <summary>More tables: countries, sales by product, shop pages</summary>
        <div className="adm-cols" style={{ marginTop: 12 }}>
          <TopTable title="Visitor countries, site" rows={cur.top(SITE, "visits_by_country")} unit="Visits" />
          <TopTable title="Orders by country" rows={cur.top("shop", "orders_by_country")} unit="Orders" />
          <TopTable title="Sales by product" rows={cur.top("shop", "units_by_sku")} unit="Decks" />
          <TopTable title="Top pages, shop" rows={cur.top("web_shop", "page_views_by_path")} unit="Views" />
        </div>
      </details>

      <AdminActions />
    </div>
  );
}
