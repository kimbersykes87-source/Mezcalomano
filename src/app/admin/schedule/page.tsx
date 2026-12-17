import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { currentReviewer } from "@/lib/social-review/server";
import { listPosts } from "@/lib/social-schedule/server";
import type { Post } from "@/lib/social-schedule/shared";
import ScheduleBoard from "./ScheduleBoard";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Social schedule" };

export default async function Page() {
  await requireAdmin("/schedule");
  let posts: Post[] = [];
  let error: string | null = null;
  try {
    posts = await listPosts();
  } catch (err) {
    error = String((err as Error)?.message ?? err).slice(0, 200);
  }
  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Social schedule</h1>
          <p className="adm-sub">
            Every planned Instagram, TikTok and Pinterest post. Siona approves the words, Kimber confirms, and then it goes out on its own at the
            time shown (or Claude puts it in the app&apos;s own scheduler, where it says so). Editing the words clears both OKs; changing the
            time clears Kimber&apos;s confirm.
          </p>
        </div>
      </div>
      {error ? (
        <div className="adm-fail">
          <strong>The schedule could not load.</strong> {error}
        </div>
      ) : (
        <ScheduleBoard initial={posts} initialWho={await currentReviewer()} />
      )}
    </div>
  );
}
