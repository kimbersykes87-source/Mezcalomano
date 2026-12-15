import Link from "next/link";
import type { Metadata } from "next";
import AgaveImage from "@/components/AgaveImage";
import JsonLd from "@/components/JsonLd";
import { fetchAllSpecies } from "@/lib/species-list-server";
import { resolveMatrixImagePathForCommonName } from "@/lib/matrix-card-urls-server";
import { parseStates, toAgaveCard, type AgaveCard } from "@/lib/agave-cards";
import { cardImageAlt } from "@/lib/species-meta";
import { DISCOVERY_DECK_PRODUCT_URL, SITE_URL } from "@/lib/site-seo";
import type { Species } from "@/types/species";

/**
 * Types of agave hub (Critical Path row 127): every directory agave on one page, grouped by how it is
 * sourced, by size and by state. Not in the nav; listed in the sitemap and linked from /directory.
 * All groups come from the species table, so the page follows the sheet with no copy to update.
 * DRAFT copy, pending Siona's sign-off. No flavor claims on this page (Siona, 2026-12-14).
 */

/** Same refresh as /directory, so a seed shows here within about a minute. */
export const revalidate = 60;

const TITLE = "Types of Agave for Mezcal";
const DESCRIPTION =
  "All 40 agaves in our mezcal directory on one page, grouped by how they are sourced, how big they grow and the Mexican states where they grow.";

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: "/types-of-agave" },
  openGraph: {
    title: `${TITLE} | Mezcalómano`,
    description: DESCRIPTION,
    url: "/types-of-agave",
  },
};

/** Sourcing groups in the sheet's management_category, from farmed to wild at risk. */
const SOURCING: { key: string; id: string; heading: string; note: string }[] = [
  {
    key: "cultivated_workhorse",
    id: "cultivated",
    heading: "Cultivated",
    note: "Grown as a crop. Espadín, the most common agave for mezcal, is one of them.",
  },
  {
    key: "managed_wild",
    id: "wild-and-semi-managed",
    heading: "Wild and semi managed",
    note: "Wild agaves that people also tend or plant.",
  },
  {
    key: "wild_stable",
    id: "mostly-wild",
    heading: "Mostly wild",
    note: "Gathered from the wild, and not flagged as at risk in our data.",
  },
  {
    key: "wild_at_risk",
    id: "wild-and-at-risk",
    heading: "Wild and at risk",
    note: "Wild agaves our data flags as at risk.",
  },
];

const SIZES: { key: string; heading: string }[] = [
  { key: "small", heading: "Small" },
  { key: "medium", heading: "Medium" },
  { key: "large", heading: "Large" },
  { key: "very_large", heading: "Very large" },
];

type Entry = { species: Species; card: AgaveCard };

function norm(v: string | null | undefined): string {
  return (v ?? "").trim().toLowerCase();
}

/** "2.5-4.5 ft" becomes "2.5 to 4.5 ft", so no dash shows on the page. */
function heightText(s: Species): string | null {
  const ft = (s.size_height_feet ?? "").trim();
  return ft ? ft.replace(/\s*[-–]\s*/g, " to ") : null;
}

/** IUCN Red List category as the species pages show it; "Not evaluated" means no IUCN assessment. */
function iucnText(s: Species): string | null {
  const v = (s.conservation_status ?? "").trim();
  if (!v) return null;
  return /^not evaluated$/i.test(v) ? "IUCN: not assessed" : `IUCN: ${v}`;
}

function AgaveGrid({ entries }: { entries: Entry[] }) {
  return (
    <ul className="l-grid">
      {entries.map(({ species, card }) => (
        <li key={card.slug}>
          <Link className="l-card" href={`/directory/${card.slug}`}>
            <div className="im">
              <AgaveImage src={card.img} alt={cardImageAlt(card.name, card.sci)} />
            </div>
            <div className="tx">
              <h3 className="notranslate" translate="no">
                {card.name}
              </h3>
              <p>{card.sci}</p>
              {heightText(species) ? <p className="t-size">{heightText(species)} tall</p> : null}
              {iucnText(species) ? <p className="t-iucn">{iucnText(species)}</p> : null}
            </div>
          </Link>
        </li>
      ))}
    </ul>
  );
}

function NameLinks({ entries }: { entries: Entry[] }) {
  return (
    <ul className="o-chips t-links">
      {entries.map(({ card }) => (
        <li key={card.slug}>
          <Link href={`/directory/${card.slug}`} className="notranslate" translate="no">
            {card.name}
          </Link>
        </li>
      ))}
    </ul>
  );
}

export default async function TypesOfAgavePage() {
  const species = await fetchAllSpecies();
  const entries: Entry[] = species.map((s) => ({
    species: s,
    card: toAgaveCard(s, resolveMatrixImagePathForCommonName(s.common_name)),
  }));
  const total = entries.length;

  const sourcing = SOURCING.map((g) => ({
    ...g,
    entries: entries.filter((e) => norm(e.species.management_category) === g.key),
  })).filter((g) => g.entries.length > 0);

  const sizes = SIZES.map((g) => ({
    ...g,
    entries: entries.filter((e) => norm(e.species.size_category) === g.key),
  })).filter((g) => g.entries.length > 0);

  const byState = new Map<string, Entry[]>();
  for (const e of entries) {
    for (const st of parseStates(e.species.states)) {
      byState.set(st, [...(byState.get(st) ?? []), e]);
    }
  }
  const states = [...byState.entries()].sort((a, b) => a[0].localeCompare(b[0], "es"));

  const pageUrl = `${SITE_URL}/types-of-agave`;
  const breadcrumbLd = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: [
      { "@type": "ListItem", position: 1, name: "Home", item: `${SITE_URL}/` },
      { "@type": "ListItem", position: 2, name: "Directory", item: `${SITE_URL}/directory` },
      { "@type": "ListItem", position: 3, name: "Types of agave", item: pageUrl },
    ],
  };
  const collectionLd = {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: TITLE,
    description: DESCRIPTION,
    url: pageUrl,
    isPartOf: { "@type": "WebSite", name: "Mezcalómano", url: `${SITE_URL}/` },
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: total,
      itemListElement: entries.map((e, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: `${e.card.name} (${e.card.sci})`,
        url: `${SITE_URL}/directory/${e.card.slug}`,
      })),
    },
  };

  return (
    <article>
      {total > 0 ? (
        <>
          <JsonLd data={breadcrumbLd} />
          <JsonLd data={collectionLd} />
        </>
      ) : null}

      <section className="o-hero">
        <div className="s-wrap">
          <p className="s-eyebrow">
            <Link href="/directory">The agave directory</Link>
          </p>
          <h1>{TITLE}</h1>
          <p className="sub">
            Mezcal can be made from any agave. Our directory covers {total > 0 ? total : 40} of them, from
            farmed Espadín to small wild agaves at risk like Tobalá. Here they are grouped three ways: how they
            are sourced, how big they grow and where in Mexico they grow. Tap any agave to read its card.
          </p>
          <ul className="t-jump" aria-label="On this page">
            <li><a href="#by-sourcing">By sourcing</a></li>
            <li><a href="#by-size">By size</a></li>
            <li><a href="#by-state">By state</a></li>
          </ul>
        </div>
      </section>

      {total === 0 ? (
        <section className="o-sec">
          <div className="s-wrap">
            <h2>Loading the agaves</h2>
            <div>
              <p>
                We could not load the list just now. See all of them in the{" "}
                <Link href="/directory">agave directory</Link>.
              </p>
            </div>
          </div>
        </section>
      ) : (
        <>
          <section className="o-sec t-intro" id="by-sourcing" aria-labelledby="by-sourcing-title">
            <div className="s-wrap">
              <h2 id="by-sourcing-title">By sourcing</h2>
              <div>
                <p>
                  Most mezcal comes from one cultivated agave, Espadín. The rest of the list runs from farmed
                  giants to wild plants that can take many years to mature. These groups follow how our data says each
                  agave is usually sourced. A single bottle can still come from a planted field or a wild slope.
                </p>
                <h3 className="t-how">How we group these</h3>
                <p>
                  The sourcing groups are our own shorthand, built from producer and botanical sources, not an
                  official classification. Conservation status is separate: each card shows the agave&apos;s{" "}
                  <a href="https://www.iucnredlist.org/" target="_blank" rel="noopener noreferrer">IUCN Red List</a>{" "}
                  category, where one exists. So an agave can be widely tended and still listed as Vulnerable. Heights
                  and states come from the same checked data as our agave pages. See our{" "}
                  <Link href="/sources">sources</Link> for where it all comes from, and tell us if we got one wrong.
                </p>
              </div>
            </div>
          </section>

          {sourcing.map((g) => (
            <section key={g.id} className="l-sec t-group" id={g.id} aria-labelledby={`${g.id}-title`}>
              <div className="s-wrap">
                <div className="l-head">
                  <div>
                    <h2 id={`${g.id}-title`}>{g.heading}</h2>
                    <p>{g.note}</p>
                  </div>
                  <span className="l-count">
                    {g.entries.length} {g.entries.length === 1 ? "agave" : "agaves"}
                  </span>
                </div>
                <AgaveGrid entries={g.entries} />
              </div>
            </section>
          ))}

          <section className="o-sec" id="by-size" aria-labelledby="by-size-title">
            <div className="s-wrap">
              <h2 id="by-size-title">By size</h2>
              <div>
                <p>
                  Size is the height of a mature plant. Small agaves stay under about 2.5 ft. The very large
                  ones can stand taller than a person.
                </p>
                {sizes.map((g) => (
                  <div key={g.key} className="t-list">
                    <h3>
                      {g.heading} <span>({g.entries.length})</span>
                    </h3>
                    <NameLinks entries={g.entries} />
                  </div>
                ))}
              </div>
            </div>
          </section>

          <section className="o-sec" id="by-state" aria-labelledby="by-state-title">
            <div className="s-wrap">
              <h2 id="by-state-title">By state</h2>
              <div>
                <p>
                  Where each agave grows, by Mexican state. Oaxaca has the longest list, but agaves for mezcal
                  grow from Sonora to Yucatán. See them on the <Link href="/map">agave map</Link>.
                </p>
                {states.map(([state, list]) => (
                  <div key={state} className="t-list">
                    <h3>
                      {state} <span>({list.length})</span>
                    </h3>
                    <NameLinks entries={list} />
                  </div>
                ))}
              </div>
            </div>
          </section>
        </>
      )}

      <section className="o-sec" aria-labelledby="types-more-title">
        <div className="s-wrap">
          <h2 id="types-more-title">Keep going</h2>
          <div>
            <p>
              Search and filter all of them in the <Link href="/directory">agave directory</Link>, or read{" "}
              <Link href="/small-pours/types-of-agave">Types of Agave Used for Mezcal</Link> in Small Pours for the
              same list as tables, with each agave&apos;s species and size.
            </p>
            <p>
              Every agave here has a card in our{" "}
              <a href={DISCOVERY_DECK_PRODUCT_URL}>Discovery Deck</a>, a deck of playing cards that introduces 40
              kinds of mezcal and the agaves behind them.
            </p>
          </div>
        </div>
      </section>
    </article>
  );
}
