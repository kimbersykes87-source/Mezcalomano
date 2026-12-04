"use client";

import { useEffect, useState } from "react";
import { readSaved, writeSaved } from "@/lib/venues-shared";

/** Share and Save on a place page, the same as in the map's place view. Saved places stay in this browser. */
export default function PlaceActions({ slug, name, line }: { slug: string; name: string; line: string }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setSaved(readSaved().includes(slug)), 0);
    return () => clearTimeout(t);
  }, [slug]);

  function toggle() {
    const cur = readSaved();
    const next = cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug];
    writeSaved(next);
    setSaved(next.includes(slug));
  }
  async function share() {
    const url = window.location.href.split("#")[0];
    try {
      if (navigator.share) { await navigator.share({ title: name, text: `${name}, ${line}`, url }); return; }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch { /* closed or refused */ }
  }

  return (
    <>
      <button type="button" onClick={share}>{copied ? "Link copied" : "Share"}</button>
      <button type="button" className={saved ? "on" : ""} aria-pressed={saved} onClick={toggle}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill={saved ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
        {saved ? "Saved" : "Save"}
      </button>
    </>
  );
}
