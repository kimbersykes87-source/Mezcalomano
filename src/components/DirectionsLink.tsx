"use client";

import { useSyncExternalStore } from "react";
import { directionsUrl, isAppleDevice } from "@/lib/venues-shared";
import type { PublicVenue } from "@/lib/venues-public";

const noop = () => () => {};

/** Directions to a place: Google Maps in the server HTML, switched to Apple Maps on iPhones and iPads. */
export default function DirectionsLink({ venue, className }: { venue: PublicVenue; className?: string }) {
  const apple = useSyncExternalStore(noop, isAppleDevice, () => false);
  return (
    <a className={className} href={directionsUrl(venue, apple)} target="_blank" rel="noopener noreferrer" data-track-group="venue-directions">
      Directions
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
    </a>
  );
}
