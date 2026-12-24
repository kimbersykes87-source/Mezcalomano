import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/auth";
import { loadAiPage, SOURCE_NAMES, type AiPage } from "@/lib/ai-check-admin";
import { change, tally, visibilityIds } from "@/lib/ai-check-outcome";
import LineChart from "../LineChart";
import AnswerGrid from "./AnswerGrid";
import RealResults from "./RealResults";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "AI answers" };

const COLORS: Record<string, string> = { openai: "#b86744", anthropic: "#f3f1ea", gemini: "#dfb725", google: "#8fbf7a" };
const RUN_URL = "https://github.com/kimbersykes87-source/Mezcalomano/actions/workflows/ai-answer-check.yml";
const dayLabel = (d: string) =>
  new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", year: "numeric" }).format(new Date(`${d}T12:00:00Z`));

export default async function Page({ searchParams }: { searchParams: Promise<{ run?: string }> }) {
  await requireAdmin("/ai-answers");
  const sp = await searchParams;
  let data: AiPage | null = null;
  let error: string | null = null;
  try {
    data = await loadAiPage(sp.run);
  } catch (err) {
    error = String((err as Error)?.message ?? err).slice(0, 300);
  }
  const cur = data?.current ?? null;
  const prev = data?.previous ?? null;
  // The trend compares like with like: only questions asked in every run shown.
  const trendIds = cur ? visibilityIds(cur).filter((id) => data!.history.every((h) => h.questions.some((q) => q.id === id))) : [];

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">AI answers</h1>
          <p className="adm-sub">
            Do ChatGPT, Claude, Gemini and Google&apos;s AI Overview name or link Mezcalómano when people ask what our deck and site
            answer? Each question is asked once on the first Monday of the month, and twice more only if the result changed.
          </p>
        </div>
        {data && data.runs.length > 1 && (
          <nav className="adm-periods" aria-label="Runs">
            {data.runs.slice(0, 6).map((d) => (
              <Link key={d} href={`/admin/ai-answers?run=${d}`} aria-current={d === cur?.date ? "page" : undefined}>
                {dayLabel(d)}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {error && (
        <div className="adm-fail">
          <strong>The AI answer check could not load.</strong> {error}
        </div>
      )}
      <Suspense fallback={<p className="adm-empty">Loading visits, orders and Google&apos;s AI figures…</p>}>
        <RealResults />
      </Suspense>

      {!error && !cur && <p className="adm-empty">No AI answer check has finished yet.</p>}

      {cur && (
        <>
          {cur.failures.length ? (
            <div className="adm-fail" style={{ marginBottom: 16 }}>
              <strong>Some answers are missing from this run.</strong>
              <ul style={{ margin: "6px 0 0", paddingLeft: 18 }}>
                {cur.failures.map((f) => (
                  <li key={f}>{f.replace(/^(\w+):/, (_m, s: string) => `${SOURCE_NAMES[s] ?? s}:`)}</li>
                ))}
              </ul>
              <a href={RUN_URL}>Open the GitHub runs</a>
            </div>
          ) : (
            <p className="adm-note">
              All four services answered: {cur.sources.reduce((n, s) => n + s.answers, 0)} answers saved, run of {dayLabel(cur.date)}
              {cur.dry ? " (mock answers)" : ""}. <a href={RUN_URL}>GitHub runs</a>
            </p>
          )}

          <section className="adm-grid" aria-label="By service" style={{ gridTemplateColumns: "repeat(auto-fill, minmax(240px, 1fr))" }}>
            {cur.sources.map((s) => {
              const t = tally(cur, s.source);
              const moved = prev ? change(cur, prev, s.source) : null;
              return (
                <div key={s.source} className="adm-tile" style={{ borderTopColor: COLORS[s.source] }}>
                  <div className="adm-tile-label">
                    <strong style={{ color: "var(--adm-text)" }}>{SOURCE_NAMES[s.source] ?? s.source}</strong> · {s.models.join(", ") || "no answers"}
                  </div>
                  <div style={{ display: "flex", gap: 20 }}>
                    <div>
                      <div className="adm-tile-value">
                        {t.named}/{t.asked}
                      </div>
                      <div className="adm-tile-change">named us</div>
                    </div>
                    <div>
                      <div className="adm-tile-value">
                        {t.linked}/{t.asked}
                      </div>
                      <div className="adm-tile-change">linked us</div>
                    </div>
                    {t.searched !== null && (
                      <div>
                        <div className="adm-tile-value">
                          {t.searched}/{t.asked}
                        </div>
                        <div className="adm-tile-change">searched the web</div>
                      </div>
                    )}
                  </div>
                  <div className="adm-tile-change">
                    {s.errors ? <span className="adm-down">{s.errors} failed calls. </span> : null}
                    {!moved ? "No earlier answers to compare" : moved.diff === 0 ? `No change on the ${moved.shared} questions also asked last run` : (
                      <span className={moved.diff > 0 ? "adm-up" : "adm-down"}>
                        {moved.diff > 0 ? "+" : ""}
                        {moved.diff} on the {moved.shared} questions also asked last run
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </section>

          <AnswerGrid summary={cur} names={SOURCE_NAMES} />

          <div className="adm-cols">
            <section className="adm-section">
              <h2>Share of questions where we are named, by run</h2>
              {data!.history.length < 2 ? (
                <p className="adm-empty">The trend starts with the next monthly run.</p>
              ) : (
                <LineChart
                  label="Percent of questions where Mezcalómano is named, per run and service"
                  series={cur.sources.map((s) => ({
                    name: SOURCE_NAMES[s.source] ?? s.source,
                    color: COLORS[s.source] ?? "#84866d",
                    points: data!.history.map((h) => {
                      const x = tally(h, s.source, trendIds);
                      return { day: h.date, value: x.asked ? Math.round((x.named / x.asked) * 100) : null };
                    }),
                  }))}
                />
              )}
            </section>
            <section className="adm-section">
              <h2>Others the AIs named</h2>
              {cur.competitors.length ? (
                <table className="adm-table">
                  <tbody>
                    {cur.competitors.map((c) => (
                      <tr key={c.name}>
                        <td className="name">{c.name}</td>
                        <td className="num">{c.count}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="adm-empty">None named.</p>
              )}
              <p className="adm-sub" style={{ marginTop: 8 }}>Answers naming each, across all four services.</p>
            </section>
          </div>
        </>
      )}
    </div>
  );
}
