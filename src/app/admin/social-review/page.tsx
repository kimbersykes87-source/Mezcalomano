import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { currentReviewer, emailTo, listRounds, loadRound } from "@/lib/social-review/server";
import type { Round, RoundState } from "@/lib/social-review/shared";
import ReviewBoard from "./ReviewBoard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Social review" };

export default async function Page({ searchParams }: { searchParams: Promise<{ round?: string }> }) {
  await requireAdmin("/social-review");
  const sp = await searchParams;
  let rounds: Round[] = [];
  let state: RoundState | null = null;
  let error: string | null = null;
  try {
    rounds = await listRounds();
    const pick = rounds.find((r) => r.slug === sp.round) ?? rounds[0];
    if (pick) state = await loadRound(pick.id);
  } catch (err) {
    error = String((err as Error)?.message ?? err).slice(0, 200);
  }

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Social review</h1>
          <p className="adm-sub">
            Watch each video, add comments at a timecode, then Approve or mark Needs changes. When every video is decided and
            you have both finished, press Send feedback: it emails {emailTo()} a brief ready to paste into Claude Code.
          </p>
        </div>
      </div>
      {error ? (
        <div className="adm-fail">
          <strong>The review could not load.</strong> {error}
        </div>
      ) : !state ? (
        <p className="adm-empty">
          No rounds yet. Add one with <code>node scripts/social-review/upload-round.mjs</code> (see the script for how).
        </p>
      ) : (
        <ReviewBoard key={state.round.id} rounds={rounds} initial={state} initialWho={await currentReviewer()} emailTo={emailTo()} />
      )}
    </div>
  );
}
