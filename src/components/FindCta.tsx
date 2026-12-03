"use client";

import { useEffect, useState } from "react";
import { roughPoint, venuesFor, venuesLayerOnClient } from "@/lib/venues-client";
import { miles } from "@/lib/venues-shared";
import { StoreIcon } from "@/components/VisitOrderIcons";

/**
 * The species page's second top button: jumps to "Where to find it" with a live count, near the visitor when we
 * know roughly where they are ("12 near you"), else in the US ("54 places"). Hidden when no place lists the
 * agave or the venue layer is off. DRAFT copy, pending Siona's sign-off.
 */
const NEAR_MI = 25;

export default function FindCta({ slug }: { slug: string }) {
  const on = venuesLayerOnClient();
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    if (!on) return;
    let live = true;
    Promise.all([venuesFor(slug), roughPoint()]).then(([vs, p]) => {
      if (!live || vs.length === 0) return;
      const near = p ? vs.filter((v) => miles(p, v) <= NEAR_MI).length : 0;
      setLabel(near > 0 ? `${near} near you` : `${vs.length} ${vs.length === 1 ? "place" : "places"}`);
    });
    return () => { live = false; };
  }, [on, slug]);

  if (!label) return null;
  return (
    <a className="d-cta d-cta-alt" href="#where-to-find" data-track-group="species-find">
      <StoreIcon size={18} /> Visit <span className="d-cta-n">{label}</span>
    </a>
  );
}
