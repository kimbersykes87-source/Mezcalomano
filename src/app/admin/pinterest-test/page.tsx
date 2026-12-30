/* eslint-disable @next/next/no-img-element */
import type { Metadata } from "next";
import { requireAdmin } from "@/lib/admin/auth";
import type { PinterestAccount } from "@/lib/metrics/pinterest";
import { readTestPin, testablePins, testAccount, type TestPin } from "@/lib/social-schedule/pinterest-test";
import { etTime, type Post } from "@/lib/social-schedule/shared";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Pinterest pin test" };

const row = { display: "flex", gap: "1rem", alignItems: "flex-start", margin: "1rem 0" } as const;
const thumb = { width: 120, borderRadius: 8, flex: "none" } as const;

export default async function Page({ searchParams }: { searchParams: Promise<{ pin?: string; error?: string }> }) {
  await requireAdmin("/pinterest-test");
  const { pin: pinId, error: sendError } = await searchParams;
  let account: PinterestAccount | null = null;
  let pins: Post[] = [];
  let sent: TestPin | null = null;
  let error = sendError ?? null;
  try {
    account = await testAccount();
    if (account) pins = await testablePins();
    if (account && pinId) sent = await readTestPin(pinId);
  } catch (err) {
    error = (err instanceof Error ? err.message : String(err)).slice(0, 200);
  }
  const sentImage = sent?.media?.images?.["600x"]?.url ?? sent?.media?.images?.["400x300"]?.url;

  return (
    <div className="adm-wrap">
      <div className="adm-top">
        <div>
          <h1 className="adm-live-title">Pinterest pin test</h1>
          <p className="adm-sub">
            Sends a planned pin through the Pinterest API in test mode (the Pinterest sandbox). Test pins are visible only to our own account, and
            the live schedule is not touched.
          </p>
        </div>
      </div>
      {error && (
        <div className="adm-fail">
          <strong>That did not work.</strong> {error}
        </div>
      )}
      <section className="adm-section">
        <h2>1. Connect</h2>
        {account ? (
          <p>
            Connected to <strong>pinterest.com/{account.username}</strong>. <a href="/api/pinterest/connect?test=1">Connect again</a>
          </p>
        ) : (
          <p>
            <a className="adm-btn adm-btn-primary" href="/api/pinterest/connect?test=1">
              Connect with Pinterest
            </a>{" "}
            You approve the access on Pinterest&apos;s own page; we never see the
            password.
          </p>
        )}
      </section>
      {sent && (
        <section className="adm-section">
          <h2>Pin created</h2>
          <div style={row}>
            {sentImage && <img src={sentImage} alt="" style={thumb} />}
            <div>
              <strong>{sent.title}</strong>
              <p>{sent.description}</p>
              <p>
                <a href={`https://www.pinterest.com/pin/${sent.id}/`} target="_blank" rel="noopener noreferrer">
                  Open it on Pinterest
                </a>
              </p>
            </div>
          </div>
        </section>
      )}
      {account && (
        <section className="adm-section">
          <h2>2. Send a planned pin</h2>
          {pins.length === 0 && <p className="adm-empty">No planned image pins.</p>}
          {pins.map((p) => (
            <div key={p.id} style={row}>
              <img src={p.media[0]} alt={p.alt_text ?? ""} style={thumb} />
              <div>
                <strong>{p.title}</strong>
                <p>
                  Board: {p.board}. Planned for {etTime(p.scheduled_at)}.
                </p>
                <form method="post" action="/api/pinterest/test-pin">
                  <input type="hidden" name="id" value={p.id} />
                  <button type="submit" className="adm-btn adm-btn-primary">Send this pin to Pinterest</button>
                </form>
              </div>
            </div>
          ))}
        </section>
      )}
    </div>
  );
}
