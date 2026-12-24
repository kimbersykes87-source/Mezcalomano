import { Suspense } from "react";
import type { Metadata } from "next";
import Link from "next/link";
import { requireAdmin } from "@/lib/admin/auth";
import { loadAiPage, share, SOURCE_NAMES, type AiPage } from "@/lib/ai-check-admin";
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

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">AI answers</h1>
          <p className="adm-sub">
            Do ChatGPT, Claude, Gemini and Google&apos;s AI Overview name or link Mezcalómano for our 10 target questions? Asked on
            the first Monday of each month: once each, three times on the deck and directory questions (Q1 to Q3).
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
              const p = prev?.sources.find((x) => x.source === s.source);
              const now = share(s.mentioned, s.answers);
              const before = p ? share(p.mentioned, p.answers) : null;
              const diff = before === null ? null : Math.round((now - before) * 100);
              return (
                <div key={s.source} className="adm-tile" style={{ borderTopColor: COLORS[s.source] }}>
                  <div className="adm-tile-label">
                    <strong style={{ color: "var(--adm-text)" }}>{SOURCE_NAMES[s.source] ?? s.source}</strong> · {s.models.join(", ") || "no answers"}
                  </div>
                  <div style={{ display: "flex", gap: 20 }}>
                    <div>
                      <div className="adm-tile-value">
                        {s.mentioned}/{s.answers}
                      </div>
                      <div className="adm-tile-change">mentioned us</div>
                    </div>
                    <div>
                      <div className="adm-tile-value">
                        {s.linked}/{s.answers}
                      </div>
                      <div className="adm-tile-change">linked our site</div>
                    </div>
                  </div>
                  <div className="adm-tile-change">
                    {s.errors ? <span className="adm-down">{s.errors} failed calls. </span> : null}
                    {diff === null ? "First run, no change yet" : diff === 0 ? "Same share as last run" : (
                      <span className={diff > 0 ? "adm-up" : "adm-down"}>
                        {diff > 0 ? "+" : ""}
                        {diff} points on last run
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
              <h2>Share of answers that mention us, by run</h2>
              {data!.history.length < 2 ? (
                <p className="adm-empty">The trend starts with the next monthly run.</p>
              ) : (
                <LineChart
                  label="Percent of answers that mention Mezcalómano, per run and service"
                  series={cur.sources.map((s) => ({
                    name: SOURCE_NAMES[s.source] ?? s.source,
                    color: COLORS[s.source] ?? "#84866d",
                    points: data!.history.map((h) => {
                      const x = h.sources.find((y) => y.source === s.source);
                      return { day: h.date, value: x && x.answers ? Math.round(share(x.mentioned, x.answers) * 100) : null };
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
