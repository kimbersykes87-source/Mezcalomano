import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { fetchAllSpecies } from "@/lib/species-list-server";
import { speciesDirectorySlug } from "@/lib/slug";
import { SPECIES_GROUPS, venuesLayerOn } from "@/lib/venues-public";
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
  const names: Record<string, string> = {};
  for (const s of species) names[speciesDirectorySlug(s)] = s.common_name;
  for (const [key, g] of Object.entries(SPECIES_GROUPS)) names[key] = g.name;
  const raw = params.agave ?? params.species;
  const initialSpecies = typeof raw === "string" ? raw : "";

  return (
    <>
      <FindClient names={names} preview={preview} initialSpecies={initialSpecies} />
      {/* DRAFT copy, pending Siona's sign-off. */}
      <section className="m-about" aria-label="About this list">
        <div className="s-wrap">
          <h2>How we built this list</h2>
          <p>
            Every place here lists at least two agaves other than espadín on its own website, on a menu or in its
            online shop. We read those pages, matched each name to an agave in the Discovery Deck, and checked each
            place against public records where the state publishes them.
          </p>
          <p>
            Menus and shelves change, so each card says when we last looked. Call ahead before you make a trip. If
            something is wrong, use Report a problem on the card and we will fix it.
          </p>
        </div>
      </section>
    </>
  );
}
