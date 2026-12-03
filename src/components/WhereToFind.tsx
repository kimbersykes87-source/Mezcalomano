"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { PublicVenue } from "@/lib/venues-public";
import { allVenues, roughPoint, venuesLayerOnClient } from "@/lib/venues-client";
import { miles, placeLine, typeLabel, type Point } from "@/lib/venues-shared";
import { StoreIcon } from "@/components/VisitOrderIcons";

/**
 * "Where to find it" on a species page: the three nearest places whose own menu or shelf lists this agave,
 * and a link to Find it near you filtered to it. Shown only when the venue layer is switched on
 * (NEXT_PUBLIC_VENUES_LAYER=1) and at least one place lists the species. DRAFT copy, pending Siona's sign-off.
 */
export default function WhereToFind({ slug, name }: { slug: string; name: string }) {
  const on = venuesLayerOnClient();
  const [venues, setVenues] = useState<PublicVenue[] | null>(null);
  const [point, setPoint] = useState<Point | null>(null);

  useEffect(() => {
    if (!on) return;
    allVenues().then((all) => setVenues(all.filter((v) => v.species.includes(slug))));
    roughPoint().then(setPoint);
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
    <section className="d-sec d-find" id="where-to-find" aria-labelledby="where-to-find-title">
      <p className="d-eyebrow"><StoreIcon size={14} /> Visit</p>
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
      <p className="d-maplink">
        <Link href={`/find?agave=${encodeURIComponent(slug)}`}>
          See every place that lists <span className="notranslate" translate="no">{name}</span>
        </Link>
      </p>
    </section>
  );
}
