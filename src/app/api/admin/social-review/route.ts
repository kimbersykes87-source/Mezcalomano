import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import {
  addComment,
  decide,
  deleteComment,
  editComment,
  loadRound,
  sendFirst,
  sendNow,
  setDone,
} from "@/lib/social-review/server";
import { isReviewer } from "@/lib/social-review/shared";

/**
 * POST /api/admin/social-review: every write on the Social review page. Admin login required.
 * Body: { action, who, ... } where who is "kimber" or "siona" (the name picked on the page).
 *   decide   { videoId, decision: "approved" | "feedback" | null }
 *   comment  { videoId, timecode, body }        (also marks who's decision as Needs changes)
 *   edit     { commentId, timecode, body }
 *   done     { commentId, done }
 *   delete   { commentId }                      (only its author)
 *   send     { roundId }                        (Send feedback: the first email, every video decided)
 *   resend   { roundId }                        (Send again: emails the feedback as it stands)
 * Nothing is emailed by itself: only send and resend email. Returns the round's fresh state, plus sentTo when the
 * feedback email went out.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_BODY = 2000;
const TIMECODE = /^(\d{1,2}:\d{2}|Beat \d{1,2}|Whole video|Caption|Hashtags|Voiceover)$/;

type Body = {
  action?: string;
  who?: string;
  videoId?: string;
  commentId?: string;
  roundId?: string;
  decision?: string | null;
  timecode?: string;
  body?: string;
  done?: boolean;
};

const bad = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status });

export async function POST(request: Request) {
  if (!(await isLoggedIn())) return bad("Please log in again.", 401);
  let b: Body;
  try {
    b = await request.json();
  } catch {
    return bad("Body must be JSON");
  }
  const who = b.who;
  if (!isReviewer(who)) return bad("Pick Kimber or Siona first");

  const timecode = (b.timecode ?? "").trim();
  const text = (b.body ?? "").trim();
  const needText = () => {
    if (!TIMECODE.test(timecode)) return "Pick a timecode";
    if (!text) return "Write a comment";
    if (text.length > MAX_BODY) return `Keep it under ${MAX_BODY} characters`;
    return null;
  };

  try {
    let roundId: string;
    let sentTo: string | null = null;
    switch (b.action) {
      case "decide": {
        if (!b.videoId) return bad("videoId missing");
        const d = b.decision === "approved" || b.decision === "feedback" ? b.decision : null;
        roundId = await decide(b.videoId, who, d);
        break;
      }
      case "comment": {
        if (!b.videoId) return bad("videoId missing");
        const err = needText();
        if (err) return bad(err);
        roundId = await addComment(b.videoId, who, timecode, text);
        break;
      }
      case "edit": {
        if (!b.commentId) return bad("commentId missing");
        const err = needText();
        if (err) return bad(err);
        roundId = await editComment(b.commentId, timecode, text);
        break;
      }
      case "done":
        if (!b.commentId) return bad("commentId missing");
        roundId = await setDone(b.commentId, b.done === true);
        break;
      case "delete":
        if (!b.commentId) return bad("commentId missing");
        roundId = await deleteComment(b.commentId, who);
        break;
      case "send":
        if (!b.roundId) return bad("roundId missing");
        roundId = b.roundId;
        sentTo = await sendFirst(roundId);
        if (!sentTo) return bad("Already sent: use Send again", 409);
        break;
      case "resend":
        if (!b.roundId) return bad("roundId missing");
        roundId = b.roundId;
        sentTo = await sendNow(roundId);
        break;
      default:
        return bad("Unknown action");
    }
    const state = await loadRound(roundId);
    return NextResponse.json({ ok: true, state, sentTo }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    console.error("[social-review]", err);
    return bad(String((err as Error)?.message ?? err).slice(0, 200), 500);
  }
}
