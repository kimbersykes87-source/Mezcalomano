"use client";

import { useState } from "react";
import type { SubmissionItem } from "@/lib/venues-admin";
import { isWebAddressName } from "@/lib/venue-name";

/**
 * Community adds (DECISIONS 2026-12-08): places sent by drinkers (/find/add) and by venues (/find/list-your-place).
 * One tap approves: the place goes live with "Submitted on [date]", or its agaves join the listed place it updates.
 */

type Done = { state: "approved" | "rejected" | "error"; note?: string };

async function send(body: object): Promise<{ ok: boolean; error?: string; slug?: string }> {
  try {
    const res = await fetch("/api/admin/venues/decide", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const json = await res.json().catch(() => null);
    if (res.status === 401) return { ok: false, error: "Please log in again." };
    const r = json?.results?.[0];
    return r?.ok ? { ok: true, slug: r.slug } : { ok: false, error: r?.error ?? json?.error ?? `HTTP ${res.status}` };
  } catch {
    return { ok: false, error: "Network error" };
  }
}

const agaveName = (k: string) => k.replace(/_/g, " ");
const dateOf = (iso: string) => new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

function Card({ item }: { item: SubmissionItem }) {
  const [done, setDone] = useState<Done | null>(null);
  const [mode, setMode] = useState<"none" | "reject" | "fix">("none");
  const [reason, setReason] = useState("");
  const [pin, setPin] = useState(item.lat != null && item.lng != null ? `${item.lat}, ${item.lng}` : "");
  const badName = isWebAddressName(item.name);
  const [name, setName] = useState(badName ? "" : item.name);
  const [address, setAddress] = useState(item.address ?? "");
  const [city, setCity] = useState(item.city ?? "");
  const [state, setState] = useState(item.state ?? "");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const needsFix = !item.updates && (item.lat == null || !item.city || !item.state || badName || (item.kind === "lead" && !item.address));

  const act = async (body: object, ok: Done) => {
    setBusy(true);
    setErr(null);
    const r = await send({ submission_id: item.id, ...body });
    setBusy(false);
    if (r.ok) {
      setMode("none");
      setDone(r.slug ? { ...ok, note: r.slug } : ok);
    } else {
      setErr(r.error ?? "Failed");
      if (/pin|city|name|address/.test(r.error ?? "")) setMode("fix");
    }
  };
  const approve = (extra: object = {}) => act({ action: "approve", ...extra }, { state: "approved" });
  const approveFixed = () => {
    const m = pin.match(/(-?\d+(?:\.\d+)?)\s*[, ]\s*(-?\d+(?:\.\d+)?)/);
    if (!m) return setErr("Paste the latitude and longitude, like 40.7128, -74.0060");
    if (!name.trim() || isWebAddressName(name)) return setErr("Type the place's real name, not its web address.");
    if (item.kind === "lead" && !address.trim()) return setErr("Add the street address.");
    if (!city.trim() || !/^[A-Z]{2}$/.test(state.trim())) return setErr("Add the city and the two letter state.");
    approve({ lat: Number(m[1]), lng: Number(m[2]), name: name.trim(), address: address.trim(), city: city.trim(), state: state.trim() });
  };
  const finished = done && done.state !== "error";
  const osm = item.lat != null && item.lng != null ? `https://www.openstreetmap.org/?mlat=${item.lat}&mlon=${item.lng}#map=18/${item.lat}/${item.lng}` : null;
  const search = item.address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${item.name} ${item.address}`)}` : null;

  return (
    <article className={`adm-section vr-card${finished ? " vr-done" : ""}`} id={`sub-${item.id}`}>
      <div className="vr-head">
        <div>
          <h2>{item.name}</h2>
          <p className="adm-sub">
            {[item.city, item.state].filter(Boolean).join(", ") || "city not found"} · {item.type === "store" ? "shop" : item.type ?? "type?"} · sent{" "}
            {dateOf(item.created_at)}
          </p>
        </div>
        <div className="vr-score">
          {item.kind === "venue" ? "From the venue" : item.kind === "lead" ? "Found by lead check" : "Drinker spot"}
          <span>{item.updates ? `updates ${item.updates.name}` : "new place"}</span>
        </div>
      </div>

      <p className="vr-agaves"><strong>Agaves they saw:</strong> {item.agaves.map(agaveName).join(", ")}</p>
      {item.photo_url ? (
        <a href={item.photo_url} target="_blank" rel="noreferrer" className="vr-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.photo_url} alt={`Photo sent for ${item.name}`} style={{ maxWidth: "100%", maxHeight: 420, borderRadius: 8, display: "block", margin: "8px 0" }} />
        </a>
      ) : item.kind === "lead" ? null : <p className="adm-sub">No photo.</p>}
      {item.message ? <p className="adm-sub">“{item.message}”</p> : null}
      {item.address ? <p className="adm-sub">{item.address}</p> : null}
      {item.kind === "venue" ? <p className="adm-sub">{item.role ? `${item.role}, ` : ""}{item.email} (not verified: reply from hola@ if in doubt)</p> : item.email ? <p className="adm-sub">Contact: {item.email}</p> : null}

      <p className="vr-links">
        {item.menu_url && <a href={item.menu_url} target="_blank" rel="noreferrer">Their menu or shop</a>}
        {item.website && <a href={item.website} target="_blank" rel="noreferrer">Their website</a>}
        {search && <a href={search} target="_blank" rel="noreferrer">Look it up</a>}
        {osm && <a href={osm} target="_blank" rel="noreferrer">Pin on the map</a>}
        {item.updates && <a href={`https://mezcalomano.com/find/${item.updates.slug}?preview=venues`} target="_blank" rel="noreferrer">Listed place</a>}
      </p>

      {item.maybe_same.length > 0 && !finished ? (
        <div className="adm-sub">
          <strong>Maybe already listed:</strong>{" "}
          {item.maybe_same.map((m) => (
            <span key={m.slug}>
              {m.name}{m.city ? ` (${m.city})` : ""}{" "}
              <button className="adm-btn" disabled={busy} onClick={() => approve({ merge_into: m.slug })}>Add the agaves to it</button>{" "}
            </span>
          ))}
        </div>
      ) : null}

      {done && done.state === "approved" && <p className="adm-ok">Approved: live on the site{done.note ? ` as /find/${done.note}` : ""}</p>}
      {done && done.state === "rejected" && <p className="adm-ok">Rejected: {done.note}</p>}
      {err && <p className="adm-err">{err}</p>}

      {!finished && (
        <div className="vr-actions">
          <button className="adm-btn adm-btn-primary" disabled={busy} onClick={() => (needsFix ? setMode("fix") : approve())}>
            {needsFix ? "Approve (add details first)" : "Approve"}
          </button>
          <button className="adm-btn" disabled={busy} onClick={() => setMode(mode === "reject" ? "none" : "reject")}>Reject</button>
          {!item.updates && <button className="adm-btn" disabled={busy} onClick={() => setMode(mode === "fix" ? "none" : "fix")}>Fix details</button>}
        </div>
      )}

      {mode === "reject" && !finished && (
        <form className="vr-form" onSubmit={(e) => {
          e.preventDefault();
          const r = reason.trim();
          if (!r) return setErr("Say why, for the record.");
          act({ action: "reject", reason: r }, { state: "rejected", note: r });
        }}>
          <label>Reason<input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Not mezcal, closed, spam, photo does not show it..." maxLength={300} /></label>
          <button className="adm-btn" disabled={busy}>Save reject</button>
        </form>
      )}

      {mode === "fix" && !finished && (
        <form className="vr-form" onSubmit={(e) => { e.preventDefault(); approveFixed(); }}>
          <label>Latitude, longitude (right click the spot on a map and copy)<input value={pin} onChange={(e) => setPin(e.target.value)} inputMode="decimal" /></label>
          <label>Name<input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} /></label>
          <label>Street address<input value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} /></label>
          <label>City<input value={city} onChange={(e) => setCity(e.target.value)} /></label>
          <label>State (two letters)<input value={state} onChange={(e) => setState(e.target.value.toUpperCase().slice(0, 2))} /></label>
          <button className="adm-btn adm-btn-primary" disabled={busy}>Save and approve</button>
        </form>
      )}
    </article>
  );
}

export default function SubmissionList({ items }: { items: SubmissionItem[] }) {
  return (
    <section id="submissions" aria-label="Community adds">
      <h2 className="adm-live-title" style={{ fontSize: "1.3rem", marginTop: 8 }}>Community adds ({items.length})</h2>
      <p className="adm-sub">
        Places sent by drinkers and by venues. Approve puts the place live with &quot;Submitted on [date]&quot; (or adds the agaves to
        the place it updates). Nothing here publishes without a tap.
      </p>
      {items.length ? items.map((it) => <Card key={it.id} item={it} />) : <p className="adm-empty">No adds waiting.</p>}
    </section>
  );
}
