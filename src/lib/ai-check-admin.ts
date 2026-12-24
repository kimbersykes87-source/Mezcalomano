/**
 * AI answers page (admin.mezcalomano.com/ai-answers).
 * Reads the monthly AI answer check from the bot-reports branch: ai-check/index.json (list of runs)
 * and ai-check/<date>/summary.json (written by scripts/ai-check/run.mjs). Public repo, no token.
 */
import { OWNER, REPO } from "@/lib/directory-admin";

export const SOURCE_NAMES: Record<string, string> = {
  openai: "ChatGPT",
  anthropic: "Claude",
  gemini: "Gemini",
  google: "Google AI Overview",
};

/** searched is missing or null for runs before 2026-12-24, which did not record it. */
export type Cell = { qid: string; source: string; answers: number; mentioned: number; linked: number; searched?: number | null; empty?: number };

export type Summary = {
  date: string;
  dry: boolean;
  questions: { id: string; group: string; text: string; accuracy?: boolean }[];
  sources: {
    source: string;
    models: string[];
    answers: number;
    errors: number;
    mentioned: number;
    linked: number;
    status: { planned: number; done: number; stoppedEarly: boolean; started: string; finished: string } | null;
  }[];
  cells: Cell[];
  facts?: { id: string; label: string }[];
  answers: {
    source: string;
    qid: string;
    run: number;
    mentioned: boolean;
    linked: boolean;
    searched?: boolean | null;
    factsHit: string[];
    wrong: string[];
    competitors: string[];
    ourLinks: string[];
    excerpt: string;
  }[];
  competitors: { name: string; count: number }[];
  failures: string[];
};

async function raw(path: string): Promise<string | null> {
  const url = `https://raw.githubusercontent.com/${OWNER}/${REPO}/bot-reports/${path}`;
  const r = await fetch(url, { cache: "no-store" });
  if (r.status === 404) return null;
  if (!r.ok) throw new Error(`GitHub read ${path}: HTTP ${r.status}`);
  return r.text();
}

export type AiPage = { runs: string[]; current: Summary | null; previous: Summary | null; history: Summary[] };

/** The chosen run (default: newest), the run before it for change arrows, and up to 12 runs for the trend. */
export async function loadAiPage(run?: string): Promise<AiPage> {
  const idx = await raw("ai-check/index.json");
  const runs: string[] = idx ? (JSON.parse(idx).runs ?? []) : [];
  const picked = run && runs.includes(run) ? run : runs[0];
  const want = runs.slice(0, 12);
  if (picked && !want.includes(picked)) want.push(picked);
  const loaded = await Promise.all(
    want.map(async (d) => {
      const t = await raw(`ai-check/${d}/summary.json`);
      return t ? (JSON.parse(t) as Summary) : null;
    }),
  );
  const byDate = new Map(loaded.filter((s): s is Summary => Boolean(s)).map((s) => [s.date, s]));
  const current = picked ? byDate.get(picked) ?? null : null;
  const prevDate = picked ? runs[runs.indexOf(picked) + 1] : undefined;
  const previous = prevDate ? byDate.get(prevDate) ?? null : null;
  const history = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
  return { runs, current, previous, history };
}
