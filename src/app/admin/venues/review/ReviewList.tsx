"use client";

import { useMemo, useState } from "react";

type Evidence = { line: string | null; heading: string | null; url: string | null; species: string | null; counts: boolean };
export type Item = {
  decision_id: string;
  decision: "queue" | "hide" | "audit";
  reasons: string[];
  score: number | null;
  agaves: string[];
  evidence: Evidence[];
  evidence_url: string | null;
  decided_at: string;
  slug: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  status: string;
  type: string | null;
  chain: string | null;
  website: string | null;
  tier: string | null;
  licence: string | null;
  lat: number | null;
  lng: number | null;
  pin_off_by_m: number | null;
};

/** Plain words for the rule's reasons. Unknown codes show as they are. */
const REASON: Record<string, string> = {
  audit: "Weekly audit: put live by the machine. Approve if it deserves to be live, reject if not (it is hidden)",
  pin_mismatch: "Pin is far from the address",
  pin_not_within_100m: "Pin not confirmed within 100 m",
  single_product_only: "Only one bottle or flight names the agaves",
  one_agave: "Only one agave found",
  weak_or_cocktail_lines: "Agaves only in cocktails or prose",
  ocr_only: "Agaves only in a scanned image",
  shared_website: "Website shared with places in other states",
  grey_zone_score: "Score below 60",
  jump_hold: "Held: too many new places in one run",
  licence_not_active: "Licence not active",
  licence_expired: "Licence expired",
  closure_signal: "Closure signal",
  open_report: "Open problem report",
  species_gone_twice: "Agaves missing on two checks",
  evidence_expired: "Evidence too old",
};
const label = (r: string) => REASON[r] ?? r.replace(/_/g, " ");
// A *_group key is a bare shared name (karwinskii, agave americana): never a species, so it is marked, not named as one.
const agaveName = (k: string) => (k.endsWith("_group") ? `${k.replace(/_group$/, "").replace("cuishe", "karwinskii")}, form not named (not shown)` : k.replace(/_/g, " "));

/** "40.7128, -74.006" pasted from a map, or two numbers. */
function parsePin(text: string): { lat: number; lng: number } | null {
  const m = text.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  const lat = Number(m[1]);
  const lng = Number(m[2]);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

type Done = { state: "approved" | "rejected" | "pin_saved" | "error"; note?: string };

async function send(body: object): Promise<{ ok: boolean; error?: string }> {
  try {
    const res = await fetch("/api/admin/venues/decide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    if (res.status === 401) return { ok: false, error: "Please log in again." };
    const r = json?.results?.[0];
    return r?.ok ? { ok: true } : { ok: false, error: r?.error ?? json?.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

function Card({ item, done, onDone }: { item: Item; done?: Done; onDone: (d: Done) => void }) {
  const [mode, setMode] = useState<"none" | "reject" | "pin">("none");
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState(item.lat != null && item.lng != null ? `${item.lat}, ${item.lng}` : "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const act = async (body: object, ok: Done) => {
    setBusy(true);
    setErr(null);
    const r = await send(body);
    setBusy(false);
    if (r.ok) {
      setMode("none");
      onDone(ok);
    } else setErr(r.error ?? "Failed");
  };

  const osm = item.lat != null && item.lng != null ? `https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lng}#map=18/${item.lat}/${item.lng}` : null;
  const addrSearch = item.address ? `https://www.openstreetmap.org/search?query=${encodeURIComponent(item.address)}` : null;
  const finished = done && done.state !== "error";

  return (
    <article className={`adm-section vr-card${finished ? " vr-done" : ""}`} id={item.slug}>
      <div className="vr-head">
        <div>
          <h2>{item.name}</h2>
          <p className="adm-sub">
            {[item.city, item.state].filter(Boolean).join(", ")} · {item.type ?? "type unknown"}
            {item.chain === "chain" ? " · chain" : ""} · {item.tier === "licence" ? "licence tier" : "website only"}
            {item.licence ? ` (${item.licence})` : ""} · now {item.status}
          </p>
        </div>
        <div className={`vr-score${item.decision === "hide" ? " vr-hide" : ""}`}>
          {item.decision === "hide" ? "Would hide" : item.decision === "audit" ? "Audit" : "Needs a look"}
          <span>score {item.score ?? "?"}</span>
        </div>
      </div>

      <ul className="vr-reasons">
        {item.reasons.map((r) => (
          <li key={r}>
            {label(r)}
            {r === "pin_mismatch" && item.pin_off_by_m != null ? `, ${item.pin_off_by_m.toLocaleString("en-US")} m off` : ""}
          </li>
        ))}
      </ul>

      <p className="vr-agaves">
        <strong>Agaves counted:</strong> {item.agaves.length ? item.agaves.map(agaveName).join(", ") : "none"}
      </p>

      {item.evidence.length > 0 && (
        <table className="adm-table vr-evidence">
          <thead>
            <tr>
              <th>Line on their page</th>
              <th>Agave</th>
              <th>Counts</th>
            </tr>
          </thead>
          <tbody>
            {item.evidence.map((e, i) => (
              <tr key={i}>
                <td className="name">
                  {e.heading ? <span className="vr-heading">{e.heading}: </span> : null}
                  {e.line}
                </td>
                <td>{e.species ? agaveName(e.species) : ""}</td>
                <td>{e.counts ? "yes" : "no"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <p className="vr-links">
        {item.evidence_url && <a href={item.evidence_url} target="_blank" rel="noreferrer">Evidence page</a>}
        {item.website && <a href={item.website} target="_blank" rel="noreferrer">Their website</a>}
        {osm && <a href={osm} target="_blank" rel="noreferrer">Pin on the map</a>}
        {addrSearch && <a href={addrSearch} target="_blank" rel="noreferrer">Address on the map</a>}
        <a href={`https://mezcalomano.com/find/${item.slug}?preview=venues`} target="_blank" rel="noreferrer">Place page</a>
      </p>
      {item.address && <p className="adm-sub">{item.address}</p>}

      {done && (
        <p className={done.state === "error" ? "adm-err" : "adm-ok"}>
          {done.state === "approved" && "Approved: live on the site"}
          {done.state === "rejected" && `Rejected and taken off the site: ${done.note}`}
          {done.state === "pin_saved" && `Pin saved: ${done.note}`}
        </p>
      )}
      {err && <p className="adm-err">{err}</p>}

      {!finished && (
        <div className="vr-actions">
          <button className="adm-btn adm-btn-primary" disabled={busy} onClick={() => act({ decision_id: item.decision_id, action: "approve" }, { state: "approved" })}>
            Approve
          </button>
          <button className="adm-btn" disabled={busy} onClick={() => setMode(mode === "reject" ? "none" : "reject")}>
            Reject
          </button>
          <button className="adm-btn" disabled={busy} onClick={() => setMode(mode === "pin" ? "none" : "pin")}>
            Edit pin
          </button>
        </div>
      )}
      {done?.state === "pin_saved" && (
        <div className="vr-actions">
          <button className="adm-btn adm-btn-primary" disabled={busy} onClick={() => act({ decision_id: item.decision_id, action: "approve" }, { state: "approved" })}>
            Approve
          </button>
        </div>
      )}

      {mode === "reject" && (
        <form
          className="vr-form"
          onSubmit={(e) => {
            e.preventDefault();
            const r = reason.trim();
            if (!r) return setErr("Say why, so the same place does not come back unchecked.");
            act({ decision_id: item.decision_id, action: "reject", reason: r }, { state: "rejected", note: r });
          }}
        >
          <label>
            Reason
            <input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Closed, online only, not mezcal, wrong place..." maxLength={300} />
          </label>
          <button className="adm-btn" disabled={busy}>Save reject</button>
        </form>
      )}

      {mode === "pin" && (
        <form
          className="vr-form"
          onSubmit={(e) => {
            e.preventDefault();
            const p = parsePin(pin);
            if (!p) return setErr("Paste the latitude and longitude, like 40.7128, -74.0060");
            act({ decision_id: item.decision_id, action: "edit_pin", lat: p.lat, lng: p.lng }, { state: "pin_saved", note: `${p.lat}, ${p.lng}` });
          }}
        >
          <label>
            Latitude, longitude (right click the spot on a map and copy)
            <input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="decimal" />
          </label>
          <button className="adm-btn" disabled={busy}>Save pin</button>
        </form>
      )}
    </article>
  );
}

export default function ReviewList({ items, focus }: { items: Item[]; focus: string | null }) {
  const [filter, setFilter] = useState<string>(focus ? "" : "all");
  const [done, setDone] = useState<Record<string, Done>>({});

  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const it of items) for (const r of it.reasons) c[r] = (c[r] ?? 0) + 1;
    return Object.entries(c).sort((a, b) => b[1] - a[1]);
  }, [items]);

  // Worst first: places the rule would hide, then the pins furthest off, then the rest by score.
  const shown = items
    .filter((it) =>
      focus && filter === "" ? it.slug === focus : filter === "all" || filter === "" ? true : filter === "hide" ? it.decision === "hide" : it.reasons.includes(filter))
    .sort((a, b) =>
      Number(b.decision === "hide") - Number(a.decision === "hide") ||
      (b.pin_off_by_m ?? -1) - (a.pin_off_by_m ?? -1) ||
      (a.score ?? 0) - (b.score ?? 0));
  const left = items.filter((it) => !done[it.decision_id] || done[it.decision_id].state === "error").length;

  if (!items.length) return <p className="adm-empty">Nothing waiting. The nightly check settled every place on its own.</p>;

  return (
    <>
      <section className="adm-grid" aria-label="Queue size">
        <div className="adm-tile">
          <div className="adm-tile-label">Waiting</div>
          <div className="adm-tile-value">{left}</div>
          <div className="adm-tile-change">of {items.length} in this run</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Would hide</div>
          <div className="adm-tile-value">{items.filter((i) => i.decision === "hide").length}</div>
          <div className="adm-tile-change">&nbsp;</div>
        </div>
        <div className="adm-tile">
          <div className="adm-tile-label">Audit</div>
          <div className="adm-tile-value">{items.filter((i) => i.decision === "audit").length}</div>
          <div className="adm-tile-change">machine-published, check them</div>
        </div>
      </section>

      <nav className="adm-periods vr-filters" aria-label="Filter by reason">
        <a href="#" aria-current={filter === "all" ? "page" : undefined} onClick={(e) => { e.preventDefault(); setFilter("all"); }}>
          All ({items.length})
        </a>
        {counts.map(([r, n]) => (
          <a key={r} href="#" aria-current={filter === r ? "page" : undefined} onClick={(e) => { e.preventDefault(); setFilter(r); }}>
            {label(r)} ({n})
          </a>
        ))}
      </nav>
      {focus && filter === "" && <p className="adm-sub">Showing {focus} only.</p>}

      {shown.map((it) => (
        <Card key={it.decision_id} item={it} done={done[it.decision_id]} onDone={(d) => setDone((s) => ({ ...s, [it.decision_id]: d }))} />
      ))}
    </>
  );
}
