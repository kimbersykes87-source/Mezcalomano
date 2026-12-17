import { fmtMoney, fmtNumber } from "@/lib/admin/summary";
import type { BioSummary } from "@/lib/admin/bio";

/**
 * "Link in bio" card on the dashboard: mezcalomano.com/bio, the page our
 * Instagram, TikTok and Pinterest profiles link to. Data: src/lib/admin/bio.ts.
 */

const pct = (part: number, whole: number) => (whole ? `${Math.round((part / whole) * 100)}%` : "0%");

export default function BioLinks({ data }: { data: BioSummary }) {
  const { views, taps, viewsWithShopTap, viewsWithNoTap, platforms, orders, ordersError, totalViews, error } = data;
  const max = Math.max(taps.shop, taps.find, taps.directory, viewsWithNoTap, 1);
  const bars: { label: string; value: number; shop?: boolean; dim?: boolean }[] = [
    { label: "Shop", value: taps.shop, shop: true },
    { label: "Find", value: taps.find },
    { label: "Directory", value: taps.directory },
    { label: "Left without tapping", value: viewsWithNoTap, dim: true },
  ];
  return (
    <section className="adm-section" id="bio">
      <h2>Link in bio</h2>
      {error && <p className="adm-note">{error}</p>}
      <div className="adm-grid">
        <div className="adm-tile">
          <div className="adm-tile-label">Visits to /bio</div>
          <div className="adm-tile-value">{fmtNumber(views)}</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Tapped Shop</div>
          <div className="adm-tile-value">{pct(viewsWithShopTap, views)}</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Orders from bio</div>
          <div className="adm-tile-value">{orders ? fmtNumber(orders.count) : "?"}</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Bio net sales</div>
          <div className="adm-tile-value">{orders ? fmtMoney(orders.netSales) : "?"}</div>
        </div>
      </div>
      {ordersError && <p className="adm-note">Shopify orders could not be read: {ordersError}</p>}

      <div className="adm-cols" style={{ marginTop: 16 }}>
        <div>
          <h3 className="adm-h3">Taps per button</h3>
          <table className="adm-table">
            <tbody>
              {bars.map((b) => (
                <tr key={b.label}>
                  <td className="name">{b.label}</td>
                  <td style={{ width: "55%" }}>
                    <div
                      style={{
                        height: 10,
                        borderRadius: 5,
                        width: `${Math.round((b.value / max) * 100)}%`,
                        minWidth: b.value ? 4 : 0,
                        background: b.shop ? "#DFB725" : "#84866D",
                        opacity: b.dim ? 0.45 : 1,
                      }}
                    />
                  </td>
                  <td className="num">{fmtNumber(b.value)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div>
          <h3 className="adm-h3">By platform</h3>
          {platforms.length === 0 ? (
            <p className="adm-empty">No visits in this period yet.</p>
          ) : (
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Platform</th>
                  <th className="num">Visits</th>
                  <th className="num">Shop taps</th>
                </tr>
              </thead>
              <tbody>
                {platforms.map((p) => (
                  <tr key={p.platform}>
                    <td className="name">{p.name}</td>
                    <td className="num">{fmtNumber(p.views)}</td>
                    <td className="num">{fmtNumber(p.shopTaps)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
      <p className="adm-sub" style={{ marginTop: 10 }}>
        Profile links: mezcalomano.com/bio?s=ig (Instagram), ?s=tt (TikTok), ?s=pin (Pinterest). Orders are Shopify orders whose visit
        carried utm_campaign=bio. {fmtNumber(totalViews)} visits since the page went live. Own browsers set with ?ignore=1 and bots are
        left out.
      </p>
    </section>
  );
}
