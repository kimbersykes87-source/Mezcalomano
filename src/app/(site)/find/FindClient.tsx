"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { loadMaplibre } from "@/lib/maplibre";
import type { PublicVenue } from "@/lib/venues-public";
import {
  STATE_NAMES, RARE_MAX, chainKey, checkedLine, cityKey, directionsUrl, fmtMiles, fold, hostOf, inScope, isAppleDevice, miles,
  placeLine, stateFromKey, typeLabel, hasOnlineShop, readSaved, writeSaved, type AgaveInfo, type Point,
} from "@/lib/venues-shared";
import { ParcelIcon } from "@/components/VisitOrderIcons";
import { AgaveCard } from "@/components/AgaveCard";

/*
 * "Find it near you", map first.
 * Phone: the map fills the screen under a slim, sticky search bar; places sit in a sheet dragged up from the
 * bottom (peek, half, full). Desktop: a fixed list panel beside a large map. Tapping a row or a pin opens the
 * place's detail in the same panel. The list shows the places in the searched area, nearest first.
 * Data: /api/venues/public. Rough location: /api/geo (city level, from the IP, never stored). "Use my location"
 * asks the browser; that point stays in the browser. DRAFT copy throughout, pending Siona's sign-off.
 */

type Box = { w: number; s: number; e: number; n: number };
type Kind = "all" | "drink" | "buy";
type Snap = "peek" | "half" | "full";
type Suggestion = { kind: "city" | "state" | "place"; label: string; sub: string; key: string; box?: Box; center?: Point; slug?: string; scope?: string };

const STYLE_URL = "https://tiles.openfreemap.org/styles/dark";
const US_BOX: Box = { w: -125, s: 24, e: -66.5, n: 49.5 };
const YELLOW = "#DFB725";
const OLIVE = "#84866D";
const DARK = "#272926";
const PAGE = 40;
const NEAR_MI = 10;
/** Map pins: the logomark in a disc, yellow for bars and restaurants, charcoal ringed in yellow for shops. The key and
 * the list use the same two files, so all three always match. */
const PIN = { bar: "/assets/find/pin-bar.svg", shop: "/assets/find/pin-shop.svg" };
const PIN_PX = 28;
/** Phones: height of a place card reduced to its title, so the map shows above it. */
const CARD_MIN = 168;

/** Draw an SVG pin into pixels the map can use (some browsers cannot hand SVG to the map directly). */
function rasterPin(src: string, px: number, ratio: number): Promise<ImageData> {
  return new Promise((resolve, reject) => {
    const img = new Image(px * ratio, px * ratio);
    img.onload = () => {
      const c = document.createElement("canvas");
      c.width = c.height = px * ratio;
      const ctx = c.getContext("2d");
      if (!ctx) { reject(new Error("no canvas")); return; }
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(ctx.getImageData(0, 0, c.width, c.height));
    };
    img.onerror = reject;
    img.src = src;
  });
}

const inBox = (b: Box, p: Point) => p.lat >= b.s && p.lat <= b.n && p.lng >= b.w && p.lng <= b.e;
const boxOf = (pts: Point[], padMi = 1): Box => {
  const lats = pts.map((p) => p.lat), lngs = pts.map((p) => p.lng);
  const d = padMi / 69;
  return { w: Math.min(...lngs) - d, s: Math.min(...lats) - d, e: Math.max(...lngs) + d, n: Math.max(...lats) + d };
};
function Arrow() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17 17 7M8 7h9v9" />
    </svg>
  );
}

export default function FindClient({ info, preview, initialSpecies }: { info: Record<string, AgaveInfo>; preview: boolean; initialSpecies: string }) {
  const names = useMemo(() => Object.fromEntries(Object.entries(info).map(([k, v]) => [k, v.name])), [info]);
  const [venues, setVenues] = useState<PublicVenue[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [device, setDevice] = useState<Point | null>(null);
  const [ipPoint, setIpPoint] = useState<Point | null>(null);
  const [origin, setOrigin] = useState<Point | null>(null);
  const [area, setArea] = useState<Box | null>(null);
  const [areaLabel, setAreaLabel] = useState("");
  // A city or state search or link lists that city's or state's own places; "Show N more nearby" widens it to the whole box.
  const [scope, setScope] = useState<string | null>(null);
  // Without WebGL the map cannot draw; the list, search and city links still work.
  const [mapFailed, setMapFailed] = useState(false);
  const addHref = `/find/add${preview ? "?preview=venues" : ""}`;
  const [locating, setLocating] = useState(false);
  const [note, setNote] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [species, setSpecies] = useState(initialSpecies);
  const [agaveOpen, setAgaveOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [suggestOpen, setSuggestOpen] = useState(false);
  const [shown, setShown] = useState(PAGE);
  const [selected, setSelected] = useState<string | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [snap, setSnap] = useState<Snap>("peek");
  const [dragH, setDragH] = useState<number | null>(null);
  const [isMobile, setIsMobile] = useState(false);
  const [appH, setAppH] = useState(600);
  const [copied, setCopied] = useState(false);
  const [mapReady, setMapReady] = useState(false);
  const [apple, setApple] = useState(false);
  const [agaveCard, setAgaveCard] = useState<string | null>(null);
  // Phones: an open place card can be reduced to its title so the map shows (pin taps, "See it on the map", map taps).
  const [cardMin, setCardMin] = useState(false);
  const [agaveQuery, setAgaveQuery] = useState("");
  const [agaveSort, setAgaveSort] = useState<"az" | "rare">("az");
  const [saved, setSaved] = useState<string[]>([]);
  const [savedOnly, setSavedOnly] = useState(false);
  const pendingIn = useRef<string | null>(null);

  const appRef = useRef<HTMLDivElement | null>(null);
  const mapEl = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const libRef = useRef<typeof maplibregl | null>(null);
  const readyRef = useRef(false);
  const geoRef = useRef<GeoJSON.FeatureCollection>({ type: "FeatureCollection", features: [] });
  const initialFitDone = useRef(false);
  const dragRef = useRef<{ y: number; h: number } | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  // ---- data ----
  useEffect(() => {
    fetch(`/api/venues/public${preview ? "?preview=venues" : ""}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((d: { venues: PublicVenue[] }) => setVenues(d.venues ?? []))
      .catch(() => setLoadError(true));
    fetch("/api/geo", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : null))
      .then((g: { country?: string | null; point?: Point | null } | null) => { if (g?.country === "US" && g.point) setIpPoint(g.point); })
      .catch(() => {});
  }, [preview]);

  // ---- URL state: ?agave=&type=&venue= (old links used ?species=) ----
  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const a = p.get("agave") ?? p.get("species");
    if (a) setSpecies(a);
    const t = p.get("type");
    if (t === "drink" || t === "buy") setKind(t);
    const v = p.get("venue");
    // Arriving from "See it on the map": the card starts reduced so the map is what you see.
    if (v) { setSelected(v); setCardMin(true); }
    const near = p.get("in");
    if (near && !v) pendingIn.current = near;
    setApple(isAppleDevice());
    setSaved(readSaved());
    const onPop = () => setSelected(new URLSearchParams(window.location.search).get("venue"));
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  const urlFor = useCallback((venue: string | null) => {
    const p = new URLSearchParams();
    if (preview) p.set("preview", "venues");
    if (species) p.set("agave", species);
    if (kind !== "all") p.set("type", kind);
    if (venue) p.set("venue", venue);
    const q = p.toString();
    return `${window.location.pathname}${q ? `?${q}` : ""}`;
  }, [preview, species, kind]);
  useEffect(() => { window.history.replaceState(window.history.state, "", urlFor(selected)); }, [species, kind]); // eslint-disable-line react-hooks/exhaustive-deps

  // Saved places live in this browser only.
  function toggleSaved(slug: string) {
    setSaved((cur) => {
      const next = cur.includes(slug) ? cur.filter((x) => x !== slug) : [...cur, slug];
      writeSaved(next);
      if (next.length === 0) setSavedOnly(false);
      return next;
    });
  }

  function openVenue(slug: string, fly = true, min = false) {
    if (isMobile && appRef.current) {
      const top = appRef.current.getBoundingClientRect().top + window.scrollY;
      if (window.scrollY < top - 2) window.scrollTo({ top, behavior: "smooth" });
    }
    if (slug !== selected) window.history.pushState({ venue: slug }, "", urlFor(slug));
    setSelected(slug);
    setCardMin(min);
    if (isMobile && snap === "peek") setSnap("half");
    const v = venues?.find((x) => x.slug === slug);
    const map = mapRef.current;
    // An offset, not padding: easeTo keeps padding on the camera, and it would add to the next fitBounds.
    // On phones the place card is about to cover the lower 64%: keep the pin in the gap above it.
    const dy = isMobile ? (128 - ((min ? CARD_MIN : Math.round(appH * 0.64)) + 16)) / 2 : 0;
    if (fly && v && map) map.easeTo({ center: [v.lng, v.lat], zoom: Math.max(map.getZoom(), 14), duration: 600, offset: [0, dy] });
  }
  function closeVenue() {
    if (window.history.state?.venue) window.history.back();
    else { window.history.replaceState(null, "", urlFor(null)); setSelected(null); }
    // Back to the map: the list comes back small, so the map stays in view.
    setCardMin(false);
    if (isMobile) setSnap("peek");
  }
  // A tap on the map itself (not a pin), or a drag: close what is open over it and shrink the card or list.
  function backToMap() {
    setAgaveCard(null); setAgaveOpen(false); setSuggestOpen(false);
    if (!isMobile) return;
    if (selected) setCardMin(true); else setSnap("peek");
  }

  // A new search, "Search this area" or "Use my location" replaces an open place with the list of results.
  function showResults() {
    if (!selected) return;
    window.history.replaceState(null, "", urlFor(null));
    setSelected(null);
  }

  // ---- layout: phone or desktop, app height ----
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 900px)");
    const set = () => setIsMobile(mq.matches);
    set();
    mq.addEventListener("change", set);
    // On phones the map and sheet fill exactly what is left of the first screen under the intro and search bar.
    const fit = () => {
      const el = appRef.current;
      if (!el) return;
      if (mq.matches) {
        // The map fills the whole screen; the banner and site header sit above it and come back with a scroll up.
        el.style.height = `${Math.max(420, window.innerHeight)}px`;
      } else el.style.height = "";
    };
    fit();
    if (mq.matches && appRef.current) window.scrollTo({ top: appRef.current.getBoundingClientRect().top + window.scrollY });
    window.addEventListener("resize", fit);
    const ro = new ResizeObserver(() => { if (appRef.current) setAppH(appRef.current.clientHeight); mapRef.current?.resize(); });
    if (appRef.current) ro.observe(appRef.current);
    mq.addEventListener("change", fit);
    return () => { mq.removeEventListener("change", set); mq.removeEventListener("change", fit); window.removeEventListener("resize", fit); ro.disconnect(); };
  }, []);
  const snapH = useMemo(() => ({ peek: 132, half: Math.round(appH * 0.5), full: appH - 48 }), [appH]);
  const sheetH = dragH ?? snapH[snap];
  // Phones: the search bar floats over the top of the map (about 120px), the list or place card covers the bottom.
  // With a place open, its card can cover up to 64% of the screen, so the pin sits in the gap above it.
  const mapPadding = useCallback(() => (isMobile
    ? { top: 128, left: 24, right: 24, bottom: selected ? (cardMin ? CARD_MIN : Math.round(appH * 0.64)) + 16 : Math.min(sheetH, snapH.half) + 16 }
    : 48), [isMobile, sheetH, snapH, selected, appH, cardMin]);

  function onDragStart(e: React.PointerEvent) {
    dragRef.current = { y: e.clientY, h: sheetH };
    (e.target as HTMLElement).setPointerCapture(e.pointerId);
  }
  function onDragMove(e: React.PointerEvent) {
    if (!dragRef.current) return;
    setDragH(Math.max(snapH.peek, Math.min(snapH.full, dragRef.current.h + (dragRef.current.y - e.clientY))));
  }
  function onDragEnd(e: React.PointerEvent) {
    const start = dragRef.current;
    dragRef.current = null;
    if (!start) return;
    const h = dragH ?? start.h;
    setDragH(null);
    if (Math.abs(e.clientY - start.y) < 6) { setSnap((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek")); return; }
    const order: Snap[] = ["peek", "half", "full"];
    setSnap(order.reduce((best, s) => (Math.abs(snapH[s] - h) < Math.abs(snapH[best] - h) ? s : best), "peek" as Snap));
  }

  // ---- origin: device > searched place > rough city ----
  useEffect(() => { if (!origin && ipPoint) setOrigin(ipPoint); }, [ipPoint, origin]);

  // ---- filtering ----
  const base = useMemo(() => (venues ?? []).filter((v) => {
    if (kind === "drink" && v.type === "store") return false;
    if (kind === "buy" && v.type !== "store") return false;
    if (species && !v.species.includes(species)) return false;
    return true;
  }), [venues, kind, species]);

  const listed = useMemo(() => {
    const pool = savedOnly ? base.filter((v) => saved.includes(v.slug))
      : area ? base.filter((v) => inBox(area, v) && (!scope || inScope(v, scope))) : base;
    const rows = pool.map((v) => ({ v, d: origin ? miles(origin, v) : null }));
    if (origin) rows.sort((a, b) => (a.d ?? 0) - (b.d ?? 0));
    else rows.sort((a, b) => a.v.name.localeCompare(b.v.name));
    // One row per business per city: the nearest location, with a count of the others there.
    const seen = new Map<string, { v: PublicVenue; d: number | null; others: number }>();
    const out: { v: PublicVenue; d: number | null; others: number }[] = [];
    for (const r of rows) {
      const k = `${chainKey(r.v)}|${cityKey(r.v) ?? r.v.slug}`;
      const hit = seen.get(k);
      if (hit && !savedOnly) { hit.others += 1; continue; }
      const row = { ...r, others: 0 };
      seen.set(k, row);
      out.push(row);
    }
    return out;
  }, [base, area, origin, saved, savedOnly, scope]);

  const nearestOverall = useMemo(() => {
    if (!origin || !base.length) return null;
    let best: { v: PublicVenue; d: number } | null = null;
    for (const v of base) { const d = miles(origin, v); if (!best || d < best.d) best = { v, d }; }
    return best;
  }, [base, origin]);
  const nearCount = useMemo(() => (origin ? base.filter((v) => miles(origin, v) <= NEAR_MI).length : 0), [base, origin]);

  useEffect(() => setShown(PAGE), [kind, species, area, origin, scope]);
  // Places in the searched box but outside the city itself (suburbs, the next borough), offered behind a button.
  const nearbyExtra = useMemo(() => (area && scope && !savedOnly
    ? new Set(base.filter((v) => inBox(area, v) && !inScope(v, scope)).map((v) => `${chainKey(v)}|${cityKey(v) ?? v.slug}`)).size : 0),
  [base, area, scope, savedOnly]);

  // How many places list each agave or group (the agave card uses this for group chips too).
  const speciesCount = useMemo(() => {
    const count: Record<string, number> = {};
    for (const v of venues ?? []) for (const s of v.species) count[s] = (count[s] ?? 0) + 1;
    return count;
  }, [venues]);
  // The picker offers only the 40 agaves in the deck; groups (Karwinskii, Americana group...) stay on place chips.
  const speciesOptions = useMemo(
    () => Object.entries(speciesCount).filter(([key]) => info[key]?.page)
      .map(([key, n]) => ({ key, n, name: names[key] ?? key.replace(/_/g, " "), img: info[key]?.img ?? null })),
    [speciesCount, names, info],
  );
  const pickerOptions = useMemo(() => {
    const q = fold(agaveQuery.trim());
    const list = speciesOptions.filter((o) => !q || fold(o.name).includes(q));
    return agaveSort === "rare" ? list.sort((a, b) => a.n - b.n || a.name.localeCompare(b.name)) : list.sort((a, b) => a.name.localeCompare(b.name));
  }, [speciesOptions, agaveQuery, agaveSort]);
  const nameOf = (s: string) => names[s] ?? s.replace(/_/g, " ");

  // ---- search suggestions from our own list: cities, states, places ----
  const suggestions = useMemo<Suggestion[]>(() => {
    const q = fold(query.trim());
    if (q.length < 2 || !venues) return [];
    const cities = new Map<string, PublicVenue[]>();
    const states = new Map<string, PublicVenue[]>();
    for (const v of venues) {
      const ck = `${v.city ?? ""}|${v.region ?? ""}`;
      if (!cities.has(ck)) cities.set(ck, []);
      cities.get(ck)!.push(v);
      if (v.region) { if (!states.has(v.region)) states.set(v.region, []); states.get(v.region)!.push(v); }
    }
    const starts = (s: string) => fold(s).split(/[\s,.-]+/).some((w) => w.startsWith(q)) || fold(s).startsWith(q);
    const out: Suggestion[] = [];
    // Counts follow the agave and type filters, and match what the list will show for that pick.
    const rows = (vs: PublicVenue[]) => new Set(vs.map((v) => `${chainKey(v)}|${cityKey(v) ?? v.slug}`)).size;
    for (const [ck, vs] of cities) {
      const [city, region] = ck.split("|");
      if (!city || !starts(city)) continue;
      const key = cityKey(vs[0]) ?? undefined;
      const n = rows(base.filter((v) => cityKey(v) === key));
      out.push({ kind: "city", label: `${city}, ${region}`, sub: `${n} ${n === 1 ? "place" : "places"}`, key: `c:${ck}`, box: boxOf(vs, 2), scope: key,
        center: { lat: vs.reduce((a, v) => a + v.lat, 0) / vs.length, lng: vs.reduce((a, v) => a + v.lng, 0) / vs.length } });
    }
    for (const [st, vs] of states) {
      const name = STATE_NAMES[st] ?? st;
      const n = rows(base.filter((v) => v.region === st));
      if (starts(name) || fold(st) === q) out.push({ kind: "state", label: name, sub: `${n} ${n === 1 ? "place" : "places"}`, key: `s:${st}`, box: boxOf(vs, 5), scope: st });
    }
    // States with nothing yet still come up, so a search for one says so instead of doing nothing.
    for (const [st, name] of Object.entries(STATE_NAMES)) {
      if (!states.has(st) && (starts(name) || fold(st) === q)) out.push({ kind: "state", label: name, sub: "nothing yet", key: `s:${st}` });
    }
    for (const v of venues) if (starts(v.name)) out.push({ kind: "place", label: v.name, sub: `${typeLabel(v)} · ${placeLine(v)}`, key: `p:${v.slug}`, slug: v.slug });
    const rank = { city: 0, state: 1, place: 2 };
    return out.sort((a, b) => rank[a.kind] - rank[b.kind] || a.label.localeCompare(b.label)).slice(0, 8);
  }, [query, venues, base]);

  function pick(s: Suggestion) {
    setSuggestOpen(false);
    setNote("");
    if (s.kind === "place" && s.slug) { setQuery(s.label); openVenue(s.slug); return; }
    if (!s.box) { setQuery(s.label); setNote(`Nothing in ${s.label} on the map yet. Know a place there? Add it below.`); return; }
    showResults();
    setQuery(s.label);
    setArea(s.box);
    setAreaLabel(s.label);
    setScope(s.scope ?? null);
    if (s.center && !device) setOrigin(s.center);
    if (s.kind === "state") setOrigin(device ?? null);
    fitBox(s.box);
    if (isMobile) setSnap("half");
  }
  function clearSearch() {
    setQuery(""); setArea(null); setAreaLabel(""); setNote(""); setScope(null);
    setOrigin(device ?? ipPoint ?? null);
  }

  // ---- location ----
  function locate() {
    if (!navigator.geolocation) { setNote("Your browser cannot share a location. Search for a city instead."); return; }
    setLocating(true); setNote("");
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const p = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        showResults();
        setDevice(p); setOrigin(p); setArea(null); setAreaLabel(""); setScope(null); setQuery(""); setLocating(false);
        fitNear(p);
      },
      () => { setLocating(false); setNote("We could not get your location. Search for a city instead."); },
      { enableHighAccuracy: false, timeout: 10000, maximumAge: 600000 }
    );
  }

  // ---- map ----
  const fitBox = useCallback((b: Box) => {
    mapRef.current?.fitBounds([[b.w, b.s], [b.e, b.n]], { padding: mapPadding(), maxZoom: 14, duration: 700 });
  }, [mapPadding]);
  const fitNear = useCallback((p: Point) => {
    const near = base.map((v) => ({ v, d: miles(p, v) })).sort((a, b) => a.d - b.d);
    const within = near.filter((x) => x.d <= NEAR_MI).slice(0, 12);
    const pick = within.length >= 3 ? within : near.slice(0, 3);
    if (!pick.length) return;
    fitBox(boxOf([p, ...pick.map((x) => x.v)], 0.5));
  }, [base, fitBox]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (mapRef.current || !mapEl.current) return;
      const lib = await loadMaplibre();
      if (cancelled || !mapEl.current) return;
      libRef.current = lib;
      let map: maplibregl.Map;
      try {
        map = new lib.Map({ container: mapEl.current, style: STYLE_URL, bounds: [[US_BOX.w, US_BOX.s], [US_BOX.e, US_BOX.n]], fitBoundsOptions: { padding: 24 }, attributionControl: false });
      } catch {
        // No WebGL (some locked-down or older browsers): no map, but the list and city links still work.
        setMapFailed(true);
        return;
      }
      mapRef.current = map;
      map.addControl(new lib.NavigationControl({ showCompass: false }), "top-right");
      // Map credits are a text line under the list (required by OpenStreetMap and OpenFreeMap), not an (i) on the map.
      map.on("load", async () => {
        try {
          const ratio = Math.max(2, Math.ceil(window.devicePixelRatio || 1));
          const [bar, shop] = await Promise.all([rasterPin(PIN.bar, PIN_PX, ratio), rasterPin(PIN.shop, PIN_PX, ratio)]);
          map.addImage("pin-bar", bar, { pixelRatio: ratio });
          map.addImage("pin-shop", shop, { pixelRatio: ratio });
        } catch { /* the circles below still show if the pins cannot load */ }
        const pins = map.hasImage("pin-bar") && map.hasImage("pin-shop");
        const set = (id: string, prop: string, val: unknown) => { if (map.getLayer(id)) map.setPaintProperty(id, prop as never, val as never); };
        set("background", "background-color", DARK);
        set("water", "fill-color", "#1F211E");
        for (const id of ["place_city", "place_city_large", "place_town", "place_state", "place_suburb", "place_village", "place_other"]) set(id, "text-color", "#B9B8B0");
        map.addSource("venues", { type: "geojson", data: geoRef.current, cluster: true, clusterRadius: 44, clusterMaxZoom: 11 });
        map.addSource("me", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
        map.addLayer({ id: "clusters", type: "circle", source: "venues", filter: ["has", "point_count"],
          paint: { "circle-color": OLIVE, "circle-opacity": 0.92, "circle-stroke-color": DARK, "circle-stroke-width": 2, "circle-radius": ["step", ["get", "point_count"], 15, 10, 19, 50, 25] } });
        map.addLayer({ id: "cluster-count", type: "symbol", source: "venues", filter: ["has", "point_count"],
          layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": ["Noto Sans Bold"], "text-size": 12 }, paint: { "text-color": "#FFFFFF" } });
        map.addLayer({ id: "venue-hover", type: "circle", source: "venues", filter: ["==", ["get", "slug"], ""],
          paint: { "circle-radius": 12, "circle-color": "rgba(223,183,37,0.25)" } });
        // The selected place: a white halo under its pin, and the pin drawn larger on top.
        map.addLayer({ id: "venue-selected", type: "circle", source: "venues", filter: ["==", ["get", "slug"], ""],
          paint: { "circle-radius": pins ? 22 : 11, "circle-color": pins ? "rgba(255,255,255,0.9)" : ["case", ["==", ["get", "store"], 1], DARK, YELLOW], "circle-stroke-color": "#FFFFFF", "circle-stroke-width": pins ? 0 : 3 } });
        if (pins) {
          map.addLayer({ id: "venue-points", type: "symbol", source: "venues", filter: ["!", ["has", "point_count"]],
            layout: { "icon-image": ["case", ["==", ["get", "store"], 1], "pin-shop", "pin-bar"], "icon-allow-overlap": true, "icon-ignore-placement": true } });
        } else {
          map.addLayer({ id: "venue-points", type: "circle", source: "venues", filter: ["!", ["has", "point_count"]],
            paint: { "circle-radius": 7, "circle-color": ["case", ["==", ["get", "store"], 1], DARK, YELLOW],
              "circle-stroke-color": ["case", ["==", ["get", "store"], 1], YELLOW, DARK], "circle-stroke-width": ["case", ["==", ["get", "store"], 1], 3, 2] } });
        }
        if (pins) {
          map.addLayer({ id: "venue-selected-pin", type: "symbol", source: "venues", filter: ["==", ["get", "slug"], ""],
            layout: { "icon-image": ["case", ["==", ["get", "store"], 1], "pin-shop", "pin-bar"], "icon-size": 1.35, "icon-allow-overlap": true, "icon-ignore-placement": true } });
        }
        map.addLayer({ id: "venue-labels", type: "symbol", source: "venues", minzoom: 13.5, filter: ["!", ["has", "point_count"]],
          layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Regular"], "text-size": 12, "text-offset": [0, pins ? 1.5 : 1.1], "text-anchor": "top", "text-max-width": 9, "text-optional": true },
          paint: { "text-color": "#E6E4DA", "text-halo-color": DARK, "text-halo-width": 1.5 } });
        map.addLayer({ id: "venue-selected-label", type: "symbol", source: "venues", filter: ["==", ["get", "slug"], ""],
          layout: { "text-field": ["get", "name"], "text-font": ["Noto Sans Bold"], "text-size": 13, "text-offset": [0, pins ? 1.9 : 1.3], "text-anchor": "top", "text-allow-overlap": true },
          paint: { "text-color": "#FFFFFF", "text-halo-color": DARK, "text-halo-width": 2 } });
        map.addLayer({ id: "me-halo", type: "circle", source: "me", paint: { "circle-radius": 16, "circle-color": "rgba(255,255,255,0.18)" } });
        map.addLayer({ id: "me-dot", type: "circle", source: "me", paint: { "circle-radius": 7, "circle-color": "#FFFFFF", "circle-stroke-color": DARK, "circle-stroke-width": 2 } });
        map.on("click", "clusters", async (e) => {
          const f = e.features?.[0];
          if (!f) return;
          const zoom = await (map.getSource("venues") as maplibregl.GeoJSONSource).getClusterExpansionZoom(f.properties?.cluster_id);
          map.easeTo({ center: (f.geometry as GeoJSON.Point).coordinates as [number, number], zoom });
        });
        // A pin opens the place with its card reduced, so the map stays in view; tap the card for the rest.
        map.on("click", "venue-points", (e) => { const s = e.features?.[0]?.properties?.slug as string | undefined; if (s) openVenueRef.current(s, false, true); });
        map.on("click", (e) => {
          if (map.queryRenderedFeatures(e.point, { layers: ["venue-points", "clusters"] }).length) return;
          backToMapRef.current();
        });
        map.on("dragstart", () => backToMapRef.current());
        for (const id of ["clusters", "venue-points"]) {
          map.on("mouseenter", id, () => { map.getCanvas().style.cursor = "pointer"; });
          map.on("mouseleave", id, () => { map.getCanvas().style.cursor = ""; });
        }
        // A move by the visitor (drag, pinch, zoom buttons): the list follows the map.
        map.on("moveend", (e) => { if ((e as unknown as { originalEvent?: unknown }).originalEvent) followRef.current(); });
        readyRef.current = true;
        setMapReady(true);
      });
    })();
    return () => { cancelled = true; };
  }, []);
  const openVenueRef = useRef(openVenue);
  openVenueRef.current = openVenue;
  const backToMapRef = useRef(backToMap);
  backToMapRef.current = backToMap;

  // Points on the map follow the filters (not the area: the map shows everything around).
  const geojson = useMemo<GeoJSON.FeatureCollection>(() => ({
    type: "FeatureCollection",
    features: base.map((v) => ({ type: "Feature", geometry: { type: "Point", coordinates: [v.lng, v.lat] }, properties: { slug: v.slug, name: v.name, store: v.type === "store" ? 1 : 0 } })),
  }), [base]);
  useEffect(() => {
    geoRef.current = geojson;
    if (mapReady) (mapRef.current?.getSource("venues") as maplibregl.GeoJSONSource | undefined)?.setData(geojson);
  }, [geojson, mapReady]);
  useEffect(() => {
    if (!mapReady) return;
    (mapRef.current?.getSource("me") as maplibregl.GeoJSONSource | undefined)?.setData({ type: "FeatureCollection",
      features: device ? [{ type: "Feature", geometry: { type: "Point", coordinates: [device.lng, device.lat] }, properties: {} }] : [] });
  }, [device, mapReady]);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    map.setFilter("venue-selected", ["==", ["get", "slug"], selected ?? ""]);
    map.setFilter("venue-selected-label", ["==", ["get", "slug"], selected ?? ""]);
    if (map.getLayer("venue-selected-pin")) map.setFilter("venue-selected-pin", ["==", ["get", "slug"], selected ?? ""]);
    map.setFilter("venue-hover", ["==", ["get", "slug"], hovered ?? ""]);
  }, [selected, hovered, mapReady]);

  // Links: /find?in=chicago-il opens the map on that city, /find?in=arizona on the whole state.
  useEffect(() => {
    if (!venues || !pendingIn.current) return;
    const key = pendingIn.current;
    pendingIn.current = null;
    const vs = venues.filter((v) => cityKey(v) === key);
    const st = vs.length ? null : stateFromKey(key);
    const inState = st ? venues.filter((v) => v.region === st) : [];
    if (!vs.length && !inState.length) return;
    // With the map already up, pick() fits it to the city now; otherwise the first-view fit below does it.
    if (readyRef.current) initialFitDone.current = true;
    if (st) { pick({ kind: "state", label: STATE_NAMES[st], sub: "", key: `s:${st}`, box: boxOf(inState, 5), scope: st }); return; }
    pick({ kind: "city", label: placeLine(vs[0]), sub: "", key: `c:${key}`, box: boxOf(vs, 2), scope: key,
      center: { lat: vs.reduce((a, v) => a + v.lat, 0) / vs.length, lng: vs.reduce((a, v) => a + v.lng, 0) / vs.length } });
  }, [venues]); // eslint-disable-line react-hooks/exhaustive-deps

  // First view: near the visitor's rough city when we know it, else the lower 48.
  useEffect(() => {
    if (!mapReady || !venues || initialFitDone.current) return;
    initialFitDone.current = true;
    const sel = selected ? venues.find((v) => v.slug === selected) : null;
    if (sel) { mapRef.current?.jumpTo({ center: [sel.lng, sel.lat], zoom: 14 }); return; }
    // A city link (?in=) may have set the area before the map was ready.
    if (area) { fitBox(area); return; }
    if (origin) fitNear(origin);
  }, [mapReady, venues, origin, selected, fitNear, area, fitBox]);
  useEffect(() => { if (mapReady && ipPoint && !initialFitDone.current && venues) { initialFitDone.current = true; fitNear(ipPoint); } }, [ipPoint, mapReady, venues, fitNear]);

  // The list shows what is on the map after the visitor moves it. An open place stays open.
  function followMap() {
    const map = mapRef.current;
    if (!map) return;
    const b = map.getBounds();
    setArea({ w: b.getWest(), s: b.getSouth(), e: b.getEast(), n: b.getNorth() });
    setAreaLabel("this area");
    setScope(null);
    setSavedOnly(false);
    const c = map.getCenter();
    if (!device) setOrigin({ lat: c.lat, lng: c.lng });
    listRef.current?.scrollTo({ top: 0 });
  }
  const followRef = useRef(followMap);
  followRef.current = followMap;

  async function share(v: PublicVenue) {
    const url = `${window.location.origin}/find/${encodeURIComponent(v.slug)}${preview ? "?preview=venues" : ""}`;
    try {
      if (navigator.share) { await navigator.share({ title: v.name, text: `${v.name}, ${placeLine(v)}`, url }); return; }
      await navigator.clipboard.writeText(url);
      setCopied(true); setTimeout(() => setCopied(false), 2000);
    } catch { /* closed or refused */ }
  }

  // ---- render ----
  const total = venues?.length ?? 0;
  const states = new Set((venues ?? []).map((v) => v.region)).size;
  const sel = selected ? venues?.find((v) => v.slug === selected) ?? null : null;
  const selDist = sel && origin ? miles(origin, sel) : null;
  const otherLocations = sel && venues
    ? venues.filter((v) => v.slug !== sel.slug && chainKey(v) === chainKey(sel))
      .map((v) => ({ v, d: miles(origin ?? sel, v) })).sort((a, b) => a.d - b.d).slice(0, 6)
    : [];
  const buyLink = species && info[species]?.page ? (
    <Link className="f-orderlink" href={`/directory/${species}#grab-a-bottle`}><ParcelIcon size={14} /> order a bottle of {nameOf(species)}</Link>
  ) : null;
  const isSaved = (slug: string) => saved.includes(slug);
  const star = (slug: string, name: string) => (
    <button type="button" className={`f-star ${isSaved(slug) ? "on" : ""}`} aria-pressed={isSaved(slug)}
      aria-label={isSaved(slug) ? `Remove ${name} from saved` : `Save ${name}`} onClick={() => toggleSaved(slug)}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill={isSaved(slug) ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
    </button>
  );
  const visible = listed.slice(0, shown);

  const summary = !venues ? "Loading places…"
    : savedOnly ? `${listed.length} saved ${listed.length === 1 ? "place" : "places"}`
    : area ? `${listed.length.toLocaleString("en-US")} ${listed.length === 1 ? "place" : "places"} in ${areaLabel || "this area"}`
    : origin ? `${nearCount} within ${NEAR_MI} mi${device ? " of you" : ""} · nearest first`
    : `${listed.length.toLocaleString("en-US")} places`;

  const detail = sel ? (
    <div className="f-detail">
      <button type="button" className="f-back" onClick={closeVenue}>
        <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
        All places
      </button>
      <div className="f-dtitle"><h2>{sel.name}</h2>{star(sel.slug, sel.name)}</div>
      <p className="f-dmeta">
        {typeLabel(sel)}{sel.chain === "chain" ? " · Chain" : sel.chain === "independent" ? " · Independent" : ""}
        {selDist != null ? ` · ${fmtMiles(selDist)}` : ""}
      </p>
      {sel.address ? <p className="f-addr">{sel.address}</p> : <p className="f-addr">{placeLine(sel)}</p>}
      <a className="f-directions" href={directionsUrl(sel, apple)} target="_blank" rel="noopener noreferrer" data-track-group="venue-directions">
        Directions <Arrow />
      </a>
      <h3 className="f-dh">Agaves on their {sel.type === "store" ? "shelf" : "menu"}</h3>
      <ul className="f-species">
        {sel.species.map((s) => (
          <li key={s}><button type="button" className="f-sp" onClick={() => setAgaveCard(s)} aria-haspopup="dialog">{nameOf(s)}</button></li>
        ))}
      </ul>
      <p className="f-checked">{checkedLine(sel)}</p>
      {sel.tier === "website" ? <p className="f-tier">Confirmed from their own website.</p> : null}
      {hasOnlineShop(sel) ? <p className="f-onlineshop"><ParcelIcon size={14} /> Takes orders on their website. Ask them about delivery to your state.</p> : null}
      <div className="f-actions">
        {sel.website ? <a href={sel.website} target="_blank" rel="noopener noreferrer" data-track-group="venue-site">{hostOf(sel.website)} <Arrow /></a> : null}
        {sel.menuUrl ? <a href={sel.menuUrl} target="_blank" rel="noopener noreferrer" data-track-group="venue-menu">{sel.type === "store" ? "Their shop" : "Their menu"} <Arrow /></a> : null}
        <button type="button" onClick={() => share(sel)}>{copied ? "Link copied" : "Share"}</button>
      </div>
      {otherLocations.length ? (
        <div className="f-others">
          <h3 className="f-dh">Other locations</h3>
          <ul>
            {otherLocations.map(({ v, d }) => (
              <li key={v.slug}><button type="button" className="f-linkbtn" onClick={() => openVenue(v.slug)}>{v.address ?? placeLine(v)}</button> <span>{fmtMiles(d)}</span></li>
            ))}
          </ul>
        </div>
      ) : null}
      <p className="f-small">
        Menus and shelves change, so call ahead. <Link href={`/contact?venue=${encodeURIComponent(sel.slug)}`}>Report a problem</Link>
        {" · "}<Link href={`/find/add?venue=${encodeURIComponent(sel.slug)}${preview ? "&preview=venues" : ""}`}>Saw more agaves here? Add them</Link>
        {" · "}<Link href={`/find/list-your-place?venue=${encodeURIComponent(sel.slug)}${preview ? "&preview=venues" : ""}`}>Own this place? Keep your agave list current</Link>
      </p>
    </div>
  ) : null;

  const list = (
    <div className="f-listwrap" ref={listRef}>
      {loadError ? <p className="f-empty">The list could not load. Please try again in a moment.</p>
        : !venues ? <p className="f-empty">Loading places…</p>
        : listed.length === 0 ? (
          <div className="f-empty">
            <p>Nothing here yet{species ? ` that lists ${nameOf(species)}` : ""}.</p>
            {nearbyExtra > 0 ? <p>{nearbyExtra} nearby, outside {areaLabel.split(",")[0]}. <button type="button" className="f-linkbtn" onClick={() => setScope(null)}>Show them</button></p> : null}
            {nearestOverall ? (
              <p>
                The nearest is {fmtMiles(nearestOverall.d)} away in {placeLine(nearestOverall.v)}.{" "}
                <button type="button" className="f-linkbtn" onClick={() => { clearSearch(); openVenue(nearestOverall.v.slug); }}>Show it</button>
              </p>
            ) : null}
            {buyLink ? <p>Or {buyLink}.</p> : null}
            <p>Nothing here yet? Be the first to put {area && areaLabel ? areaLabel : "this spot"} on the map. <Link href={addHref}>Add a place</Link>.</p>
          </div>
        ) : (
          <>
            {!area && origin && nearestOverall && nearestOverall.d > 25 ? (
              <p className="f-far">The nearest place is {fmtMiles(nearestOverall.d)} away. We add more as we read more menus.{buyLink ? <> Or {buyLink}.</> : null}</p>
            ) : null}
            {nearbyExtra > 0 ? (
              <p className="f-far">
                {nearbyExtra} more nearby, outside {areaLabel.split(",")[0]}.{" "}
                <button type="button" className="f-linkbtn" onClick={() => setScope(null)}>Show them too</button>
              </p>
            ) : null}
            <ol className="f-rows">
              {visible.map(({ v, d, others }) => {
                const more = v.species.length - 3;
                return (
                  <li key={v.slug} className={`f-rowli ${hovered === v.slug ? "hover" : ""}`}
                    onMouseEnter={() => setHovered(v.slug)} onMouseLeave={() => setHovered(null)}>
                    <button type="button" className="f-row" onClick={() => openVenue(v.slug)} onFocus={() => setHovered(v.slug)} onBlur={() => setHovered(null)}>
                      <span className="f-rtop">
                        {/* eslint-disable-next-line @next/next/no-img-element -- the same pin as on the map */}
                        <img className="f-pin" src={v.type === "store" ? PIN.shop : PIN.bar} alt="" width={16} height={16} />
                        <span className="f-rname">{v.name}</span>
                        {d != null ? <span className="f-rdist">{fmtMiles(d)}</span> : null}
                      </span>
                      <span className="f-rmeta">{typeLabel(v)} · {placeLine(v)}{others ? ` · ${others + 1} locations` : ""}</span>
                    </button>
                    {/* Agave chips sit outside the row button so each can open its agave card. */}
                    <span className="f-rchips">
                      {v.species.slice(0, 3).map((s) => (
                        <button key={s} type="button" className="f-sp sm" aria-haspopup="dialog" onClick={() => setAgaveCard(s)}>{nameOf(s)}</button>
                      ))}
                      {more > 0 ? <button type="button" className="f-more-n" onClick={() => openVenue(v.slug)} aria-label={`${more} more agaves at ${v.name}`}>+{more}</button> : null}
                    </span>
                    {star(v.slug, v.name)}
                  </li>
                );
              })}
            </ol>
            {listed.length > shown ? <button type="button" className="f-showmore" onClick={() => setShown((n) => n + PAGE)}>Show more places</button> : null}
            <p className="f-suggestline">Know a place we missed? <Link href={addHref}>Add it in a minute</Link> · Run a bar or shop? <Link href={`/find/list-your-place${preview ? "?preview=venues" : ""}`}>Get on the map</Link></p>
            <p className="f-credit">
              Map <a href="https://openfreemap.org" target="_blank" rel="noopener noreferrer">OpenFreeMap</a>{" "}
              <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener noreferrer">© OpenMapTiles</a>, data{" "}
              <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">© OpenStreetMap contributors</a>. Places: Overture Maps.
            </p>
          </>
        )}
    </div>
  );

  // On phones the search bar floats over the map; on desktop it sits above the map and list.
  const searchBar = (
    <div className="f-bar" role="search">
      <div className="s-wrap">
        <div className="f-searchbox">
          <svg className="f-sicon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
          <input
            type="search"
            placeholder="City, state or place"
            aria-label="Search a city, state or place"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setSuggestOpen(true); if (!e.target.value) clearSearch(); }}
            onFocus={() => setSuggestOpen(true)}
            onBlur={() => setTimeout(() => setSuggestOpen(false), 150)}
            onKeyDown={(e) => {
              if (e.key === "Escape") { setSuggestOpen(false); return; }
              if (e.key !== "Enter") return;
              e.preventDefault();
              if (suggestions[0]) { pick(suggestions[0]); (e.target as HTMLInputElement).blur(); }
              else if (query.trim().length >= 2 && venues) { setSuggestOpen(false); setNote(`We have nothing for "${query.trim()}" yet. Try a nearby city or a state, or add a place you know.`); }
            }}
            autoComplete="off"
            role="combobox"
            aria-expanded={suggestOpen && suggestions.length > 0}
            aria-controls="f-suggest"
          />
          <button type="button" className="f-locbtn" onClick={locate} disabled={locating} aria-label={device ? "Using your location" : "Use my location"} title="Use my location">
            <svg width="20" height="20" viewBox="0 0 24 24" fill={device ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m3 11 19-9-9 19-2-8z" /></svg>
          </button>
          {suggestOpen && suggestions.length > 0 ? (
            <ul className="f-suggest" id="f-suggest" role="listbox">
              {suggestions.map((s) => (
                <li key={s.key} role="option" aria-selected="false">
                  <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => pick(s)}>
                    <b>{s.label}</b><span>{s.kind === "place" ? s.sub : `${s.kind === "city" ? "City" : "State"} · ${s.sub}`}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}
        </div>
        {/* The agave picker sits beside the search box (same row on phones), so the type chips below fit on one line. */}
        <button type="button" className="f-chip f-agavechip" aria-pressed={!!species} aria-expanded={agaveOpen} onClick={() => setAgaveOpen((o) => !o)}>
          <span>{species ? nameOf(species) : <><span className="f-hide-sm">Any agave</span><span className="f-show-sm">Agave</span></>}</span>
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <div className="f-chiprow" role="group" aria-label="Filters">
          {([["all", "All"], ["drink", "Bars and restaurants"], ["buy", "Shops"]] as [Kind, string][]).map(([k, label]) => (
            <button key={k} type="button" className="f-chip" aria-pressed={kind === k} onClick={() => setKind(k)}>{label}</button>
          ))}
          {saved.length ? (
            <button type="button" className="f-chip" aria-pressed={savedOnly} onClick={() => { setSavedOnly((x) => !x); if (selected) closeVenue(); }}>Saved ({saved.length})</button>
          ) : null}
        </div>
        {note ? <p className="f-note">{note}</p> : null}
      </div>
    </div>
  );

  return (
    <div className="f-root">
      <section className="f-intro">
        <div className="s-wrap">
          <h1>Find it near you</h1>
          <p>{venues ? `${total.toLocaleString("en-US")} bars, restaurants and shops in ${states} states pouring agaves beyond espadín.` : "Bars, restaurants and shops pouring agaves beyond espadín."}{" "}
            {/* DRAFT copy, pending Siona's sign-off. */}
            Found by people who go looking. Spot one we missed? <Link href={addHref}>Add a place</Link></p>
        </div>
      </section>

      {!isMobile ? searchBar : null}

      {agaveOpen ? (
        <div className="f-agave" role="dialog" aria-label="Choose an agave" onClick={(e) => e.target === e.currentTarget && setAgaveOpen(false)}>
          <div className="f-agave-in">
            <div className="f-agave-head">
              <b>Choose an agave</b>
              <button type="button" onClick={() => setAgaveOpen(false)} aria-label="Close">×</button>
            </div>
            <div className="f-agave-tools">
              <input type="search" placeholder="Search agaves" aria-label="Search agaves" value={agaveQuery} onChange={(e) => setAgaveQuery(e.target.value)} autoComplete="off" />
              <div className="f-sort" role="group" aria-label="Sort">
                <button type="button" aria-pressed={agaveSort === "az"} onClick={() => setAgaveSort("az")}>A to Z</button>
                <button type="button" aria-pressed={agaveSort === "rare"} onClick={() => setAgaveSort("rare")}>Rarest first</button>
              </div>
            </div>
            <ul>
              {!agaveQuery ? <li><button type="button" aria-pressed={!species} onClick={() => { setSpecies(""); setAgaveOpen(false); }}><i className="f-thumb none" aria-hidden="true" /><span className="f-agname">Any agave</span><b className="f-agn">{total}</b></button></li> : null}
              {pickerOptions.map((o) => (
                <li key={o.key}>
                  <button type="button" aria-pressed={species === o.key} onClick={() => { setSpecies(o.key); setAgaveOpen(false); setAgaveQuery(""); }}>
                    {/* eslint-disable-next-line @next/next/no-img-element -- small deck card thumbnails */}
                    {o.img ? <img className="f-thumb" src={o.img} alt="" loading="lazy" /> : <i className="f-thumb none" aria-hidden="true" />}
                    <span className="f-agname">{o.name}</span>{o.n <= RARE_MAX ? <em>Rare</em> : null}<b className="f-agn">{o.n}</b>
                  </button>
                </li>
              ))}
              {pickerOptions.length === 0 ? <li className="f-agave-none">No agave by that name on these lists yet.</li> : null}
            </ul>
          </div>
        </div>
      ) : null}

      {agaveCard ? (
        <AgaveCard slug={agaveCard} info={info} count={speciesCount[agaveCard] ?? 0} onClose={() => setAgaveCard(null)}
          primary={{ label: `Show only ${nameOf(agaveCard)}`, onClick: () => { const k = agaveCard; setAgaveCard(null); setSelected(null); setCardMin(false); setSpecies(k); } }} />
      ) : null}

      <section className="f-app" ref={appRef} aria-label="Places">
        {isMobile ? searchBar : null}
        <div className="f-mapbox">
          <div className="f-map" ref={mapEl} aria-hidden="true" />
          {mapFailed ? <p className="f-mapfail">The map cannot load in this browser. The list still shows every place.</p> : null}
          <p className="f-legend" aria-hidden="true">
            {/* eslint-disable-next-line @next/next/no-img-element -- the same pins as on the map */}
            <span><img className="f-pin" src={PIN.bar} alt="" width={18} height={18} /> Bar or restaurant</span>
            {/* eslint-disable-next-line @next/next/no-img-element -- the same pins as on the map */}
            <span><img className="f-pin" src={PIN.shop} alt="" width={18} height={18} /> Shop</span>
          </p>
        </div>
        <aside
          className={`f-panel ${dragH != null ? "dragging" : ""} ${isMobile && sel ? "card" : ""} ${isMobile && sel && cardMin ? "min" : ""}`}
          style={isMobile && !sel ? { height: sheetH } : undefined}
          aria-label={sel ? sel.name : "Places list"}
        >
          {isMobile && !sel ? (
            <div className="f-handle" onPointerDown={onDragStart} onPointerMove={onDragMove} onPointerUp={onDragEnd} onPointerCancel={onDragEnd}
              role="button" tabIndex={0} aria-label={snap === "full" ? "Collapse list" : "Expand list"}
              onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setSnap((s) => (s === "peek" ? "half" : s === "half" ? "full" : "peek")); } }}>
              <i aria-hidden="true" />
            </div>
          ) : null}
          {!sel ? (
            <div className="f-panel-head">
              <p className="f-summary">{summary}</p>
              {area ? <button type="button" className="f-linkbtn" onClick={clearSearch}>Clear</button> : null}
            </div>
          ) : null}
          {sel ? detail : list}
          {isMobile && sel && cardMin ? (
            <button type="button" className="f-cardopen" onClick={() => setCardMin(false)} aria-label={`Show details for ${sel.name}`} />
          ) : null}
        </aside>
      </section>
    </div>
  );
}
