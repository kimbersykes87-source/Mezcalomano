"use client";

import type { PublicVenue } from "@/lib/venues-public";
import type { Point } from "@/lib/venues-shared";

/**
 * One fetch per page for the public venue list and the visitor's rough location, shared by every block that
 * needs them (the species page button and "Where to find it", the directory cards). Never throws.
 */
let all: Promise<PublicVenue[]> | null = null;
let geo: Promise<Point | null> | null = null;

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

export function roughPoint(): Promise<Point | null> {
  if (!geo) {
    geo = fetch("/api/geo", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((g: { country?: string | null; point?: Point | null } | null) => (g?.country === "US" && g.point ? g.point : null))
      .catch(() => null);
  }
  return geo;
}
