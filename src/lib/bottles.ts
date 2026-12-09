import bottlesFile from "../../data/bottles/bottles.json";
import producersFile from "../../data/bottles/producers.json";
import curatedFile from "../../data/bottles/curated.json";

/** One shop's listing of a bottle, as the last harvest saw it. */
export type BottleListing = {
  host: string;
  url: string;
  /** The shop sells to US customers in US dollars (data/us-shops.json). */
  us: boolean;
  price: number | null;
  available: boolean;
  kind: "retailer" | "producer";
  seenAt: string;
};

/** One producer's expression. Built by scripts/bottles/build.mjs. */
export type Bottle = {
  id: string;
  producer: string;
  name: string;
  /** Deck species slugs (and x_ slugs for agaves outside the deck). Two or more means an ensamble. */
  agaves: string[];
  blend: boolean;
  abv: number | null;
  maestro: string | null;
  /** Photo from the producer's own website (never a retailer's), per data/bottles/images.json. */
  image: string | null;
  /** Shown under the photo: "Photo: <producer>". */
  imageCredit?: string | null;
  /** The page the picture came from: the credit links here. */
  imageSource?: string | null;
  listings: BottleListing[];
  inUs: boolean;
  usAvailable: boolean;
  status: "listed" | "sold_out_everywhere" | "may_be_discontinued";
  firstSeen: string;
  lastSeen: string;
};

export type Producer = {
  slug: string;
  name: string;
  agaves: string[];
  bottles: number;
  website: string | null;
  mezcalistas: string | null;
  /** Listed on Mezcalistas but not seen on the shops we read yet. */
  knownBrand?: boolean;
  expressions?: string[];
};

const BOTTLES = ((bottlesFile as { bottles?: Bottle[] }).bottles ?? []) as Bottle[];
const PRODUCERS = ((producersFile as { producers?: Producer[] }).producers ?? []) as Producer[];
const PRODUCER_BY_NAME = new Map(PRODUCERS.map((p) => [p.name, p]));

/** Every bottle that names this agave, single agave bottles first, then ensambles. */
export function bottlesForAgave(slug: string): Bottle[] {
  return BOTTLES.filter((b) => b.agaves.includes(slug)).sort(
    (a, b) =>
      Number(a.agaves.length > 1) - Number(b.agaves.length > 1) ||
      Number(b.usAvailable) - Number(a.usAvailable) ||
      Number(b.inUs) - Number(a.inUs) ||
      a.producer.localeCompare(b.producer) ||
      a.name.localeCompare(b.name)
  );
}

export function producerBySlug(slug: string): Producer | null {
  return PRODUCERS.find((p) => p.slug === slug) ?? null;
}

export function producerSlugFor(name: string): string | null {
  return PRODUCER_BY_NAME.get(name)?.slug ?? null;
}

export function bottlesForProducer(name: string): Bottle[] {
  return BOTTLES.filter((b) => b.producer === name).sort((a, b) => a.name.localeCompare(b.name));
}

export function allProducers(): Producer[] {
  return PRODUCERS;
}

/** Lowest US price among shops that list it as available, else among all US listings. */
export function usPrice(b: Bottle): number | null {
  const us = b.listings.filter((l) => l.us && l.price);
  const open = us.filter((l) => l.available);
  const pool = open.length ? open : us;
  return pool.length ? Math.min(...pool.map((l) => l.price as number)) : null;
}

export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
}

/** "Dec 8, 2026" in American English. */
export function seenDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

/** A producer our own directory research lists for an agave, with the page we found. */
export type CuratedProducer = { producer: string; url: string | null };
const CURATED = ((curatedFile as { curated?: Record<string, CuratedProducer[]> }).curated ?? {}) as Record<string, CuratedProducer[]>;

/** Producers from our research for this agave that the shop harvest did not find a bottle for. */
export function curatedOnlyForAgave(slug: string, bottles: Bottle[]): CuratedProducer[] {
  const have = new Set(bottles.map((b) => b.producer));
  return (CURATED[slug] ?? []).filter((c) => !have.has(c.producer));
}
