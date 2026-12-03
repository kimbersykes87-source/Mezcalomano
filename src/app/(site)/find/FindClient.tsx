"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import type { PublicVenue } from "@/lib/venues-public";

/*
 * "Find it near you": a distance-sorted list of venues with a map beside it (behind a Map button on phones).
 * Data: /api/venues/public. Approximate location: /api/geo (city level, from the visitor's IP, never stored);
 * "Use my location" asks the browser for a precise point, which stays in the browser.
 * DRAFT copy throughout, pending Siona's sign-off.
 */

type Point = { lat: number; lng: number };
type Kind = "all" | "drink" | "buy";

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const US_BOUNDS: [[number, number], [number, number]] = [[-125, 24], [-66.5, 49.5]];
const YELLOW = "#DFB725";
const OLIVE = "#84866D";
const DARK = "#272926";
const PAGE = 24;

const STATE_NAMES: Record<string, string> = {
  AL: "Alabama", AK: "Alaska", AZ: "Arizona", AR: "Arkansas", CA: "California", CO: "Colorado", CT: "Connecticut",
  DE: "Delaware", DC: "Washington, DC", FL: "Florida", GA: "Georgia", HI: "Hawaii", ID: "Idaho", IL: "Illinois",
  IN: "Indiana", IA: "Iowa", KS: "Kansas", KY: "Kentucky", LA: "Louisiana", ME: "Maine", MD: "Maryland",
  MA: "Massachusetts", MI: "Michigan", MN: "Minnesota", MS: "Mississippi", MO: "Missouri", MT: "Montana",
  NE: "Nebraska", NV: "Nevada", NH: "New Hampshire", NJ: "New Jersey", NM: "New Mexico", NY: "New York",
  NC: "North Carolina", ND: "North Dakota", OH: "Ohio", OK: "Oklahoma", OR: "Oregon", PA: "Pennsylvania",
  RI: "Rhode Island", SC: "South Carolina", SD: "South Dakota", TN: "Tennessee", TX: "Texas", UT: "Utah",
  VT: "Vermont", VA: "Virginia", WA: "Washington", WV: "West Virginia", WI: "Wisconsin", WY: "Wyoming",
};

function miles(a: Point, b: Point): number {
  const r = (d: number) => (d * Math.PI) / 180;
  const h = Math.sin(r(b.lat - a.lat) / 2) ** 2 + Math.cos(r(a.lat)) * Math.cos(r(b.lat)) * Math.sin(r(b.lng - a.lng) / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.sqrt(h));
}

function fmtMiles(m: number): string {
  return m < 10 ? `${m.toFixed(1)} mi` : `${Math.round(m).toLocaleString("en-US")} mi`;
}

function fmtChecked(d: string | null, store: boolean): string | null {
  if (!d) return null;
  const dt = new Date(`${d}T12:00:00Z`);
  if (Number.isNaN(dt.getTime())) return null;
  return store
    ? `Listed on their website on ${dt.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" })}`
    : `Menu checked ${dt.toLocaleDateString("en-US", { month: "short", year: "numeric", timeZone: "UTC" })}`;
}

function typeLabel(v: PublicVenue): string {
  return v.type === "store" ? "Shop" : v.type === "bar" ? "Bar" : "Restaurant";
}

function hostOf(u: string): string {
  try { return new URL(u).hostname.replace(/^www\./, ""); } catch { return u; }
}

function ArrowUpRight() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  );
}

export default function FindClient({ names, preview, initialSpecies }: { names: Record<string, string>; preview: boolean; initialSpecies: string }) {
  const [venues, setVenues] = useState<PublicVenue[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [point, setPoint] = useState<Point | null>(null);
  const [pointSource, setPointSource] = useState<"ip" | "device" | null>(null);
  const [locating, setLocating] = useState(false);
  const [locateNote, setLocateNote] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [species, setSpecies] = useState(initialSpecies);
  const [query, setQuery] = useState("");
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const libRef = useRef<typeof maplibregl | null>(null);
  const listRef = useRef<HTMLOListElement | null>(null);
  const geoRef = useRef<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
  const readyRef = useRef(false);
  const fitRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const q = preview ? "?preview=venues" : "";
    fetch(`/api/venues/public${q}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { venues: PublicVenue[] }) => setVenues(d.venues ?? []))
      .catch(() => setLoadError(true));
    fetch("/api/geo", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((g: { country?: string | null; point?: Point | null } | null) => {
        if (g?.country === "US" && g.point) {
          setPoint((p) => p ?? g.point!);
          setPointSource((s) => s ?? "ip");
        }
      })
      .catch(() => {});
  }, [preview]);

  const speciesOptions = useMemo(() => {
    const count = new Map<string, number>();
    for (const v of venues ?? []) for (const s of v.species) count.set(s, (count.get(s) ?? 0) + 1);
    return [...count.entries()]
      .map(([key, n]) => ({ key, n, name: names[key] ?? key.replace(/_/g, " ") }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [venues, names]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = (venues ?? []).filter((v) => {
      if (kind === "drink" && v.type === "store") return false;
      if (kind === "buy" && v.type !== "store") return false;
      if (species && !v.species.includes(species)) return false;
      if (q) {
        const hay = `${v.name} ${v.city ?? ""} ${v.region ?? ""} ${STATE_NAMES[v.region ?? ""] ?? ""} ${v.address ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
    const withDist = list.map((v) => ({ v, d: point ? miles(point, v) : null }));
    if (point) withDist.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    return withDist;
  }, [venues, kind, species, query, point]);

  useEffect(() => setShown(PAGE), [kind, species, query, point]);

  const geojson = useMemo(() => ({
    type: "FeatureCollection" as const,
    features: filtered.map(({ v }) => ({
      type: "Feature" as const,
      geometry: { type: "Point" as const, coordinates: [v.lng, v.lat] },
      properties: { slug: v.slug, store: v.type === "store" ? 1 : 0 },
    })),
  }), [filtered]);

  // Map setup, once the container is on screen.
  const initMap = useCallback(async () => {
    if (mapRef.current || !mapEl.current) return;
    const mod = await import("maplibre-gl");
    const lib = (mod.default ?? mod) as typeof maplibregl;
    libRef.current = lib;
    const map = new lib.Map({
      container: mapEl.current,
      style: STYLE_URL,
      bounds: US_BOUNDS,
      fitBoundsOptions: { padding: 24 },
      attributionControl: false,
      cooperativeGestures: false,
    });
    map.addControl(new lib.NavigationControl({ showCompass: false }), "bottom-right");
    map.addControl(new lib.AttributionControl({ compact: true, customAttribution: "Places: Overture Maps" }), "bottom-left");
    mapRef.current = map;
    map.on("load", () => {
      // Pull the base map toward the site's own dark palette.
      const set = (id: string, prop: string, val: unknown) => { if (map.getLayer(id)) map.setPaintProperty(id, prop as never, val as never); };
      set("background", "background-color", DARK);
      set("water", "fill-color", "#1F211E");
      for (const id of ["place_city", "place_city_large", "place_town", "place_state", "place_suburb", "place_village", "place_other"]) set(id, "text-color", "#B9B8B0");
      map.addSource("venues", { type: "geojson", data: geoRef.current, cluster: true, clusterRadius: 44, clusterMaxZoom: 11 });
      map.addLayer({ id: "clusters", type: "circle", source: "venues", filter: ["has", "point_count"],
        paint: { "circle-color": OLIVE, "circle-opacity": 0.9, "circle-stroke-color": DARK, "circle-stroke-width": 2,
          "circle-radius": ["step", ["get", "point_count"], 14, 10, 18, 50, 24] } });
      map.addLayer({ id: "cluster-count", type: "symbol", source: "venues", filter: ["has", "point_count"],
        layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12 },
        paint: { "text-color": "#FFFFFF" } });
      // Bars and restaurants: solid yellow dots. Shops: yellow rings. Shape, not only color, tells them apart.
      map.addLayer({ id: "venue-points", type: "circle", source: "venues", filter: ["!", ["has", "point_count"]],
        paint: { "circle-radius": 7, "circle-color": ["case", ["==", ["get", "store"], 1], DARK, YELLOW],
          "circle-stroke-color": ["case", ["==", ["get", "store"], 1], YELLOW, DARK], "circle-stroke-width": ["case", ["==", ["get", "store"], 1], 3, 2] } });
      map.addLayer({ id: "venue-selected", type: "circle", source: "venues", filter: ["==", ["get", "slug"], ""],
        paint: { "circle-radius": 13, "circle-color": "rgba(0,0,0,0)", "circle-stroke-color": "#FFFFFF", "circle-stroke-width": 2 } });
      map.on("click", "clusters", async (e) => {
        const f = e.features?.[0];
        const src = map.getSource("venues") as maplibregl.GeoJSONSource;
        if (!f) return;
        const zoom = await src.getClusterExpansionZoom(f.properties?.cluster_id);
        map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
      });
      map.on("click", "venue-points", (e) => {
        const slug = e.features?.[0]?.properties?.slug as string | undefined;
        if (slug) setSelected(slug);
      });
      for (const id of ["clusters", "venue-points"]) {
        map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
        map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
      }
      readyRef.current = true;
      fitRef.current?.();
    });
  }, []);

  useEffect(() => { void initMap(); }, [initMap]);
  useEffect(() => { if (mapOpen) setTimeout(() => mapRef.current?.resize(), 0); }, [mapOpen]);

  // Keep the map's points in step with the filters.
  useEffect(() => {
    geoRef.current = geojson;
    (mapRef.current?.getSource("venues") as maplibregl.GeoJSONSource | undefined)?.setData(geojson);
  }, [geojson]);

  // Frame the map: the nearest places when we know roughly where the visitor is, else the matches.
  useEffect(() => {
    fitRef.current = () => {
      const map = mapRef.current;
      const lib = libRef.current;
      if (!map || !lib || !filtered.length) return;
      // No location and no search: the lower 48 (fitting every point would zoom out to take in Hawaii).
      if (!point && !query.trim() && filtered.length === (venues?.length ?? 0)) {
        map.fitBounds(US_BOUNDS, { padding: 24, duration: 600 });
        return;
      }
      const pts = (point ? filtered.slice(0, 8) : filtered).map(({ v }) => [v.lng, v.lat] as [number, number]);
      if (point) pts.push([point.lng, point.lat]);
      const b = pts.reduce((acc, p) => acc.extend(p), new lib.LngLatBounds(pts[0], pts[0]));
      map.fitBounds(b, { padding: 48, maxZoom: 13, duration: 600 });
    };
    if (readyRef.current) fitRef.current();
  }, [filtered, point, query, venues]);

  useEffect(() => {
    const map = mapRef.current;
    if (map?.getLayer("venue-selected")) map.setFilter("venue-selected", ["==", ["get", "slug"], selected ?? ""]);
    if (!selected) return;
    const idx = filtered.findIndex(({ v }) => v.slug === selected);
    if (idx >= shown) setShown(idx + 1);
    requestAnimationFrame(() => {
      const el = listRef.current?.querySelector<HTMLElement>(`[data-slug="${CSS.escape(selected)}"]`);
      el?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, [selected, filtered, shown]);

  function focusVenue(v: PublicVenue) {
    setSelected(v.slug);
    mapRef.current?.easeTo({ center: [v.lng, v.lat], zoom: Math.max(mapRef.current.getZoom(), 13), duration: 600 });
  }

  function locate() {
    if (!navigator.geolocation) { setLocateNote("Your browser cannot share a location. Try a city or ZIP instead."); return; }
    setLocating(true);
    setLocateNote("");
    navigator.geolocation.getCurrentPosition(
      (pos) => { setPoint({ lat: pos.coords.latitude, lng: pos.coords.longitude }); setPointSource("device"); setLocating(false); },
      () => { setLocating(false); setLocateNote("We could not get your location. Try a city or state instead."); },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }

  const total = venues?.length ?? 0;
  const states = new Set((venues ?? []).map((v) => v.region)).size;
  const visible = filtered.slice(0, shown);

  return (
    <div className="f-root">
      <section className="m-head f-head">
        <div className="s-wrap">
          <div>
            <span className="s-eyebrow">Beyond espadín</span>
            <h1>Find it near you</h1>
            <p>
              {venues
                ? `${total.toLocaleString("en-US")} bars, restaurants and shops in ${states} states whose own menus or shelves list agaves other than espadín.`
                : "Bars, restaurants and shops whose own menus or shelves list agaves other than espadín."}
            </p>
          </div>
        </div>
      </section>

      <section className="f-controls" aria-label="Filters">
        <div className="s-wrap">
          <div className="f-row">
            <label className="f-search">
              <span className="sr">City, state or name</span>
              <input
                type="search"
                inputMode="search"
                placeholder="City, state or name"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                autoComplete="off"
              />
            </label>
            <label className="f-select">
              <span className="sr">Agave</span>
              <select value={species} onChange={(e) => setSpecies(e.target.value)}>
                <option value="">Any agave</option>
                {speciesOptions.map((o) => (
                  <option key={o.key} value={o.key}>{o.name} ({o.n})</option>
                ))}
              </select>
            </label>
            <button type="button" className="f-locate" onClick={locate} disabled={locating}>
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <circle cx="12" cy="12" r="3" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" /><circle cx="12" cy="12" r="8" />
              </svg>
              {locating ? "Finding you…" : pointSource === "device" ? "Using your location" : "Use my location"}
            </button>
          </div>
          <div className="f-chips" role="group" aria-label="Show">
            {([["all", "All"], ["drink", "Bars and restaurants"], ["buy", "Shops"]] as [Kind, string][]).map(([k, label]) => (
              <button key={k} type="button" className="f-chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
            ))}
            <button type="button" className="f-chip f-mapbtn" aria-pressed={mapOpen} onClick={() => setMapOpen((o) => !o)}>
              {mapOpen ? "Show list" : "Show map"}
            </button>
          </div>
          {locateNote ? <p className="f-note">{locateNote}</p> : null}
          {pointSource === "ip" && !locateNote ? <p className="f-note">Sorted by distance from your approximate area. Use my location for a closer match.</p> : null}
        </div>
      </section>

      <section className="f-body" aria-label="Results">
        <div className={`s-wrap f-grid ${mapOpen ? "map-open" : ""}`}>
          <div className="f-list-wrap">
            {loadError ? (
              <p className="f-empty">The list could not load. Please try again in a moment.</p>
            ) : !venues ? (
              <p className="f-empty">Loading places…</p>
            ) : filtered.length === 0 ? (
              <div className="f-empty">
                <p>
                  Nothing matches yet. We have checked {total.toLocaleString("en-US")} places in {states} states and add more as we read
                  more menus.
                </p>
                <p>Know a bar or shop with a real agave list? <Link href="/contact?venue=suggest">Tell us about it</Link>.</p>
              </div>
            ) : (
              <>
                <p className="f-count">
                  {filtered.length.toLocaleString("en-US")} {filtered.length === 1 ? "place" : "places"}
                  {point ? ", nearest first" : ""}
                </p>
                <ol className="f-list" ref={listRef}>
                  {visible.map(({ v, d }) => (
                    <li key={v.slug} data-slug={v.slug} className={`f-card ${selected === v.slug ? "on" : ""}`}>
                      <button type="button" className="f-card-head" onClick={() => focusVenue(v)} aria-label={`Show ${v.name} on the map`}>
                        <span className={`f-dot ${v.type === "store" ? "ring" : ""}`} aria-hidden="true" />
                        <span className="f-name">{v.name}</span>
                        {d != null ? <span className="f-dist">{fmtMiles(d)}</span> : null}
                      </button>
                      <p className="f-meta">
                        {typeLabel(v)}
                        {v.chain === "chain" ? " · Chain" : v.chain === "independent" ? " · Independent" : ""}
                        {" · "}
                        {[v.city, v.region].filter(Boolean).join(", ")}
                      </p>
                      <ul className="f-species" aria-label="Agaves listed">
                        {v.species.map((s) => (
                          <li key={s}>
                            {names[s] && !s.endsWith("_group") && s !== "x_lechuguilla" ? (
                              <Link href={`/directory/${s}`} className="f-sp">{names[s]}</Link>
                            ) : (
                              <span className="f-sp">{names[s] ?? s.replace(/_/g, " ")}</span>
                            )}
                          </li>
                        ))}
                      </ul>
                      <p className="f-checked">
                        {fmtChecked(v.checked, v.type === "store")}
                        {v.tier === "website" ? <span className="f-tier"> · Confirmed from their website</span> : null}
                      </p>
                      <div className="f-links">
                        {v.website ? (
                          <a href={v.website} target="_blank" rel="noopener noreferrer" data-track-group="venue-site">
                            {hostOf(v.website)} <ArrowUpRight />
                          </a>
                        ) : null}
                        {v.menuUrl ? (
                          <a href={v.menuUrl} target="_blank" rel="noopener noreferrer" data-track-group="venue-menu">
                            {v.type === "store" ? "Their agave list" : "Their menu"} <ArrowUpRight />
                          </a>
                        ) : null}
                        <a
                          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${v.name} ${v.address ?? [v.city, v.region].filter(Boolean).join(", ")}`)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          data-track-group="venue-directions"
                        >
                          Directions <ArrowUpRight />
                        </a>
                        <Link href={`/contact?venue=${encodeURIComponent(v.slug)}`} className="f-report">Report a problem</Link>
                      </div>
                    </li>
                  ))}
                </ol>
                {filtered.length > shown ? (
                  <button type="button" className="f-more" onClick={() => setShown((n) => n + PAGE)}>
                    Show more places
                  </button>
                ) : null}
              </>
            )}
          </div>
          <div className="f-map-wrap">
            <div className="f-map" ref={mapEl} role="region" aria-label="Map of the places in the list" />
            <p className="f-legend">
              <span><i className="f-dot" aria-hidden="true" /> Bar or restaurant</span>
              <span><i className="f-dot ring" aria-hidden="true" /> Shop</span>
            </p>
          </div>
        </div>
      </section>
    </div>
  );
}
