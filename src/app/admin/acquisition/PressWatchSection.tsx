import { fmtNumber } from "@/lib/admin/summary";
import { liveCached, section } from "@/lib/sources/cache";
import { livePressWatch, type WatchRow } from "@/lib/sources/press-watch";

const when = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(iso)) : "never";
const dayOnly = (iso: string | null) =>
  iso ? new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short" }).format(new Date(iso)) : "";

const isWeb = (u: string | null): u is string => Boolean(u && /^https?:\/\//i.test(u));
const hostOf = (u: string) => {
  try {
    return new URL(u).host.replace(/^www\./, "");
  } catch {
    return u.slice(0, 40);
  }
};

/** Does the link the outlet uses go through one of our tracked links (mezcalomano.com/r/...)? */
const tracked = (r: WatchRow) => Boolean(r.linkTarget && /mezcalomano\.com\/r\//i.test(r.linkTarget));

function Tile({ label, value }: { label: string; value: string | number }) {
  return (
    <div className="adm-tile">
      <div className="adm-tile-label">{label}</div>
      <div className="adm-tile-value">{typeof value === "number" ? fmtNumber(value) : value}</div>
      <div className="adm-tile-change">&nbsp;</div>
    </div>
  );
}

export default async function PressWatchSection({ fresh }: { fresh: boolean }) {
  const res = (await liveCached("press-watch", fresh, () => section(livePressWatch))).data;

  return (
    <section className="adm-section">
      <h2>Press Link Watch</h2>
      <p className="adm-sub">
        The launch tracker script checks each contact&apos;s page for a link to mezcalomano.com and sends the results here after every run
        (Mondays, with the digest email). A plain link, without our tracked link, still sends visitors, but its clicks are only seen under
        &quot;Sites that sent visitors&quot;.
      </p>
      {!res.ok ? (
        <div className="adm-fail">
          <strong>Link watch results could not load.</strong> {res.error}
        </div>
      ) : !res.data.rows.length ? (
        <p className="adm-empty">No results received yet. They arrive after the next Press Link Watch run.</p>
      ) : (
        <>
          <div className="adm-grid" aria-label="Press Link Watch">
            <Tile label="Contacts watched" value={res.data.rows.length} />
            <Tile label="Linking to us now" value={res.data.linked.length} />
            <Tile label="No link yet" value={res.data.notYet} />
            <Tile label="Check by hand" value={res.data.byHand.length} />
            <Tile label="Last checked" value={when(res.data.lastChecked)} />
          </div>

          {res.data.linked.length > 0 && (
            <table className="adm-table" style={{ marginTop: 14 }}>
              <thead>
                <tr>
                  <th>Outlet</th>
                  <th>Link type</th>
                  <th>Page with the link</th>
                  <th className="num">First seen</th>
                </tr>
              </thead>
              <tbody>
                {res.data.linked.map((r) => (
                  <tr key={r.key}>
                    <td className="name">
                      <strong>{r.outlet || r.name}</strong>
                      {r.name && r.outlet && r.name !== r.outlet ? <div className="adm-sub">{r.name}</div> : null}
                    </td>
                    <td>{tracked(r) ? "Tracked link" : "Plain link (not tracked)"}</td>
                    <td>
                      {isWeb(r.pageWithLink) ? (
                        <a href={r.pageWithLink} target="_blank" rel="noopener noreferrer">
                          {hostOf(r.pageWithLink)}
                        </a>
                      ) : (
                        <span className="adm-sub">not recorded</span>
                      )}
                    </td>
                    <td className="num">{dayOnly(r.firstSeen) || "unknown"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}

          {res.data.byHand.length > 0 && (
            <p className="adm-sub" style={{ marginTop: 10 }}>
              <strong>Check by hand ({res.data.byHand.length}):</strong>{" "}
              {res.data.byHand.map((r) => `${r.outlet || r.name} (${r.result.toLowerCase()})`).join(", ")}. The script could not read these pages
              (no address, or the site refuses automatic checks), so a link there would not show above.
            </p>
          )}
        </>
      )}
    </section>
  );
}
