import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { venuesLayerOn } from "@/lib/venues-public";
import Link from "next/link";
import { agaveInfo } from "@/lib/agave-info-server";
import { citiesByState } from "@/lib/venue-summary";
import FindClient from "./FindClient";

// DRAFT title and description, pending Siona's sign-off.
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Find It Near You: Bars and Shops Pouring Agaves Beyond Espadín",
    description:
      "Bars, restaurants and shops in the US whose menus or shelves list agaves other than espadín, from tobalá to tepextate. Each one checked against its own website.",
    alternates: { canonical: "/find" },
    // Kept out of search engines until the switch is on.
    robots: venuesLayerOn() ? undefined : { index: false, follow: false },
  };
}

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function FindPage({ searchParams }: PageProps) {
  const params = await searchParams;
  const preview = params.preview === "venues";
  // Behind the NEXT_PUBLIC_VENUES_LAYER switch: until it is on, only /find?preview=venues opens the page.
  if (!venuesLayerOn() && !preview) notFound();

  // Each agave's deck name, card image and tasting words, for the agave picker and the agave card on the map.
  const [info, states] = await Promise.all([agaveInfo(), citiesByState()]);
  const raw = params.agave ?? params.species;
  const initialSpecies = typeof raw === "string" ? raw : "";

  return (
    <>
      <FindClient info={info} preview={preview} initialSpecies={initialSpecies} />
      {/* Links to every city page, in the HTML, so search engines and AI assistants can reach them without the map.
          DRAFT copy, pending Siona's sign-off. */}
      {states.length > 0 ? (
        <section className="m-about" aria-label="Places by city">
          <div className="s-wrap">
            <details>
              <summary>
                <h2>Places by city</h2>
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
              </summary>
              {states.map(({ state, cities }) => (
                <p key={state}>
                  <b>{state}:</b>{" "}
                  {cities.map((c, i) => (
                    <span key={c.key}>
                      {i > 0 ? ", " : null}
                      <Link href={`/find/${c.key}`} prefetch={false}>{c.city}</Link> ({c.n})
                    </span>
                  ))}
                </p>
              ))}
            </details>
          </div>
        </section>
      ) : null}
      {/* DRAFT copy, pending Siona's sign-off. */}
      <section className="m-about" aria-label="About this list">
        <div className="s-wrap">
          <details>
            <summary>
              <h2>How we built this list</h2>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </summary>
            <p>
              Every place here lists at least two agaves other than espadín on its own website, on a menu or in its
              online shop. We read those pages, matched each name to an agave in the Discovery Deck, and checked each
              place against public records where the state publishes them.
            </p>
            <p>
              Drinkers and the places themselves add to it too. Each add is checked by hand before it goes on the map,
              and its card says the day it was submitted.
            </p>
            <p>
              Menus and shelves change, so each card says when we last looked. Call ahead before you make a trip. If
              something is wrong, use Report a problem on the card and we will fix it.
            </p>
          </details>
        </div>
      </section>
    </>
  );
}
