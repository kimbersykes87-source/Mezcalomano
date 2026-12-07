import type * as maplibregl from "maplibre-gl";

/**
 * Load MapLibre GL in the browser and point it at its worker file.
 * MapLibre 6 cannot find its worker inside a Next.js bundle, so
 * scripts/copy-maplibre-worker.mjs copies it to /maplibre before dev and build.
 */
export async function loadMaplibre(): Promise<typeof maplibregl> {
  const lib = await import("maplibre-gl");
  const url = new URL("/maplibre/maplibre-gl-worker.mjs", window.location.origin);
  url.searchParams.set("v", lib.getVersion());
  if (lib.getWorkerUrl() !== url.href) lib.setWorkerUrl(url.href);
  return lib;
}
