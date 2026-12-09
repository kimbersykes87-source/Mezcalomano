import { fetchAllSpecies } from "@/lib/species-list-server";
import { speciesDirectorySlug } from "@/lib/slug";
import { SPECIES_GROUPS } from "@/lib/venues-public";
import { resolveMatrixImagePathForCommonName } from "@/lib/matrix-card-urls-server";
import { compassWords } from "@/lib/species-meta";
import type { AgaveInfo } from "@/lib/venues-shared";

/**
 * Each agave's deck name, card image, nickname and tasting words, keyed by directory slug, for the agave card
 * on the map and on the place pages. Someone using the map is choosing where to drink, so the card leads with
 * taste, not botany; "About this agave" links to the directory for the plant.
 */
export async function agaveInfo(): Promise<Record<string, AgaveInfo>> {
  const info: Record<string, AgaveInfo> = {};
  for (const s of await fetchAllSpecies()) {
    info[speciesDirectorySlug(s)] = {
      name: s.common_name,
      img: resolveMatrixImagePathForCommonName(s.common_name) ?? s.image_url ?? null,
      nickname: s.nickname ? s.nickname.replace(/^[“"]|[”"]$/g, "").trim() || null : null,
      taste: compassWords(s.taste_highlight),
      page: true,
    };
  }
  for (const [key, g] of Object.entries(SPECIES_GROUPS)) info[key] = { name: g.name, img: null, nickname: null, taste: [], page: false };
  return info;
}
