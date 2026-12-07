"use client";

import { useMemo, useState } from "react";
import { shopClashes, type LinkRow, type PageData, type SuggestionRow } from "@/lib/directory-admin";

type Choice = "keep" | "drop";
type LinkResult = "ok" | "sold_out" | "gone";

const RESULT_LABEL: Record<LinkResult, string> = { ok: "OK", sold_out: "Sold out", gone: "Gone" };

/** Why a suggestion starts as Drop. Empty means it starts as Keep. */
function dropReasons(s: SuggestionRow): string[] {
  const r: string[] = [];
  if (s.listedUs.length) r.push(`${s.producer} already has a US buy link for ${s.species}`);
  if (s.sameBatch) r.push(`another ${s.producer} bottle for ${s.species} is suggested above`);
  if (s.smallBottle) r.push("small bottle");
  if (s.sameShopListed) r.push(`${s.producer} is already listed at this shop for ${s.species}: only one link per shop`);
  return r;
}

async function post(body: object): Promise<{ ok: boolean; error?: string; [k: string]: unknown }> {
  try {
    const res = await fetch("/api/admin/directory", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    if (res.status === 401) return { ok: false, error: "Please log in again." };
    return json?.ok ? json : { ok: false, error: json?.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

function Suggestions({ data }: { data: PageData }) {
  const items = data.suggestions;
  const [choice, setChoice] = useState<Record<string, Choice>>(() =>
    Object.fromEntries(items.map((s) => [s.id, s.decision === "kept" ? "keep" : s.decision === "dropped" || dropReasons(s).length ? "drop" : "keep"])),
  );
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string; link?: string } | null>(null);
  const keep = items.filter((s) => choice[s.id] === "keep");
  const drop = items.filter((s) => choice[s.id] === "drop");
  // Two kept bottles from one producer at one shop would stop the whole batch going live (the seeder refuses it).
  const clashes = shopClashes(keep, () => []);

  if (!data.pr) return <p className="adm-empty">No suggestions waiting. The next Monday scan opens a new batch if it finds any.</p>;
  if (!items.length)
    return (
      <p className="adm-empty">
        The suggestions pull request is open but its list could not be read. Review it on{" "}
        <a href={data.pr.url} target="_blank" rel="noreferrer">GitHub</a>.
      </p>
    );

  const apply = async () => {
    if (!window.confirm(`Put ${keep.length} link(s) live and drop ${drop.length}? Dropped links are not suggested again.`)) return;
    setBusy(true);
    setResult(null);
    const r = await post({ action: "apply", keep: keep.map((s) => s.id), drop: drop.map((s) => s.id) });
    setBusy(false);
    if (r.ok)
      setResult({
        ok: true,
        text: `Saved: ${r.kept} kept, ${r.dropped} dropped. The kept links go live within about 15 to 30 minutes, and the pull request closes itself.`,
      });
    else setResult({ ok: false, text: r.error ?? "Failed" });
  };

  const finished = result?.ok || data.waiting;

  return (
    <>
      <p className="adm-sub">
        From the {data.suggestionsDate} scan, <a href={data.pr.url} target="_blank" rel="noreferrer">pull request #{data.pr.number}</a>.
        Open each bottle, then Keep or Drop. A producer that already has a US buy link for that agave, a second bottle from the same producer, and small bottles start as Drop.
      </p>
      <table className="adm-table dr-table">
        <thead>
          <tr>
            <th>Agave</th>
            <th>Producer</th>
            <th>Bottle</th>
            <th className="num">Price</th>
            <th>Notes</th>
            <th>Decision</th>
          </tr>
        </thead>
        <tbody>
          {items.map((s, i) => {
            const first = i === 0 || items[i - 1].species !== s.species;
            const reasons = dropReasons(s);
            return (
              <tr key={s.id} className={`${first ? "dr-first" : ""}${choice[s.id] === "drop" ? " dr-dropped" : ""}`}>
                <td className="name">{first ? s.species : ""}</td>
                <td>
                  {s.producer}
                  {s.action === "swap" ? <span className="dr-tag">replaces a failing link</span> : null}
                </td>
                <td className="name">
                  <a href={s.to} target="_blank" rel="noreferrer">{s.title}</a>
                  <div className="adm-sub">{s.shop}{s.newHost ? " (new shop)" : ""}</div>
                </td>
                <td className="num">${Math.floor(s.price)}</td>
                <td className="dr-notes">
                  {reasons.map((r) => (
                    <div key={r}>{r}</div>
                  ))}
                  {s.listedUs.map((u) => (
                    <div key={u}>
                      <a href={u} target="_blank" rel="noreferrer">listed US link</a>
                    </div>
                  ))}
                  {!s.listedUs.length && s.listedOther.length > 0 && (
                    <div>
                      adds a US buy link beside their{" "}
                      <a href={s.listedOther[0]} target="_blank" rel="noreferrer">listed link</a>
                    </div>
                  )}
                  {s.limited && <div>limited release, may sell out soon</div>}
                  {s.live && <div className="adm-ok">already live</div>}
                  {clashes.has(s.id) && <div className="adm-err">{clashes.get(s.id)}</div>}
                </td>
                <td>
                  <div className="dr-toggle" role="group" aria-label={`Decision for ${s.title}`}>
                    {(["keep", "drop"] as const).map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={`adm-btn${choice[s.id] === c ? " on" : ""}`}
                        aria-pressed={choice[s.id] === c}
                        disabled={busy || finished || (c === "keep" && s.sameShopListed)}
                        onClick={() => setChoice((x) => ({ ...x, [s.id]: c }))}
                      >
                        {c === "keep" ? "Keep" : "Drop"}
                      </button>
                    ))}
                  </div>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="vr-actions dr-apply">
        <button className="adm-btn adm-btn-primary" disabled={busy || finished || clashes.size > 0} onClick={apply}>
          {busy ? "Applying..." : `Apply: keep ${keep.length}, drop ${drop.length}`}
        </button>
        {clashes.size > 0 && <span className="adm-err">Apply is off until each shop has one bottle per producer (rows in red).</span>}
        {data.waiting && !result && (
          <span className="adm-ok">Saved. Waiting to go live (a GitHub job picks this up every 15 minutes).</span>
        )}
      </div>
      {result && (
        <p className={result.ok ? "adm-ok" : "adm-err"}>
          {result.text}{" "}
          {result.link && <a href={result.link} target="_blank" rel="noreferrer">See the change</a>}
        </p>
      )}
    </>
  );
}

function LinkLine({ link, onSaved, disabled }: { link: LinkRow; onSaved: (r: LinkResult, on: string) => void; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const mark = async (result: LinkResult) => {
    setBusy(true);
    setErr(null);
    const r = await post({ action: "check", slug: link.slug, url: link.url, result });
    setBusy(false);
    if (r.ok) onSaved(result, String(r.on));
    else setErr(r.error ?? "Failed");
  };
  return (
    <tr className={link.due ? "" : "dr-dropped"}>
      <td className="name">{link.species}</td>
      <td>{link.producer}</td>
      <td>
        <a href={link.url} target="_blank" rel="noreferrer">Open</a>
      </td>
      <td className="dr-notes">
        {link.last ? `${RESULT_LABEL[link.last.result]} on ${link.last.on}` : "never checked"}
        {link.last && link.last.result !== "ok" ? <div>fixed at the next weekly run</div> : null}
        {err && <div className="adm-err">{err}</div>}
      </td>
      <td>
        <div className="dr-toggle">
          {(["ok", "sold_out", "gone"] as const).map((r) => (
            <button key={r} type="button" className={`adm-btn${link.last?.result === r ? " on" : ""}`} disabled={busy || disabled} onClick={() => mark(r)}>
              {RESULT_LABEL[r]}
            </button>
          ))}
        </div>
      </td>
    </tr>
  );
}

function HandChecks({ data }: { data: PageData }) {
  const [links, setLinks] = useState(data.links);
  const byHost = useMemo(() => {
    const m = new Map<string, LinkRow[]>();
    for (const l of links) m.set(l.host, [...(m.get(l.host) ?? []), l]);
    // Hosts with the most links still due first.
    return [...m.entries()].sort((a, b) => b[1].filter((l) => l.due).length - a[1].filter((l) => l.due).length || a[0].localeCompare(b[0]));
  }, [links]);
  const due = links.filter((l) => l.due).length;

  if (!links.length) return <p className="adm-empty">The checker could open every link this week.</p>;
  const saved = (link: LinkRow) => (r: LinkResult, on: string) =>
    setLinks((ls) => ls.map((l) => (l.url === link.url && l.slug === link.slug ? { ...l, last: { result: r, on }, due: false } : l)));

  return (
    <>
      <p className="adm-sub">
        {due} of {links.length} due. Open each link and mark it. OK leaves it alone for 30 days. Sold out or Gone: the next weekly run swaps
        it for a US shop that has the bottle, or removes it (never a species&apos; last link).
        {!data.dbReady && <strong className="adm-err"> Saving is off until the directory_reviews table exists.</strong>}
      </p>
      {byHost.map(([h, rows]) => (
        <details key={h} className="dr-host" open={rows.some((l) => l.due)}>
          <summary>
            {h} <span className="adm-sub">({rows.filter((l) => l.due).length} due of {rows.length})</span>
          </summary>
          <table className="adm-table dr-table">
            <tbody>
              {rows.map((l) => (
                <LinkLine key={`${l.slug}|${l.url}`} link={l} onSaved={saved(l)} disabled={!data.dbReady} />
              ))}
            </tbody>
          </table>
        </details>
      ))}
    </>
  );
}

export default function DirectoryReview({ data }: { data: PageData }) {
  const due = data.links.filter((l) => l.due).length;
  return (
    <>
      {data.warnings.map((w) => (
        <p key={w} className="adm-err">{w}</p>
      ))}
      <section className="adm-grid" aria-label="This week">
        <div className="adm-tile">
          <div className="adm-tile-label">Suggestions waiting</div>
          <div className="adm-tile-value">{data.pr ? data.suggestions.length : 0}</div>
          <div className="adm-tile-change">{data.suggestionsDate ? `scan of ${data.suggestionsDate}` : "none open"}</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Check by hand</div>
          <div className="adm-tile-value">{due}</div>
          <div className="adm-tile-change">of {data.links.length} blocked links</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Failing for the first time</div>
          <div className="adm-tile-value">{data.firstStrike.length}</div>
          <div className="adm-tile-change">fixed next run if still failing</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">One US link only</div>
          <div className="adm-tile-value">{data.oneUs.length}</div>
          <div className="adm-tile-change">{data.noUs.length ? `${data.noUs.length} with none` : "every agave has one"}</div>
        </div>
      </section>

      {data.urgent.length > 0 && (
        <section className="adm-section vr-card">
          <h2>Urgent</h2>
          <ul>
            {data.urgent.map((u) => (
              <li key={u.url}>
                <strong>{u.species}</strong>, {u.producer}: {u.why}. <a href={u.url} target="_blank" rel="noreferrer">Open</a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="adm-section">
        <h2>New US listings</h2>
        <Suggestions data={data} />
      </section>

      <section className="adm-section">
        <h2>Check by hand</h2>
        <HandChecks data={data} />
      </section>

      <section className="adm-section">
        <h2>Also from the {data.reportDate} run</h2>
        {data.firstStrike.length > 0 && (
          <>
            <h3 className="adm-h3">Failing for the first time</h3>
            <ul>
              {data.firstStrike.map((f) => (
                <li key={f.url}>
                  {f.species}, {f.producer}: {f.note}. <a href={f.url} target="_blank" rel="noreferrer">Open</a>
                </li>
              ))}
            </ul>
          </>
        )}
        <h3 className="adm-h3">US coverage</h3>
        <p>No US buy link: {data.noUs.length ? data.noUs.join(", ") : "none"}</p>
        <p>Only one US buy link: {data.oneUs.length ? data.oneUs.join(", ") : "none"}</p>
        <p className="adm-sub">
          {data.linksChecked} links checked, {data.catalogProducts} US shop products scanned ({data.reportMode === "monday" ? "Monday scan" : "Thursday recheck"}).{" "}
          {data.runUrl && <a href={data.runUrl} target="_blank" rel="noreferrer">Full run log</a>}
        </p>
      </section>
    </>
  );
}
