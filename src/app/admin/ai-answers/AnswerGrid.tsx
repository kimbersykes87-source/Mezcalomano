"use client";

import { useState } from "react";
import type { Summary } from "@/lib/ai-check-admin";
import { outcome, type Outcome } from "@/lib/ai-check-outcome";

const SOURCES = ["openai", "anthropic", "gemini", "google"];

const OUTCOMES: Record<Outcome, { label: string; style: React.CSSProperties; dashed?: boolean }> = {
  named: { label: "Named us", style: { background: "var(--adm-yellow)", color: "#1f211e" } },
  linked: { label: "Linked only", style: { background: "rgba(223,183,37,0.35)" } },
  passed: { label: "Not us", style: {} },
  unknown: { label: "Not named", style: {} },
  memory: { label: "Memory", style: { color: "var(--adm-muted)" }, dashed: true },
  "no-overview": { label: "No overview", style: { color: "var(--adm-muted)" }, dashed: true },
  none: { label: "n/a", style: { color: "var(--adm-muted)" } },
};

/** Question by service grid. Clicking a cell shows what that service actually said, with our name highlighted. */
export default function AnswerGrid({ summary, names }: { summary: Summary; names: Record<string, string> }) {
  const sources = SOURCES.filter((s) => summary.sources.some((x) => x.source === s));
  const firstHit = summary.cells.find((c) => c.mentioned > 0);
  const [sel, setSel] = useState<{ qid: string; source: string } | null>(firstHit ? { qid: firstHit.qid, source: firstHit.source } : null);
  const [i, setI] = useState(0);
  const answers = sel ? summary.answers.filter((a) => a.qid === sel.qid && a.source === sel.source) : [];
  const a = answers[Math.min(i, answers.length - 1)];
  const q = sel ? summary.questions.find((x) => x.id === sel.qid) : null;
  const flagged = summary.answers.filter((x) => x.wrong.length);

  const highlight = (t: string) =>
    t.split(/(mezcal[oó]mano(?:\.com)?|discovery deck)/i).map((part, k) =>
      k % 2 ? (
        <mark key={k} style={{ background: "var(--adm-yellow)", color: "#1f211e", padding: "0 2px" }}>
          {part}
        </mark>
      ) : (
        part
      ),
    );

  return (
    <div className="adm-cols" style={{ gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", alignItems: "start", marginBottom: 16 }}>
      <section className="adm-section" style={{ gridColumn: "span 1", margin: 0 }}>
        <h2>By question</h2>
        <p className="adm-sub" style={{ margin: "-6px 0 10px" }}>Not us: it looked and chose others. Memory: it did not search the web. Pick a cell to read the answer.</p>
        <div style={{ overflowX: "auto" }}>
          <table className="adm-table">
            <thead>
              <tr>
                <th scope="col">Question</th>
                {sources.map((s) => (
                  <th key={s} scope="col" style={{ textAlign: "center" }}>
                    {names[s] === "Google AI Overview" ? "Google" : names[s]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {summary.questions.map((qq) => (
                <tr key={qq.id}>
                  <th scope="row" style={{ fontWeight: 400, color: "var(--adm-text)" }}>
                    <span style={{ color: "var(--adm-muted)", marginRight: 6 }}>{qq.id}</span>
                    {qq.text}
                    {qq.accuracy && <span style={{ color: "var(--adm-muted)" }}> (facts check, not in the totals)</span>}
                  </th>
                  {sources.map((s) => {
                    const c = summary.cells.find((x) => x.qid === qq.id && x.source === s);
                    const o = OUTCOMES[outcome(c)];
                    const on = sel?.qid === qq.id && sel?.source === s;
                    return (
                      <td key={s} style={{ textAlign: "center", padding: 3 }}>
                        <button
                          type="button"
                          onClick={() => {
                            setSel({ qid: qq.id, source: s });
                            setI(0);
                          }}
                          aria-pressed={on}
                          aria-label={`${names[s]} on ${qq.id}: ${o.label}`}
                          style={{
                            minWidth: 56,
                            minHeight: 36,
                            padding: "0 6px",
                            border: on ? "2px solid var(--adm-text)" : `1px ${o.dashed ? "dashed" : "solid"} var(--adm-line)`,
                            background: "transparent",
                            color: "var(--adm-text)",
                            fontFamily: "inherit",
                            fontStretch: "inherit",
                            fontWeight: 600,
                            fontVariantNumeric: "tabular-nums",
                            cursor: "pointer",
                            ...o.style,
                          }}
                        >
                          {o.label}
                          {c && c.answers > 1 ? ` ${c.mentioned}/${c.answers}` : ""}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div style={{ display: "grid", gap: 16 }}>
        <section className="adm-section" style={{ margin: 0 }} aria-live="polite">
          {!sel || !q ? (
            <p className="adm-empty">Pick a cell to read the answers.</p>
          ) : !a ? (
            <>
              <h2>
                {names[sel.source]} on {q.id}
              </h2>
              <p className="adm-empty">No saved answers (the calls failed).</p>
            </>
          ) : (
            <>
              <h2>
                {names[sel.source]} on {q.id}, answer {Math.min(i, answers.length - 1) + 1} of {answers.length}
              </h2>
              <p className="adm-sub" style={{ margin: "-6px 0 8px" }}>{q.text}</p>
              <blockquote style={{ margin: 0, background: "var(--adm-bg)", padding: 12, fontSize: 14, whiteSpace: "pre-wrap" }}>
                {highlight(a.excerpt)}
              </blockquote>
              <p className="adm-sub" style={{ margin: "8px 0" }}>
                {a.mentioned ? "Names us" : "Does not name us"}
                {a.searched === false ? " · answered from memory, no web search" : ""}
                {a.ourLinks.length ? ` · links ${a.ourLinks.map((u) => u.replace(/^https?:\/\//, "")).join(", ")}` : ""}
                {a.competitors.length ? ` · also names ${a.competitors.join(", ")}` : ""}
              </p>
              {q.accuracy && summary.facts && (
                <p className="adm-sub" style={{ margin: "0 0 8px" }}>
                  Facts it gave: {summary.facts.filter((f) => a.factsHit.includes(f.id)).map((f) => f.label).join(", ") || "none"}. Not mentioned:{" "}
                  {summary.facts.filter((f) => !a.factsHit.includes(f.id)).map((f) => f.label).join(", ") || "none"}.
                </p>
              )}
              {answers.length > 1 && (
                <div style={{ display: "flex", gap: 8 }}>
                  <button type="button" className="adm-btn" style={{ minHeight: 44 }} onClick={() => setI((n) => (n + answers.length - 1) % answers.length)}>
                    Previous answer
                  </button>
                  <button type="button" className="adm-btn adm-btn-primary" style={{ minHeight: 44 }} onClick={() => setI((n) => (n + 1) % answers.length)}>
                    Next answer
                  </button>
                </div>
              )}
            </>
          )}
        </section>

        <section className="adm-section" style={{ margin: 0 }}>
          <h2>For Siona: facts to check</h2>
          {flagged.length ? (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 14 }}>
              {flagged.map((f) => (
                <li key={`${f.source}-${f.qid}-${f.run}`}>
                  <button
                    type="button"
                    onClick={() => {
                      setSel({ qid: f.qid, source: f.source });
                      setI(summary.answers.filter((x) => x.qid === f.qid && x.source === f.source).indexOf(f));
                    }}
                    style={{ background: "none", border: 0, padding: "4px 0", color: "var(--adm-yellow)", font: "inherit", cursor: "pointer", textAlign: "left" }}
                  >
                    {names[f.source]} {f.qid} answer {f.run}: {f.wrong.join(", ").replace(/_/g, " ")}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="adm-empty">No answer about us has a wrong price, weight or partner this run.</p>
          )}
        </section>
      </div>
    </div>
  );
}
