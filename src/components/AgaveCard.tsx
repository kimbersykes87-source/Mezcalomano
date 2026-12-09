"use client";

import { useState } from "react";
import Link from "next/link";
import { RARE_MAX, type AgaveInfo } from "@/lib/venues-shared";

/** The deck's flavor compass: three words in this order. */
const SLOTS = ["Smoke", "Agave", "Fermentation"];

function Arrow() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  );
}

/**
 * The pop-up card for one agave, on the map and on the place pages. Someone using the map is choosing where to
 * drink, so it leads with how the agave tastes (the deck's flavor compass), with the plant one tap away in the
 * directory. DRAFT copy, pending Siona's sign-off.
 */
export function AgaveCard({ slug, info, count, onClose, primary }: {
  slug: string;
  info: Record<string, AgaveInfo>;
  /** How many places list it, or null to leave the line out. */
  count: number | null;
  onClose: () => void;
  /** The main button: on the map "Show only X", on a place page a link to the map filtered to it. */
  primary?: { label: string; onClick?: () => void; href?: string };
}) {
  const a = info[slug];
  const name = a?.name ?? slug.replace(/_/g, " ");
  const taste = a?.taste ?? [];
  return (
    <div className="f-agave f-acard" role="dialog" aria-label={name} onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="f-agave-in">
        <div className="f-agave-head">
          <b>{name}</b>
          <button type="button" onClick={onClose} aria-label="Close">×</button>
        </div>
        <div className="f-acard-body">
          {/* eslint-disable-next-line @next/next/no-img-element -- one deck card */}
          {a?.img ? <img src={a.img} alt="" /> : null}
          <div>
            {a?.nickname ? <p className="f-anick">{a.nickname}</p> : null}
            {taste.length ? (
              <>
                <p className="f-ataste-h">How it tastes</p>
                <ul className="f-ataste">
                  {taste.map((w, i) => <li key={`${w}-${i}`}>{taste.length === 3 ? <b>{SLOTS[i]}</b> : null}{w}</li>)}
                </ul>
                <p className="f-anote">Taste is personal. Bottles vary by maker.</p>
              </>
            ) : <p className="f-anote">A group of related agaves, so the taste varies by plant and maker.</p>}
            {count != null ? (
              <p className="f-acount">{count <= RARE_MAX ? "Only " : "At "}<b>{count}</b> {count === 1 ? "place" : "places"} in the US</p>
            ) : null}
          </div>
        </div>
        <div className="f-acard-actions">
          {primary?.href ? <Link className="f-directions" href={primary.href}>{primary.label}</Link>
            : primary ? <button type="button" className="f-directions" onClick={primary.onClick}>{primary.label}</button> : null}
          {a?.page ? <Link className="f-acard-read" href={`/directory/${slug}`}>About this agave <Arrow /></Link> : null}
        </div>
      </div>
    </div>
  );
}

/** Agave chips on a place or city page: each opens the agave card, like on the map. */
export function AgaveChips({ species, info, counts, preview, showCounts }: {
  species: string[];
  info: Record<string, AgaveInfo>;
  counts: Record<string, number>;
  preview: boolean;
  /** City pages show how many places there list each agave. */
  showCounts?: Record<string, number>;
}) {
  const [open, setOpen] = useState<string | null>(null);
  const nameOf = (s: string) => info[s]?.name ?? s.replace(/_/g, " ");
  return (
    <>
      <ul className="f-species">
        {species.map((s) => (
          <li key={s}>
            <button type="button" className="f-sp" aria-haspopup="dialog" onClick={() => setOpen(s)}>
              {nameOf(s)}{showCounts ? <> <b className="f-spn">{showCounts[s]}</b></> : null}
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <AgaveCard slug={open} info={info} count={counts[open] ?? 0} onClose={() => setOpen(null)}
          primary={{ label: `Find more ${nameOf(open)}`, href: `/find?agave=${encodeURIComponent(open)}${preview ? "&preview=venues" : ""}` }} />
      ) : null}
    </>
  );
}
