"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublicVenue } from "@/lib/venues-public";
import type { VenuePick, VenueSummary } from "@/lib/venue-summary";
import { roughPoint, venuesFor } from "@/lib/venues-client";
import { miles, placeLine, typeLabel } from "@/lib/venues-shared";
import { StoreIcon } from "@/components/VisitOrderIcons";

/**
 * "Where to find it" on a species page: the three nearest places whose own menu or shelf lists this agave,
 * the cities with the most places, and a link to Find it near you filtered to it. `summary` comes from the server,
 * so the counts, places and cities are in the page's HTML; the browser then swaps in the nearest places.
 * Hidden when the venue layer is off or no place lists the species. DRAFT copy, pending Siona's sign-off.
 */
export default function WhereToFind({ slug, name, summary }: { slug: string; name: string; summary: VenueSummary | null }) {
  const [nearest, setNearest] = useState<{ v: PublicVenue; d: number }[] | null>(null);

  useEffect(() => {
    if (!summary) return;
    let live = true;
    Promise.all([venuesFor(slug), roughPoint()]).then(([venues, point]) => {
      if (!live || !point || venues.length === 0) return;
      setNearest(venues.map((v) => ({ v, d: miles(point, v) })).sort((a, b) => a.d - b.d).slice(0, 3));
    });
    return () => { live = false; };
  }, [slug, summary]);

  if (!summary) return null;
  const { total, states, cities } = summary;
  const picks: { v: VenuePick; d: number | null }[] = nearest ?? summary.picks.map((v) => ({ v, d: null }));

  return (
    <section className="d-sec d-find" id="where-to-find" aria-labelledby="where-to-find-title">
      <p className="d-eyebrow"><StoreIcon size={14} /> Visit</p>
      <h2 id="where-to-find-title">
        Where to find <span className="notranslate" translate="no">{name}</span>
      </h2>
      <p className="sub">
        {total} {total === 1 ? "place lists" : "places list"} it on their own menu or shelf, in {states}{" "}
        {states === 1 ? "state" : "states"}{nearest ? ". The nearest to you:" : "."}
      </p>
      <ol>
        {picks.map(({ v, d }) => (
          <li key={v.slug}>
            <Link className="d-find-v" href={`/find?agave=${encodeURIComponent(slug)}&venue=${encodeURIComponent(v.slug)}`}>
              <b>{v.name}</b>
              <span>
                {typeLabel(v)} · {placeLine(v)}
                {d != null ? ` · ${d < 10 ? d.toFixed(1) : Math.round(d)} mi` : ""}
              </span>
            </Link>
          </li>
        ))}
      </ol>
      {cities.length > 1 ? (
        <p className="d-find-cities">
          <b>{cities[0].n > 1 ? "Cities with the most:" : "Cities:"}</b>{" "}
          {cities.map((c, i) => (
            <span key={c.key}>
              {i > 0 ? "; " : null}
              <Link href={`/find/${c.key}`}>{c.label}</Link> ({c.n})
            </span>
          ))}
          .
        </p>
      ) : null}
      <p className="d-maplink">
        <Link href={`/find?agave=${encodeURIComponent(slug)}`}>
          See every place that lists <span className="notranslate" translate="no">{name}</span>
        </Link>
      </p>
    </section>
  );
}
