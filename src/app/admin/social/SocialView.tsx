import { fmtNumber, headlineChange, type Headline } from "@/lib/admin/summary";
import type { PostCard } from "@/lib/admin/instagram-manual";
import { longDay } from "@/lib/admin/period";
import LineChart, { type Series } from "../LineChart";
import PeriodSwitch from "../PeriodSwitch";

export type Stat = { key: string; label: string; value: number | null; previous: number | null; kind: "level" | "flow"; help: string };

export type SourceStatus = {
  ok: boolean | null;
  lastRun: string | null;
  figuresDay: string | null;
  tokenDays: number | null;
  detail: string | null;
};

export type SocialData = {
  periodKey: string;
  rangeText: string;
  instagram: SourceStatus;
  audience: Stat[];
  activity: Stat[];
  viewsChart: Series[];
  actionsChart: Series[];
  posts: PostCard[];
  socialVisits: { name: string; value: number }[];
  tiktok: {
    status: SourceStatus;
    connected: boolean;
    /** True once the TikTok API for Business app is the source (reach and watch time). */
    business: boolean;
    stats: Stat[];
    videos: PostCard[];
  };
  pinterest: {
    status: SourceStatus;
    connected: boolean;
    account: Stat[];
    activity: Stat[];
    impressionsChart: Series[];
    clicksChart: Series[];
    pins: PostCard[];
  };
};

type GridLabels = { views: string; likes: string; comments: string; shares: string };
const POST_LABELS: GridLabels = { views: "views", likes: "likes", comments: "comments", shares: "shares" };
const PIN_LABELS: GridLabels = { views: "impressions", likes: "saves", comments: "pin clicks", shares: "outbound clicks" };

function StatTile({ s }: { s: Stat }) {
  const h: Headline = { key: s.key, label: s.label, value: s.value, previous: s.previous, format: "number", kind: s.kind };
  const c = headlineChange(h);
  const cls = c && (c.startsWith("+") || c === "new") ? "adm-up" : c && c.startsWith("-") ? "adm-down" : "";
  return (
    <div className="adm-tile">
      <div className="adm-tile-label">{s.label}</div>
      <div className="adm-tile-value">{fmtNumber(s.value)}</div>
      <div className="adm-tile-change">
        {c ? (
          <>
            <span className={cls}>{c}</span> vs previous
          </>
        ) : (
          <>&nbsp;</>
        )}
      </div>
      <div className="adm-tile-help">{s.help}</div>
    </div>
  );
}

function Status({ d, name, tokenText, warnBelow }: { d: SourceStatus; name: string; tokenText: (days: number) => string; warnBelow: number }) {
  const state = d.ok === null ? "none" : d.ok ? "ok" : "bad";
  const tokenLow = d.tokenDays !== null && d.tokenDays < warnBelow;
  return (
    <div className="adm-status" role="status">
      <div className={`adm-status-item adm-status-${state}`}>
        <span className="adm-dot" aria-hidden="true" />
        <span>
          <strong>{name}</strong>{" "}
          {state === "ok" ? "connected" : state === "bad" ? `needs attention: ${d.detail ?? "last pull failed"}` : "no pull yet"}
        </span>
      </div>
      {d.lastRun && <div className="adm-status-item adm-status-note">Last pull {d.lastRun}</div>}
      {d.tokenDays !== null && (
        <div className={`adm-status-item adm-status-note${tokenLow ? " adm-err" : ""}`}>{tokenText(Math.round(d.tokenDays))}</div>
      )}
    </div>
  );
}

function PostGrid({ posts, openText, empty, labels = POST_LABELS }: { posts: PostCard[]; openText: string; empty: string; labels?: GridLabels }) {
  if (posts.length === 0) return <p className="adm-empty">{empty}</p>;
  const maxViews = Math.max(1, ...posts.map((c) => c.views));
  return (
    <div className="adm-posts">
      {posts.map((c) => {
        const counts = [
          c.likes === null ? null : `${fmtNumber(c.likes)} ${labels.likes}`,
          c.comments === null ? null : `${fmtNumber(c.comments)} ${labels.comments}`,
          c.shares === null ? null : `${fmtNumber(c.shares)} ${labels.shares}`,
        ].filter(Boolean);
        return (
          <a className="adm-post" key={c.shortcode} href={c.url} target="_blank" rel="noopener noreferrer">
            {c.thumb ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={c.thumb} alt={c.alt} loading="lazy" width={480} height={600} />
            ) : (
              <div className="adm-post-blank">{openText}</div>
            )}
            <div className="adm-post-body">
              <div className="adm-post-title">{c.title}</div>
              <div className="adm-post-big">
                {fmtNumber(c.views)} <span>{labels.views}</span>
                {c.change ? <span className={c.change > 0 ? "adm-up" : "adm-down"}> {c.change > 0 ? "+" : ""}{c.change}</span> : null}
              </div>
              <div className="adm-post-bar">
                <div style={{ width: `${Math.max(2, Math.round((c.views / maxViews) * 100))}%` }} />
              </div>
              <div className="adm-post-meta">
                <span>{counts.join(", ")}</span>
              </div>
              {c.extra?.length ? (
                <div className="adm-post-meta">
                  <span>{c.extra.join(", ")}</span>
                </div>
              ) : null}
              {c.postedOn && <div className="adm-post-meta"><span>{longDay(c.postedOn)}</span></div>}
            </div>
          </a>
        );
      })}
    </div>
  );
}

export default function SocialView({ data }: { data: SocialData }) {
  const { posts, tiktok, pinterest } = data;
  return (
    <div className="adm-wrap">
      <header className="adm-top">
        <div>
          <h1 className="adm-live-title">Social Media</h1>
          <div className="adm-sub">{data.rangeText}</div>
        </div>
        <PeriodSwitch base="/admin/social" active={data.periodKey} />
      </header>

      <nav className="adm-sections" aria-label="Sections">
        <a href="#instagram">Instagram</a>
        <a href="#posts">Posts</a>
        <a href="#to-site">To the site</a>
        <a href="#tiktok">TikTok</a>
        {tiktok.connected && <a href="#tiktok-videos">TikTok videos</a>}
        <a href="#pinterest">Pinterest</a>
        {pinterest.connected && <a href="#pinterest-pins">Pins</a>}
      </nav>

      <section className="adm-section" id="instagram">
        <h2>Instagram @mezcalomano</h2>
        <Status d={data.instagram} name="Instagram" tokenText={(n) => `Login renews itself, ${n} days left`} warnBelow={14} />

        <h3 className="adm-h3">Audience</h3>
        <div className="adm-grid">
          {data.audience.map((s) => (
            <StatTile key={s.key} s={s} />
          ))}
        </div>

        <h3 className="adm-h3">Activity in this period</h3>
        <div className="adm-grid">
          {data.activity.map((s) => (
            <StatTile key={s.key} s={s} />
          ))}
        </div>

        <div className="adm-cols">
          <div>
            <h3 className="adm-h3">Views and viewers per day</h3>
            <LineChart label="Instagram views and viewers per day" series={data.viewsChart} />
          </div>
          <div>
            <h3 className="adm-h3">Profile visits and link taps per day</h3>
            <LineChart label="Instagram profile visits and link taps per day" series={data.actionsChart} />
          </div>
        </div>
        {data.instagram.figuresDay && (
          <p className="adm-sub adm-foot">
            Pulled from Instagram every night. Newest figures are for {longDay(data.instagram.figuresDay)}. If a pull ever fails you can{" "}
            <a href="/admin/instagram">enter the week by hand</a>.
          </p>
        )}
      </section>

      <section className="adm-section" id="posts">
        <h2>Posts, most viewed first ({posts.length})</h2>
        <PostGrid posts={posts} openText="Open on Instagram" empty="No posts recorded yet." />
      </section>

      <section className="adm-section" id="to-site">
        <h2>From social to the site</h2>
        <div className="adm-cols">
          <div>
            <h3 className="adm-h3">Website visits that came from social</h3>
            {data.socialVisits.length === 0 ? (
              <p className="adm-empty">No visits from social in this period yet.</p>
            ) : (
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Came from</th>
                    <th className="num">Visits</th>
                  </tr>
                </thead>
                <tbody>
                  {data.socialVisits.map((r) => (
                    <tr key={r.name}>
                      <td className="name">{r.name}</td>
                      <td className="num">{fmtNumber(r.value)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="adm-sub">
            Instagram link taps above count people who tapped the link in the bio. Visits here are the ones that reached mezcalomano.com,
            as seen by the website itself.
          </p>
        </div>
      </section>

      <section className="adm-section" id="tiktok">
        <h2>TikTok @mezcalomano</h2>
        {!tiktok.connected ? (
          <p className="adm-empty">
            Not connected yet. Once the TikTok app is set up, someone logged in to @mezcalomano opens{" "}
            <a href="/api/tiktok/connect">Connect TikTok</a> and taps Authorize. Figures arrive with the next nightly pull.
          </p>
        ) : (
          <>
            <Status
              d={tiktok.status}
              name="TikTok"
              tokenText={(n) => (n < 30 ? `Approval ends in ${n} days: tap Connect TikTok again` : `Approval lasts ${n} more days`)}
              warnBelow={30}
            />
            {tiktok.status.tokenDays !== null && tiktok.status.tokenDays < 30 && (
              <p className="adm-sub">
                TikTok approvals run out. <a href={tiktok.business ? "/api/tiktok/business/connect" : "/api/tiktok/connect"}>Connect TikTok</a>{" "}
                again while logged in to @mezcalomano.
              </p>
            )}
            {!tiktok.business && (
              <p className="adm-sub">
                Using the basic TikTok app. For reach and watch time per video, someone logged in to @mezcalomano opens{" "}
                <a href="/api/tiktok/business/connect">Connect TikTok for Business</a> and taps Authorize.
              </p>
            )}
            <div className="adm-grid">
              {tiktok.stats.map((s) => (
                <StatTile key={s.key} s={s} />
              ))}
            </div>
            <h3 className="adm-h3" id="tiktok-videos">
              Videos, most viewed first ({tiktok.videos.length})
            </h3>
            <PostGrid posts={tiktok.videos} openText="Open on TikTok" empty="No videos recorded yet." />
            {tiktok.status.figuresDay && (
              <p className="adm-sub adm-foot">
                Pulled from TikTok every night. Newest figures are for {longDay(tiktok.status.figuresDay)}. The change next to views is since
                the pull before. <a href="/api/admin/tiktok/export">Download all video figures (CSV)</a>.
              </p>
            )}
          </>
        )}
      </section>

      <section className="adm-section" id="pinterest">
        <h2>Pinterest mezcalomano</h2>
        {!pinterest.connected ? (
          <p className="adm-empty">
            Not connected yet. Once the Pinterest app is approved and its keys are in Vercel, someone logged in to the Mezcalómano
            Pinterest business account opens <a href="/api/pinterest/connect">Connect Pinterest</a> and taps Allow. Figures arrive with
            the next nightly pull.
          </p>
        ) : (
          <>
            <Status
              d={pinterest.status}
              name="Pinterest"
              tokenText={(n) => (n < 14 ? `Login ends in ${n} days: tap Connect Pinterest again` : `Login renews itself, ${n} days left`)}
              warnBelow={14}
            />
            {pinterest.status.tokenDays !== null && pinterest.status.tokenDays < 14 && (
              <p className="adm-sub">
                The nightly pull renews the Pinterest login. If it has stopped, <a href="/api/pinterest/connect">Connect Pinterest</a> again
                while logged in to the business account.
              </p>
            )}

            <h3 className="adm-h3">Account</h3>
            <div className="adm-grid">
              {pinterest.account.map((s) => (
                <StatTile key={s.key} s={s} />
              ))}
            </div>

            <h3 className="adm-h3">Activity in this period</h3>
            {pinterest.activity.length === 0 ? (
              <p className="adm-empty">No daily figures for this period yet. Pinterest reports each day a day or two late.</p>
            ) : (
              <div className="adm-grid">
                {pinterest.activity.map((s) => (
                  <StatTile key={s.key} s={s} />
                ))}
              </div>
            )}

            <div className="adm-cols">
              <div>
                <h3 className="adm-h3">Impressions per day</h3>
                <LineChart label="Pinterest impressions per day" series={pinterest.impressionsChart} />
              </div>
              <div>
                <h3 className="adm-h3">Saves and outbound clicks per day</h3>
                <LineChart label="Pinterest saves and outbound clicks per day" series={pinterest.clicksChart} />
              </div>
            </div>

            <h3 className="adm-h3" id="pinterest-pins">
              Pins, most impressions first ({pinterest.pins.length})
            </h3>
            <PostGrid posts={pinterest.pins} openText="Open on Pinterest" empty="No Pins recorded yet." labels={PIN_LABELS} />
            {pinterest.status.figuresDay && (
              <p className="adm-sub adm-foot">
                Pulled from Pinterest every night. Pin figures cover the last 90 days (the most Pinterest keeps), newest pull{" "}
                {longDay(pinterest.status.figuresDay)}. Daily figures are in UTC days and settle a day or two late. The change next to
                impressions is since the pull before.
              </p>
            )}
          </>
        )}
      </section>
    </div>
  );
}
