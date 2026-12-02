import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { diagnoseCloudflare } from "@/lib/metrics/cloudflare-diagnose";
import { serviceClient } from "@/lib/metrics/store";
import { isIsoDay, londonDayRange, londonYesterday } from "@/lib/metrics/time";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Diagnostics" };

type Stored = { metric: string; dimension: string | null; value: number };

async function stored(day: string, source: string): Promise<{ rows: Stored[]; error?: string }> {
  try {
    const { data, error } = await serviceClient()
      .from("metrics_daily")
      .select("metric, dimension, value")
      .eq("day", day)
      .eq("source", source)
      .in("metric", ["visits", "page_views", "visits_by_path", "visits_breakdown_gap"]);
    if (error) return { rows: [], error: error.message };
    return { rows: (data ?? []) as Stored[] };
  } catch (e) {
    return { rows: [], error: e instanceof Error ? e.message : String(e) };
  }
}

export default async function Page({ searchParams }: { searchParams: Promise<{ day?: string; site?: string }> }) {
  await requireAdmin("/diagnostics");
  const sp = await searchParams;
  const day = isIsoDay(sp.day) ? sp.day : londonYesterday();
  const site = sp.site === "shop" ? "shop" : "main";
  const { start, end } = londonDayRange(day);
  const [diag, db] = await Promise.all([diagnoseCloudflare(site, start, end), stored(day, site === "main" ? "web_main" : "web_shop")]);

  const num = (m: string) => db.rows.find((r) => r.metric === m && !r.dimension)?.value;
  const byPath = db.rows.filter((r) => r.metric === "visits_by_path").reduce((a, r) => a + r.value, 0);

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Diagnostics / Cloudflare</h1>
          <p className="adm-sub">
            Asks Cloudflare the same question several ways for one day, to explain why a headline can disagree with its breakdown. Read only.
            Choose a day with <code>?day=2026-11-30</code> and the shop with <code>&amp;site=shop</code>.
          </p>
        </div>
      </div>

      <section className="adm-section">
        <h2>
          {site === "main" ? "mezcalomano.com" : "shop.mezcalomano.com"} on {day}
        </h2>
        {!diag.tokenSet ? (
          <div className="adm-fail">{diag.verdict[0]}</div>
        ) : (
          <>
            <ul>
              {diag.verdict.map((v) => (
                <li key={v}>{v}</li>
              ))}
            </ul>
            <table className="adm-table">
              <thead>
                <tr>
                  <th>Question asked of Cloudflare</th>
                  <th>Visits</th>
                  <th>Page views</th>
                  <th>Detail</th>
                  <th>Time</th>
                </tr>
              </thead>
              <tbody>
                {diag.probes.map((p) => (
                  <tr key={p.id}>
                    <td>{p.label}</td>
                    <td>{p.visits ?? "failed"}</td>
                    <td>{p.views ?? ""}</td>
                    <td className="adm-sub">{p.detail}</td>
                    <td className="adm-sub">{p.ms} ms</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </>
        )}
      </section>

      <section className="adm-section">
        <h2>What the dashboard stored for this day</h2>
        {db.error ? (
          <div className="adm-fail">Could not read stored figures: {db.error}</div>
        ) : db.rows.length === 0 ? (
          <p className="adm-empty">Nothing stored for this day and site.</p>
        ) : (
          <ul>
            <li>Headline visits: {num("visits") ?? "none"}</li>
            <li>Page views: {num("page_views") ?? "none"}</li>
            <li>Visits added up from the by-path rows: {byPath}</li>
            <li>Breakdown gap flag: {num("visits_breakdown_gap") ?? "not raised"}</li>
          </ul>
        )}
      </section>
    </div>
  );
}
