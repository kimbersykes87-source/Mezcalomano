"use client";

import type { PublicVenue } from "@/lib/venues-public";
import type { Point } from "@/lib/venues-shared";

/**
 * One fetch per page for the public venue list and the visitor's rough location, shared by every block that
 * needs them (the species page button and "Where to find it", the directory cards). Never throws.
 */
let all: Promise<PublicVenue[]> | null = null;
type Geo = { region: string | null; point: Point | null };
let geo: Promise<Geo> | null = null;

export function venuesLayerOnClient(): boolean {
  return process.env.NEXT_PUBLIC_VENUES_LAYER === "1";
}

export function allVenues(): Promise<PublicVenue[]> {
  if (!all) {
    all = fetch("/api/venues/public")
      .then((r) => (r.ok ? r.json() : null))
      .then((d: { venues?: PublicVenue[] } | null) => d?.venues ?? [])
      .catch(() => []);
  }
  return all;
}

export async function venuesFor(slug: string): Promise<PublicVenue[]> {
  return (await allVenues()).filter((v) => v.species.includes(slug));
}

/** The visitor's US state and rough point from the IP lookup; nulls outside the US or when unknown. */
export function roughGeo(): Promise<Geo> {
  if (!geo) {
    geo = fetch("/api/geo", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((g: { country?: string | null; region?: string | null; point?: Point | null } | null) =>
        g?.country === "US" ? { region: g.region ?? null, point: g.point ?? null } : { region: null, point: null })
      .catch(() => ({ region: null, point: null }));
  }
  return geo;
}

export async function roughPoint(): Promise<Point | null> {
  return (await roughGeo()).point;
}
