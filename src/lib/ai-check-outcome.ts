/** Reads one AI answer check run into results. No server code, so the grid (client) and the page share it. */
import type { Cell, Summary } from "@/lib/ai-check-admin";

const majority = (n: number, d: number) => n * 2 > d;

/** What one AI did with one question. Several answers (a re-ask, or older runs) count by majority. */
export type Outcome = "none" | "named" | "linked" | "memory" | "passed" | "unknown" | "no-overview";
export function outcome(c: Cell | undefined): Outcome {
  if (!c || !c.answers) return "none";
  if (majority(c.mentioned, c.answers)) return "named";
  if (majority(c.linked, c.answers)) return "linked";
  if (c.source === "google" && c.empty === c.answers) return "no-overview";
  if (typeof c.searched !== "number") return "unknown"; // not recorded before 2026-12-24
  return majority(c.searched, c.answers) ? "passed" : "memory";
}

/** Questions that count as visibility: the accuracy question names us, so it is left out. */
export const visibilityIds = (s: Summary) => s.questions.filter((q) => !q.accuracy).map((q) => q.id);

/** Questions this AI answered, and how many of those named us, linked us or were searched. Optional: only these ids. */
export function tally(s: Summary, source: string, ids: string[] = visibilityIds(s)) {
  const cells = s.cells.filter((c) => c.source === source && c.answers > 0 && ids.includes(c.qid));
  const known = cells.filter((c) => typeof c.searched === "number");
  return {
    asked: cells.length,
    named: cells.filter((c) => majority(c.mentioned, c.answers)).length,
    linked: cells.filter((c) => majority(c.linked, c.answers)).length,
    searched: known.length ? known.filter((c) => majority(c.searched ?? 0, c.answers)).length : null,
  };
}

/** Change in questions naming us, on the questions this AI answered in both runs. */
export function change(cur: Summary, prev: Summary, source: string) {
  const answered = (s: Summary) => visibilityIds(s).filter((id) => s.cells.some((c) => c.source === source && c.qid === id && c.answers > 0));
  const before = answered(prev);
  const ids = answered(cur).filter((id) => before.includes(id));
  return ids.length ? { shared: ids.length, diff: tally(cur, source, ids).named - tally(prev, source, ids).named } : null;
}
