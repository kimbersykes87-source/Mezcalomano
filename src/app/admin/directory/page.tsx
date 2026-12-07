import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import { loadPage, type PageData } from "@/lib/directory-admin";
import { venuesDb } from "@/lib/venues-admin";
import DirectoryReview from "./DirectoryReview";

export const dynamic = "force-dynamic";
export const maxDuration = 60;
export const metadata: Metadata = { title: "Directory" };

export default async function Page() {
  await requireAdmin("/directory");
  let data: PageData | null = null;
  let error: string | null = null;
  try {
    data = await loadPage(venuesDb());
  } catch (err) {
    error = String((err as Error)?.message ?? err).slice(0, 300);
  }

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Directory</h1>
          <p className="adm-sub">
            What the weekly link scan needs from a person: new US buy links to keep or drop, and links on shops that block the
            checker, to open by hand. Hand checks save straight away; the next weekly run acts on them.
          </p>
        </div>
      </div>
      {error || !data ? (
        <div className="adm-fail">
          <strong>The directory report could not load.</strong> {error}
        </div>
      ) : (
        <DirectoryReview data={data} />
      )}
    </div>
  );
}
