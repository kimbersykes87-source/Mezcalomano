"use client";

import { useEffect, useState } from "react";
import { roughGeo, venuesFor } from "@/lib/venues-client";
import { STATE_NAMES } from "@/lib/venues-shared";
import { StoreIcon } from "@/components/VisitOrderIcons";

/**
 * The species page's Visit button: jumps to "Where to find it" with the same count as the Visit badge on the
 * directory card, places in the visitor's own state ("57 in California"), or in the US when the state is
 * unknown or has none. The US count (`total`) comes from the server, so it is in the page's HTML; the state count
 * replaces it in the browser. Hidden when no place lists the agave or the venue layer is off (total 0).
 * DRAFT copy, pending Siona's sign-off.
 */
export default function FindCta({ slug, total }: { slug: string; total: number }) {
  const [count, setCount] = useState({ n: total, where: "in the US" });

  useEffect(() => {
    if (total === 0) return;
    let live = true;
    Promise.all([venuesFor(slug), roughGeo()]).then(([vs, g]) => {
      if (!live || vs.length === 0) return;
      const inState = g.region ? vs.filter((v) => v.region === g.region).length : 0;
      if (inState > 0 && g.region) setCount({ n: inState, where: `in ${STATE_NAMES[g.region] ?? g.region}` });
    });
    return () => { live = false; };
  }, [slug, total]);

  if (total === 0) return null;
  return (
    <a className="d-cta d-cta-alt" href="#where-to-find" data-track-group="species-find">
      <StoreIcon size={18} /> Visit <b className="d-cta-n">{count.n}</b> <span className="d-cta-w">{count.where}</span>
    </a>
  );
}
