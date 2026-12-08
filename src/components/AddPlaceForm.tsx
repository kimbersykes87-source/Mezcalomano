"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

/**
 * Community adds for Find it near you (DECISIONS 2026-12-08). One form, two voices:
 *   - "drinker" (/find/add): you spotted a good agave list. Email optional.
 *   - "venue" (/find/list-your-place): you run the place. Email required; menu link or photo required.
 * Sends multipart form data to /api/venues/submit. Nothing publishes until Kimber approves it on the review page.
 * All visible copy is DRAFT, pending Siona's sign-off.
 */

export type AgaveOption = { slug: string; name: string };
type Kind = "drinker" | "venue";
type PlaceType = "bar" | "restaurant" | "store";

const TYPE_LABEL: Record<PlaceType, string> = { bar: "Bar", restaurant: "Restaurant", store: "Shop" };

/** Shrink a phone photo to at most 1600 px on the long side, as a JPEG, so it uploads fast and stays under 5 MB. */
async function shrink(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((ok) => canvas.toBlob(ok, "image/jpeg", 0.82));
    return blob ?? file;
  } catch {
    return file;
  }
}

function useTurnstile(id: string) {
  const ref = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState("");
  const siteKey = (process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY ?? "").trim();
  useEffect(() => {
    if (!siteKey || !ref.current) return;
    let cancelled = false;
    const render = () => {
      if (cancelled || !window.turnstile || !ref.current || widget.current) return;
      ref.current.innerHTML = "";
      widget.current = window.turnstile.render(ref.current, {
        sitekey: siteKey, theme: "dark", callback: setToken, "expired-callback": () => setToken(""), "error-callback": () => setToken(""),
      });
    };
    let script = document.querySelector<HTMLScriptElement>(`script[data-turnstile="${id}"]`);
    if (!script) {
      script = document.createElement("script");
      script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
      script.async = true;
      script.dataset.turnstile = id;
      document.head.appendChild(script);
    }
    if (window.turnstile) render();
    else script.addEventListener("load", render);
    const s = script;
    return () => {
      cancelled = true;
      s.removeEventListener("load", render);
      if (widget.current && window.turnstile?.remove) window.turnstile.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey, id]);
  const reset = () => { setToken(""); if (widget.current && window.turnstile) window.turnstile.reset(widget.current); };
  return { ref, token, reset };
}

export default function AddPlaceForm({ kind, agaves, venue }: { kind: Kind; agaves: AgaveOption[]; venue?: { slug: string; name: string; address: string | null; type: PlaceType } | null }) {
  const { ref: turnstileRef, token: turnstileToken, reset: resetTurnstile } = useTurnstile(`add-${kind}`);
  const [type, setType] = useState<PlaceType | null>(venue?.type ?? null);
  const [picked, setPicked] = useState<string[]>([]);
  const [filter, setFilter] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [sending, setSending] = useState(false);
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview); }, [preview]);

  const toggle = (slug: string) => setPicked((p) => (p.includes(slug) ? p.filter((s) => s !== slug) : [...p, slug]));
  const q = filter.trim().toLowerCase();
  const shown = q ? agaves.filter((a) => a.name.toLowerCase().includes(q) || picked.includes(a.slug)) : agaves;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError("");
    const form = e.currentTarget;
    const data = new FormData(form);
    const name = String(data.get("name") ?? "").trim();
    const email = String(data.get("email") ?? "").trim();
    if (!name || !String(data.get("address") ?? "").trim()) return setError("Please add the place's name and address.");
    if (!type) return setError("Is it a bar, a restaurant or a shop?");
    if (picked.length < 2) return setError("Tick at least two agaves you saw (espadín doesn't count here).");
    if (kind === "venue" && !email) return setError("Please add your email so we can confirm the listing with you.");
    if (kind === "venue" && !photo && !String(data.get("menu_url") ?? "").trim()) return setError("Add a link to your menu or shop, or a photo of it.");
    if ((kind === "venue" || email) && data.get("consent") !== "yes") return setError("Please tick the box so we can contact you about this place.");
    const token = turnstileToken || (form.querySelector<HTMLInputElement>('input[name="cf-turnstile-response"]')?.value ?? "");
    if (!token) return setError("Please complete the verification check.");

    data.set("kind", kind);
    data.set("type", type);
    data.delete("agaves");
    for (const a of picked) data.append("agaves", a);
    data.delete("photo");
    if (photo) data.set("photo", await shrink(photo), "photo.jpg");
    if (venue) data.set("venue", venue.slug);
    data.set("token", token);

    setSending(true);
    try {
      const res = await fetch("/api/venues/submit", { method: "POST", body: data });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (res.ok && json?.ok) {
        setSent(name);
        window.scrollTo({ top: 0, behavior: "smooth" });
        return;
      }
      setError(json?.error || "Something went wrong. Please try again.");
      resetTurnstile();
    } catch {
      setError("Network error. Please try again.");
      resetTurnstile();
    } finally {
      setSending(false);
    }
  }

  if (sent) {
    return (
      <div className="form-success is-visible" role="status">
        {kind === "venue" ? (
          <p>Thanks. We&apos;ll check {sent} and put it on the map, usually within a few days. If we have a question, we&apos;ll email you.</p>
        ) : (
          <p>Thanks. You just helped the next person find a good agave list. We check every place before it goes on the map.</p>
        )}
        <p><Link href="/find">Back to the map</Link>{kind === "drinker" ? <> · <button type="button" className="f-linkbtn" onClick={() => { setSent(null); setPicked([]); setPhoto(null); setPreview(null); setType(null); }}>Add another place</button></> : null}</p>
      </div>
    );
  }

  return (
    <form className="contact-form ap-form" onSubmit={submit} noValidate>
      <div className={`form-error-inline ${error ? "is-visible" : ""}`} role="alert">{error}</div>

      {venue ? (
        <p className="ap-note">Updating <strong>{venue.name}</strong>{venue.address ? `, ${venue.address}` : ""}.</p>
      ) : null}

      <div className="form-group">
        <label htmlFor="ap-name" className="form-label">{kind === "venue" ? "Your bar, restaurant or shop" : "Name of the place"}</label>
        <input id="ap-name" name="name" className="form-input" maxLength={200} required disabled={sending} defaultValue={venue?.name ?? ""} placeholder="As it appears on the sign" />
      </div>
      <div className="form-group">
        <label htmlFor="ap-address" className="form-label">Address</label>
        <input id="ap-address" name="address" className="form-input" maxLength={300} required disabled={sending} defaultValue={venue?.address ?? ""} placeholder="Street, city, state" autoComplete="street-address" />
      </div>

      <fieldset className="form-group ap-fieldset">
        <legend className="form-label">What kind of place?</legend>
        <div className="ap-chips">
          {(Object.keys(TYPE_LABEL) as PlaceType[]).map((t) => (
            <button key={t} type="button" className={`ap-chip${type === t ? " on" : ""}`} aria-pressed={type === t} onClick={() => setType(t)} disabled={sending}>{TYPE_LABEL[t]}</button>
          ))}
        </div>
      </fieldset>

      <fieldset className="form-group ap-fieldset">
        <legend className="form-label">{kind === "venue" ? "Agaves you pour or sell" : "Agaves you saw"} <span className="ap-count">{picked.length ? `${picked.length} ticked` : "tick two or more"}</span></legend>
        <p className="ap-hint">Not espadín. Look for names like tobalá, tepextate or cuishe on the menu or the label.</p>
        <input className="form-input ap-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Type to find an agave" aria-label="Find an agave" disabled={sending} />
        <div className="ap-chips">
          {shown.map((a) => (
            <button key={a.slug} type="button" className={`ap-chip${picked.includes(a.slug) ? " on" : ""}`} aria-pressed={picked.includes(a.slug)} onClick={() => toggle(a.slug)} disabled={sending}>{a.name}</button>
          ))}
        </div>
      </fieldset>

      <div className="form-group">
        <label htmlFor="ap-photo" className="form-label">{kind === "venue" ? "Photo of your menu or shelf" : "Snap the menu or shelf (optional, but it helps)"}</label>
        <input id="ap-photo" type="file" accept="image/*" className="ap-file" disabled={sending}
          onChange={(e) => { const f = e.target.files?.[0] ?? null; setPhoto(f); setPreview(f ? URL.createObjectURL(f) : null); }} />
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {preview ? <img src={preview} alt="Your photo" className="ap-preview" /> : null}
      </div>

      <div className="form-group">
        <label htmlFor="ap-menu" className="form-label">{kind === "venue" ? "Link to your menu or online shop" : "Link to their menu (optional)"}</label>
        <input id="ap-menu" name="menu_url" className="form-input" maxLength={500} disabled={sending} placeholder="https://" inputMode="url" />
      </div>
      <div className="form-group">
        <label htmlFor="ap-website" className="form-label">Website (optional)</label>
        <input id="ap-website" name="website" className="form-input" maxLength={300} disabled={sending} placeholder="https://" inputMode="url" />
      </div>

      {kind === "venue" ? (
        <div className="form-group">
          <label htmlFor="ap-role" className="form-label">Your role</label>
          <input id="ap-role" name="role" className="form-input" maxLength={100} disabled={sending} placeholder="Owner, bar manager, buyer..." />
        </div>
      ) : null}
      <div className="form-group">
        <label htmlFor="ap-email" className="form-label">{kind === "venue" ? "Email" : "Your email (optional)"}</label>
        <input id="ap-email" name="email" type="email" className="form-input" maxLength={200} disabled={sending} placeholder="you@example.com" autoComplete="email" />
      </div>
      <div className="form-group">
        <label htmlFor="ap-message" className="form-label">Anything else? (optional)</label>
        <textarea id="ap-message" name="message" className="form-textarea" maxLength={2000} disabled={sending} placeholder={kind === "venue" ? "Tastings, flights, anything that helps people find you" : "A favorite pour, who to ask for, best night to go"} />
      </div>

      <label className="ap-consent">
        <input type="checkbox" name="consent" value="yes" disabled={sending} />
        <span>{kind === "venue" ? "You can email me about this listing." : "If I gave my email, you can contact me about this place."}</span>
      </label>
      <input type="text" name="company" tabIndex={-1} autoComplete="off" aria-hidden="true" className="ap-hp" />

      <div className="turnstile-container"><div ref={turnstileRef} /></div>
      <button type="submit" className="btn btn-submit" disabled={sending} aria-busy={sending}>
        {sending ? "Sending…" : kind === "venue" ? "Send for the map" : "Add this place"}
      </button>
      <p className="ap-small">We check every place by hand before it goes on the map. Photos are only seen by us.</p>
    </form>
  );
}
