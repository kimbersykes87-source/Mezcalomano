/**
 * Social Content review: types and rules shared by the admin page (browser) and the server.
 * No imports from server code here.
 */

export type Reviewer = "kimber" | "siona";
export type Decision = "approved" | "feedback";
export type Overall = "approved" | "feedback" | "waiting";

export const REVIEWERS: Reviewer[] = ["kimber", "siona"];
export const reviewerName = (r: Reviewer) => (r === "kimber" ? "Kimber" : "Siona");
export const isReviewer = (v: unknown): v is Reviewer => v === "kimber" || v === "siona";

export type Beat = { label: string; still_url: string };

export type Comment = {
  id: string;
  video_id: string;
  timecode: string;
  author: Reviewer;
  body: string;
  done: boolean;
  created_at: string;
  updated_at: string;
};

export type Video = {
  id: string;
  round_id: string;
  position: number;
  code: string;
  slug: string;
  title: string;
  file_name: string;
  clean_file_name: string | null;
  duration_s: number;
  video_url: string;
  clean_url: string | null;
  poster_url: string | null;
  beats: Beat[];
  caption: string | null;
  hashtags: string | null;
  decision_kimber: Decision | null;
  decision_siona: Decision | null;
  comments: Comment[];
};

export type Round = {
  id: string;
  slug: string;
  title: string;
  version: string;
  folder: string | null;
  drive_url: string | null;
  opened_at: string;
  closed_at: string | null;
  email_sent_at: string | null;
  email_to: string | null;
};

export type RoundState = { round: Round; videos: Video[] };

/**
 * Rule agreed 2026-12-05: either reviewer's Approve is enough, unless the other has marked Needs changes.
 * Any Needs changes means Feedback. Nobody decided yet means Waiting.
 */
export function overall(v: Pick<Video, "decision_kimber" | "decision_siona">): Overall {
  const d = [v.decision_kimber, v.decision_siona];
  if (d.includes("feedback")) return "feedback";
  if (d.includes("approved")) return "approved";
  return "waiting";
}

export function counts(videos: Video[]) {
  const c = { approved: 0, feedback: 0, waiting: 0 };
  for (const v of videos) c[overall(v)]++;
  return { ...c, decided: c.approved + c.feedback, total: videos.length };
}

export const allDecided = (videos: Video[]) => videos.length > 0 && videos.every((v) => overall(v) !== "waiting");

/** "00:04" style timecode for a number of seconds. */
export function tc(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}

/** Seconds for an "mm:ss" timecode, else null (beats, Caption and so on). */
export function tcSeconds(t: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(t.trim());
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

/** Sort comments: timed ones in time order, then beats, then the rest, each by creation. */
function commentOrder(a: Comment, b: Comment): number {
  const rank = (c: Comment) => (tcSeconds(c.timecode) != null ? 0 : /^Beat /.test(c.timecode) ? 1 : 2);
  const ra = rank(a);
  const rb = rank(b);
  if (ra !== rb) return ra - rb;
  if (ra === 0) return (tcSeconds(a.timecode) ?? 0) - (tcSeconds(b.timecode) ?? 0) || a.created_at.localeCompare(b.created_at);
  return a.timecode.localeCompare(b.timecode, "en", { numeric: true }) || a.created_at.localeCompare(b.created_at);
}

export const sortComments = (cs: Comment[]) => [...cs].sort(commentOrder);

/**
 * The feedback as plain text, ready to paste into Claude Code in D:\Claude\Mezcalomano.
 * Same text for the email and the Copy as Claude brief button.
 */
export function buildBrief({ round, videos }: RoundState): string {
  const c = counts(videos);
  const lines: string[] = [
    `Mezcalómano social review: ${round.title} (${round.version})`,
    `${c.decided} of ${c.total} decided: ${c.approved} approved, ${c.feedback} with changes, ${c.waiting} waiting`,
  ];
  if (round.folder) lines.push(`Files: ${round.folder}`);
  if (round.drive_url) lines.push(`Drive: ${round.drive_url}`);
  lines.push("");

  const approved = videos.filter((v) => overall(v) === "approved").map((v) => v.code);
  lines.push(`Approved, no changes: ${approved.length ? approved.join(", ") : "none"}`);
  const waiting = videos.filter((v) => overall(v) === "waiting").map((v) => v.code);
  if (waiting.length) lines.push(`Not reviewed yet: ${waiting.join(", ")}`);

  const toChange = videos.filter((v) => overall(v) === "feedback");
  if (toChange.length) {
    lines.push("", "Make these changes, then render the next version of each video below (keep the _clean versions in step):");
    for (const v of toChange) {
      lines.push("", `${v.file_name} (${Number(v.duration_s).toFixed(1)} s)`);
      const open = sortComments(v.comments.filter((x) => !x.done));
      for (const x of open) lines.push(`- ${x.timecode} ${x.body.replace(/\s+/g, " ").trim()} (${reviewerName(x.author)})`);
      if (!open.length) lines.push("- marked Needs changes with no note: ask Kimber or Siona what to change");
    }
  }

  const notes = videos.filter((v) => overall(v) === "approved" && v.comments.some((x) => !x.done));
  if (notes.length) {
    lines.push("", "Approved, but with open notes (optional):");
    for (const v of notes) {
      for (const x of sortComments(v.comments.filter((y) => !y.done))) {
        lines.push(`- ${v.code} ${x.timecode} ${x.body.replace(/\s+/g, " ").trim()} (${reviewerName(x.author)})`);
      }
    }
  }
  return lines.join("\n");
}
