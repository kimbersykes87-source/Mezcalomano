import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fetchAllSpecies } from "@/lib/species-list-server";
import { speciesDirectorySlug } from "@/lib/slug";
import { SPECIES_GROUPS, venuesLayerOn } from "@/lib/venues-public";
import { resolveMatrixImagePathForCommonName } from "@/lib/matrix-card-urls-server";
import type { AgaveInfo } from "@/lib/venues-shared";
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

  const species = await fetchAllSpecies();
  // Each agave's deck name, card image and one line, for the agave picker and the agave card on the map.
  const info: Record<string, AgaveInfo> = {};
  const firstSentence = (t: string | null | undefined) => {
    const m = (t ?? "").trim().match(/^.{20,160}?[.!?](\s|$)/);
    return m ? m[0].trim() : null;
  };
  for (const s of species) {
    info[speciesDirectorySlug(s)] = {
      name: s.common_name,
      img: resolveMatrixImagePathForCommonName(s.common_name) ?? s.image_url ?? null,
      line: firstSentence(s.description),
      page: true,
    };
  }
  for (const [key, g] of Object.entries(SPECIES_GROUPS)) info[key] = { name: g.name, img: null, line: null, page: false };
  const raw = params.agave ?? params.species;
  const initialSpecies = typeof raw === "string" ? raw : "";

  return (
    <>
      <FindClient info={info} preview={preview} initialSpecies={initialSpecies} />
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
