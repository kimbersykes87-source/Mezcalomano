import { fetchAllSpecies } from "@/lib/species-list-server";
import { speciesDirectorySlug } from "@/lib/slug";
import { getPublicVenues } from "@/lib/venues-public";
import type { AgaveOption } from "@/components/AddPlaceForm";

/** The deck's agaves a form can tick, espadín left out, sorted by name. */
export async function agaveOptions(): Promise<AgaveOption[]> {
  const species = await fetchAllSpecies();
  return species
    .map((s) => ({ slug: speciesDirectorySlug(s), name: s.common_name }))
    .filter((a) => a.slug && a.slug !== "espadin")
    .sort((a, b) => a.name.localeCompare(b.name, "en"));
}

/** The listed place an "update your agave list" or "add agaves" link points at, if it is live. */
export async function listedVenue(slug: string | undefined) {
  if (!slug) return null;
  const { venues } = await getPublicVenues();
  const v = venues.find((x) => x.slug === slug);
  return v ? { slug: v.slug, name: v.name, address: v.address, type: v.type } : null;
}
