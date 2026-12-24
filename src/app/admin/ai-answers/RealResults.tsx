import { AI_RESULT_DAYS, aiResults } from "@/lib/admin/ai-results";
import { fmtNumber } from "@/lib/admin/summary";

const BING_URL = "https://www.bing.com/webmasters";
const plain = (url: string) => url.replace(/^https?:\/\//, "").replace(/\/$/, "");

function Tile({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="adm-tile">
      <div className="adm-tile-label">{label}</div>
      <div className="adm-tile-value">{value}</div>
      <div className="adm-tile-change">{note}</div>
    </div>
  );
}

/** Real use, next to what the monthly check says the AIs answer. Loads on its own, so a slow source never holds up the page. */
export default async function RealResults() {
  const r = await aiResults();
  const g = r.google;
  const errors = [r.site.error, r.shop.error, r.orders.error, g.status === "error" ? `Search Console: ${g.message}` : null].filter(Boolean);
  const googleNote = {
    ok: g.status === "ok" ? `AI Overviews and AI Mode, ${fmtNumber(g.clicks)} clicks` : "",
    "not connected": "Needs one Google sign-in",
    "api off": "Search Console API is off in Google Cloud",
    error: "Could not be read",
  }[g.status];

  return (
    <section className="adm-section">
      <h2>What it brings in, last {AI_RESULT_DAYS} days</h2>
      {errors.length > 0 && <p className="adm-note">{errors.join(". ")}.</p>}
      <div className="adm-grid" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(145px, 1fr))" }}>
        <Tile
          label="Site visits from AI assistants"
          value={r.site.data ? fmtNumber(r.site.data.visits) : "no data"}
          note={r.site.data ? `of ${fmtNumber(r.site.data.allVisits)} visits` : "Google Analytics"}
        />
        <Tile label="Shop visits from AI assistants" value={r.shop.data ? fmtNumber(r.shop.data.visits) : "no data"} note="straight to the shop" />
        <Tile
          label="Orders from AI assistants"
          value={r.orders.data ? fmtNumber(r.orders.data.fromAi) : "no data"}
          note={r.orders.data ? `of ${fmtNumber(r.orders.data.paid)} paid orders, ${fmtNumber(r.orders.data.sourceKnown)} with a known source` : "Shopify"}
        />
        <Tile label="Times shown in Google's AI answers" value={g.status === "ok" ? fmtNumber(g.impressions) : "no data"} note={googleNote} />
      </div>
      {g.status === "not connected" && (
        <p className="adm-note">
          <a href="/api/ga4/connect">Connect Search Console</a>: sign in as hola@ and tick the Search Console box.
        </p>
      )}
      <div className="adm-cols" style={{ alignItems: "start" }}>
        {r.site.data && r.site.data.pages.length > 0 && (
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col">Where AI visitors landed</th>
                <th scope="col" className="num">Visits</th>
              </tr>
            </thead>
            <tbody>
              {r.site.data.pages.map((p) => (
                <tr key={`${p.assistant} ${p.path}`}>
                  <td className="name">
                    {p.path} <span style={{ color: "var(--adm-muted)" }}>{p.assistant}</span>
                  </td>
                  <td className="num">{fmtNumber(p.visits)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {g.status === "ok" && g.pages.length > 0 && (
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col">Pages Google&apos;s AI showed</th>
                <th scope="col" className="num">Shown</th>
                <th scope="col" className="num">Clicks</th>
              </tr>
            </thead>
            <tbody>
              {g.pages.map((p) => (
                <tr key={p.url}>
                  <td className="name">{plain(p.url)}</td>
                  <td className="num">{fmtNumber(p.impressions)}</td>
                  <td className="num">{fmtNumber(p.clicks)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      <p className="adm-sub" style={{ marginTop: 10 }}>
        An AI visitor who reads the site first and then buys is not counted as an AI order. Bing has no feed for Copilot, so check it by hand:{" "}
        <a href={BING_URL}>Bing Webmaster Tools</a>, AI Performance.
      </p>
    </section>
  );
}
