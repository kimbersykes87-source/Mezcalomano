"use client";

import { useEffect, useState } from "react";
import { roughGeo, venuesFor, venuesLayerOnClient } from "@/lib/venues-client";
import { STATE_NAMES } from "@/lib/venues-shared";
import { StoreIcon } from "@/components/VisitOrderIcons";

/**
 * The species page's Visit button: jumps to "Where to find it" with the same count as the Visit badge on the
 * directory card, places in the visitor's own state ("57 in California"), or in the US when the state is
 * unknown or has none. Hidden when no place lists the agave or the venue layer is off.
 * DRAFT copy, pending Siona's sign-off.
 */
export default function FindCta({ slug }: { slug: string }) {
  const on = venuesLayerOnClient();
  const [count, setCount] = useState<{ n: number; where: string } | null>(null);

  useEffect(() => {
    if (!on) return;
    let live = true;
    Promise.all([venuesFor(slug), roughGeo()]).then(([vs, g]) => {
      if (!live || vs.length === 0) return;
      const inState = g.region ? vs.filter((v) => v.region === g.region).length : 0;
      setCount(inState > 0 && g.region ? { n: inState, where: `in ${STATE_NAMES[g.region] ?? g.region}` } : { n: vs.length, where: "in the US" });
    });
    return () => { live = false; };
  }, [on, slug]);

  if (!count) return null;
  return (
    <a className="d-cta d-cta-alt" href="#where-to-find" data-track-group="species-find">
      <StoreIcon size={18} /> Visit <b className="d-cta-n">{count.n}</b> <span className="d-cta-w">{count.where}</span>
    </a>
  );
}
