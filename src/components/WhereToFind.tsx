"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublicVenue } from "@/lib/venues-public";

/**
 * "Where to find it" on a species page: the three nearest places whose own menu or shelf lists this agave,
 * and a link to Find it near you filtered to it. Shown only when the venue layer is switched on
 * (NEXT_PUBLIC_VENUES_LAYER=1) and at least one place lists the species. DRAFT copy, pending Siona's sign-off.
 */
type Point = { lat: number; lng: number };

function miles(a: Point, b: Point): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

export default function WhereToFind({ slug, name }: { slug: string; name: string }) {
  const on = process.env.NEXT_PUBLIC_VENUES_LAYER === "1";
  const [venues, setVenues] = useState<PublicVenue[] | null>(null);
  const [point, setPoint] = useState<Point | null>(null);

  useEffect(() => {
    if (!on) return;
    fetch(`/api/venues/public?species=${encodeURIComponent(slug)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { venues?: PublicVenue[] } | null) => setVenues(d?.venues ?? []))
      .catch(() => setVenues([]));
    fetch("/api/geo", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((g: { country?: string | null; point?: Point | null } | null) => { if (g?.country === "US" && g.point) setPoint(g.point); })
      .catch(() => {});
  }, [on, slug]);

  if (!on || !venues || venues.length === 0) return null;

  // Nearest three when we know roughly where the visitor is; otherwise three places in different states.
  let picks: { v: PublicVenue; d: number | null }[];
  if (point) {
    picks = venues.map((v) => ({ v, d: miles(point, v) })).sort((a, b) => (a.d ?? 0) - (b.d ?? 0)).slice(0, 3);
  } else {
    const seen = new Set<string | null>();
    picks = [];
    for (const v of venues) {
      if (seen.has(v.region)) continue;
      seen.add(v.region);
      picks.push({ v, d: null });
      if (picks.length === 3) break;
    }
  }
  const states = new Set(venues.map((v) => v.region)).size;

  return (
    <section className="d-sec d-find" aria-labelledby="where-to-find-title">
      <h2 id="where-to-find-title">
        Where to find <span className="notranslate" translate="no">{name}</span>
      </h2>
      <p className="sub">
        {venues.length} {venues.length === 1 ? "place lists" : "places list"} it on their own menu or shelf, in {states}{" "}
        {states === 1 ? "state" : "states"}{point ? ". The nearest to you:" : "."}
      </p>
      <ol>
        {picks.map(({ v, d }) => (
          <li key={v.slug}>
            <Link className="d-find-v" href={`/find?species=${encodeURIComponent(slug)}`}>
              <b>{v.name}</b>
              <span>
                {v.type === "store" ? "Shop" : v.type === "bar" ? "Bar" : "Restaurant"} · {[v.city, v.region].filter(Boolean).join(", ")}
                {d != null ? ` · ${d < 10 ? d.toFixed(1) : Math.round(d)} mi` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ol>
      <p className="d-maplink">
        <Link href={`/find?species=${encodeURIComponent(slug)}`}>
          See every place that lists <span className="notranslate" translate="no">{name}</span>
        </Link>
      </p>
    </section>
  );
}
