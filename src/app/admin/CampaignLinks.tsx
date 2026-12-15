import { fmtNumber } from "@/lib/admin/summary";
import type { CampaignSummary } from "@/lib/admin/campaigns";

/**
 * "Campaign links" card at the top of the dashboard: every tracked link we
 * place ourselves, in one place. UTM campaigns (Christmas letter and any later
 * link with utm_campaign) first, then the /go/ social links from the email
 * signatures. Data: src/lib/admin/campaigns.ts.
 */

const shortDate = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });

const pct = (part: number, whole: number) => (whole ? ` (${Math.round((part / whole) * 100)}%)` : "");

export default function CampaignLinks({ data }: { data: CampaignSummary }) {
  const { campaigns, social, error, ga4 } = data;
  const ga4On = ga4 === "connected";
  return (
    <section className="adm-section" id="campaigns">
      <h2>Campaign links</h2>
      {error && <p className="adm-note">{error}</p>}
      {ga4 === "not connected" ? (
        <p className="adm-note">
          GA4 is not connected yet, so only the site&apos;s own counts show. <a href="/api/ga4/connect">Connect GA4 as hola@</a>.
        </p>
      ) : !ga4On ? (
        <p className="adm-note">
          GA4 could not be read ({ga4}). <a href="/api/ga4/connect">Reconnect GA4 as hola@</a>.
        </p>
      ) : null}

      <h3 className="adm-h3">Visits from campaign links (utm_campaign)</h3>
      {campaigns.length === 0 ? (
        <p className="adm-empty">No visits from campaign links yet.</p>
      ) : (
        <table className="adm-table">
          <thead>
            <tr>
              <th>Campaign</th>
              <th>Source / medium</th>
              <th className="num">Visits</th>
              <th className="num">Went to shop</th>
              <th className="num">Visits since launch</th>
              <th className="num">Went to shop since launch</th>
              {ga4On && <th className="num">GA4 sessions</th>}
              {ga4On && <th className="num">GA4 since launch</th>}
              <th>First visit</th>
              <th>Last visit</th>
            </tr>
          </thead>
          <tbody>
            {campaigns.map((c) => (
              <tr key={c.campaign}>
                <td className="name">{c.name}</td>
                <td className="name">{c.via}</td>
                <td className="num">{fmtNumber(c.visits)}</td>
                <td className="num">
                  {fmtNumber(c.shopVisits)}
                  <span className="adm-sub">{pct(c.shopVisits, c.visits)}</span>
                </td>
                <td className="num">{fmtNumber(c.totalVisits)}</td>
                <td className="num">
                  {fmtNumber(c.totalShopVisits)}
                  <span className="adm-sub">{pct(c.totalShopVisits, c.totalVisits)}</span>
                </td>
                {ga4On && <td className="num">{fmtNumber(c.ga4Sessions)}</td>}
                {ga4On && <td className="num">{fmtNumber(c.ga4TotalSessions)}</td>}
                <td>{shortDate(c.firstAt)}</td>
                <td>{shortDate(c.lastAt)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {campaigns.some((c) => c.topClicks.length > 0) && (
        <div className="adm-cols" style={{ marginTop: 16 }}>
          {campaigns
            .filter((c) => c.topClicks.length > 0)
            .map((c) => (
              <div key={c.campaign}>
                <h3 className="adm-h3">{c.name}: where visitors clicked next</h3>
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Link</th>
                      <th className="num">Clicks</th>
                    </tr>
                  </thead>
                  <tbody>
                    {c.topClicks.map((r) => (
                      <tr key={r.name}>
                        <td className="name">{r.name}</td>
                        <td className="num">{fmtNumber(r.value)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
        </div>
      )}

      <h3 className="adm-h3" style={{ marginTop: 18 }}>
        Tracked social links (mezcalomano.com/go/)
      </h3>
      <table className="adm-table">
        <thead>
          <tr>
            <th>Placed in</th>
            <th className="num">Instagram</th>
            <th className="num">TikTok</th>
            <th className="num">Pinterest</th>
            <th className="num">All time</th>
          </tr>
        </thead>
        <tbody>
          {social.map((s) => (
            <tr key={s.source}>
              <td className="name">{s.name}</td>
              <td className="num">{fmtNumber(s.period.ig)}</td>
              <td className="num">{fmtNumber(s.period.tt)}</td>
              <td className="num">{fmtNumber(s.period.pin)}</td>
              <td className="num">{fmtNumber(s.total.ig + s.total.tt + s.total.pin)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="adm-sub" style={{ marginTop: 10 }}>
        Visits and clicks in the selected period unless marked since launch or all time. Visits are counted by the site itself
        from the moment it went live (15 Dec); GA4 sessions come from Google Analytics, lag a few hours and use Los Angeles days. Own browsers set with ?ignore=1 and bots are left out.
      </p>
    </section>
  );
}
