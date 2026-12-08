import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { reviewQueue, submissionsQueue, venuesDb, type SubmissionItem } from "@/lib/venues-admin";
import ReviewList, { type Item } from "./ReviewList";
import SubmissionList from "./SubmissionList";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Venues review" };

export default async function Page({ searchParams }: { searchParams: Promise<{ venue?: string }> }) {
  await requireAdmin("/venues/review");
  const sp = await searchParams;
  const db = venuesDb();
  let items: Awaited<ReturnType<typeof reviewQueue>> = [];
  let adds: SubmissionItem[] = [];
  let error: string | null = db ? null : "Database not configured.";
  if (db) {
    try {
      [items, adds] = await Promise.all([reviewQueue(db), submissionsQueue(db)]);
    } catch (err) {
      error = String((err as Error)?.message ?? err).slice(0, 200);
    }
  }

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Venues review</h1>
          <p className="adm-sub">
            Places the nightly check could not settle on its own, and published places it would take down. Approve puts the
            place live, Reject takes it off (kept on file), Edit pin moves the pin. All three apply straight away.
          </p>
        </div>
      </div>
      {error ? (
        <div className="adm-fail">
          <strong>The review queue could not load.</strong> {error}
        </div>
      ) : (
        <>
          <SubmissionList items={adds} />
          <ReviewList items={items as Item[]} focus={sp.venue ?? null} />
        </>
      )}
    </div>
  );
}
