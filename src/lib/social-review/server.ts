import { cookies } from "next/headers";
import { postMail } from "@/lib/admin/weekly";
import { serviceClient } from "@/lib/metrics/store";
import {
  allDecided,
  buildBrief,
  counts,
  isReviewer,
  type Comment,
  type Decision,
  type Reviewer,
  type Round,
  type RoundState,
  type Video,
} from "./shared";

/**
 * Social Content review, server side (service role). Data: social_review_rounds, _videos, _comments
 * (migration 20261205112630_social_review.sql). Rounds and videos come from scripts/social-review/upload-round.mjs.
 *
 * Who is reviewing: the admin has one shared login, so the page asks "Kimber or Siona?" and keeps the answer in the
 * mm_reviewer cookie (decided 2026-12-05). It labels comments and decisions; it is not a security boundary.
 *
 * Email: when every video in a round is decided, a reviewer presses Send feedback and it goes to SOCIAL_REVIEW_EMAIL_TO (Vercel env,
 * default hola@) through the same Apps Script as the weekly email. The script must allow that address.
 */

export const REVIEWER_COOKIE = "mm_reviewer";
export const emailTo = () => process.env.SOCIAL_REVIEW_EMAIL_TO?.trim() || "hola@mezcalomano.com";

export async function currentReviewer(): Promise<Reviewer | null> {
  const v = (await cookies()).get(REVIEWER_COOKIE)?.value;
  return isReviewer(v) ? v : null;
}

const db = () => serviceClient();

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

export async function listRounds(): Promise<Round[]> {
  const { data, error } = await db().from("social_review_rounds").select("*").order("opened_at", { ascending: false }).limit(100);
  fail(error);
  return (data ?? []) as Round[];
}

export async function loadRound(roundId: string): Promise<RoundState | null> {
  const { data: round, error } = await db().from("social_review_rounds").select("*").eq("id", roundId).maybeSingle();
  fail(error);
  if (!round) return null;
  const { data: vids, error: e2 } = await db().from("social_review_videos").select("*").eq("round_id", roundId).order("position");
  fail(e2);
  const ids = (vids ?? []).map((v) => v.id);
  let comments: Comment[] = [];
  if (ids.length) {
    const { data: cs, error: e3 } = await db().from("social_review_comments").select("*").in("video_id", ids).order("created_at");
    fail(e3);
    comments = (cs ?? []) as Comment[];
  }
  const videos: Video[] = (vids ?? []).map((v) => ({
    ...v,
    duration_s: Number(v.duration_s),
    beats: Array.isArray(v.beats) ? v.beats : [],
    comments: comments.filter((c) => c.video_id === v.id),
  }));
  return { round: round as Round, videos };
}

async function roundOfVideo(videoId: string): Promise<string> {
  const { data, error } = await db().from("social_review_videos").select("round_id").eq("id", videoId).maybeSingle();
  fail(error);
  if (!data) throw new Error("Video not found");
  return data.round_id as string;
}

async function roundOfComment(commentId: string): Promise<{ roundId: string; author: Reviewer }> {
  const { data, error } = await db().from("social_review_comments").select("author, video_id").eq("id", commentId).maybeSingle();
  fail(error);
  if (!data) throw new Error("Comment not found");
  return { roundId: await roundOfVideo(data.video_id as string), author: data.author as Reviewer };
}

const decisionColumn = (who: Reviewer) => (who === "kimber" ? "decision_kimber" : "decision_siona");

export async function decide(videoId: string, who: Reviewer, decision: Decision | null): Promise<string> {
  const { error } = await db()
    .from("social_review_videos")
    .update({ [decisionColumn(who)]: decision, updated_at: new Date().toISOString() })
    .eq("id", videoId);
  fail(error);
  return roundOfVideo(videoId);
}

/** A new comment also marks the writer's decision as Needs changes (they can still Approve afterwards). */
export async function addComment(videoId: string, who: Reviewer, timecode: string, body: string): Promise<string> {
  const { error } = await db().from("social_review_comments").insert({ video_id: videoId, author: who, timecode, body });
  fail(error);
  return decide(videoId, who, "feedback");
}

export async function editComment(commentId: string, timecode: string, body: string): Promise<string> {
  const { error } = await db()
    .from("social_review_comments")
    .update({ timecode, body, updated_at: new Date().toISOString() })
    .eq("id", commentId);
  fail(error);
  return (await roundOfComment(commentId)).roundId;
}

export async function setDone(commentId: string, done: boolean): Promise<string> {
  const { error } = await db().from("social_review_comments").update({ done, updated_at: new Date().toISOString() }).eq("id", commentId);
  fail(error);
  return (await roundOfComment(commentId)).roundId;
}

/** Only the person who wrote a comment deletes it. */
export async function deleteComment(commentId: string, who: Reviewer): Promise<string> {
  const { roundId, author } = await roundOfComment(commentId);
  if (author !== who) throw new Error(`Only ${author === "kimber" ? "Kimber" : "Siona"} can delete this comment`);
  const { error } = await db().from("social_review_comments").delete().eq("id", commentId);
  fail(error);
  return roundId;
}

const escapeHtml = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

export async function sendFeedback(state: RoundState): Promise<string> {
  const to = emailTo();
  const text = buildBrief(state);
  const c = counts(state.videos);
  const subject = `Social review feedback: ${state.round.title} ${state.round.version} (${c.approved} approved, ${c.feedback} to change)`;
  const html =
    `<p style="font-family:Arial,sans-serif;font-size:14px">Paste everything below into Claude Code in D:\\Claude\\Mezcalomano.</p>` +
    `<pre style="font-family:Consolas,monospace;font-size:13px;white-space:pre-wrap">${escapeHtml(text)}</pre>` +
    `<p style="font-family:Arial,sans-serif;font-size:13px"><a href="https://admin.mezcalomano.com/social-review?round=${encodeURIComponent(state.round.slug)}">Open the review</a></p>`;
  await postMail(to, { subject, html, text });
  return to;
}

/**
 * The Send feedback button: the first email for a round, only once every video is decided. It used to go out by
 * itself on the last decision, which cut off comments still being typed (2026-12-07: the email had 1 of Siona's
 * 5 comments on the last video), so now a reviewer sends it when they are done. Claims the send by setting
 * email_sent_at only where it is still empty, so two presses at once cannot send it twice.
 * Returns the address it went to, or null when it was already sent. A failed send clears the claim and throws.
 */
export async function sendFirst(roundId: string): Promise<string | null> {
  const state = await loadRound(roundId);
  if (!state) throw new Error("Round not found");
  if (!allDecided(state.videos)) throw new Error("Decide every video first");
  if (state.round.email_sent_at) return null;
  const now = new Date().toISOString();
  const { data, error } = await db()
    .from("social_review_rounds")
    .update({ email_sent_at: now, email_to: emailTo() })
    .eq("id", roundId)
    .is("email_sent_at", null)
    .select("id");
  fail(error);
  if (!data?.length) return null;
  try {
    return await sendFeedback(state);
  } catch (err) {
    await db().from("social_review_rounds").update({ email_sent_at: null, email_to: null }).eq("id", roundId);
    throw err;
  }
}

/** The Send again button: sends whatever the round holds now, decided or not. */
export async function sendNow(roundId: string): Promise<string> {
  const state = await loadRound(roundId);
  if (!state) throw new Error("Round not found");
  const to = await sendFeedback(state);
  const { error } = await db().from("social_review_rounds").update({ email_sent_at: new Date().toISOString(), email_to: to }).eq("id", roundId);
  fail(error);
  return to;
}
