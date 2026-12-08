import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { fetchAllSpecies } from "@/lib/species-list-server";
import { speciesDirectorySlug } from "@/lib/slug";
import { SITE_URL } from "@/lib/site-seo";
import { SPECIES_GROUPS, getPublicVenues, venuesLayerOn, type PublicVenue } from "@/lib/venues-public";
import {
  chainKey, checkedLine, cityKey, fmtMiles, hasOnlineShop, hostOf, miles, placeLine, typeLabel,
} from "@/lib/venues-shared";
import { ParcelIcon } from "@/components/VisitOrderIcons";
import DirectionsLink from "@/components/DirectionsLink";
import PlaceActions from "@/components/PlaceActions";

/*
 * A page for each place (/find/<place-slug>) and each city (/find/<city>-<state>, e.g. /find/chicago-il), so a
 * shared link shows a real preview and search engines can find them. Same switch as /find: until
 * NEXT_PUBLIC_VENUES_LAYER=1 only ?preview=venues opens them, and they are kept out of search engines.
 * DRAFT copy throughout, pending Siona's sign-off.
 */

type Params = { params: Promise<{ slug: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
type Found = { kind: "place"; venue: PublicVenue; all: PublicVenue[] } | { kind: "city"; key: string; label: string; venues: PublicVenue[]; all: PublicVenue[] };

async function resolve(slug: string): Promise<Found | null> {
  const { venues } = await getPublicVenues();
  const venue = venues.find((v) => v.slug === slug);
  if (venue) return { kind: "place", venue, all: venues };
  const inCity = venues.filter((v) => cityKey(v) === slug);
  if (inCity.length) return { kind: "city", key: slug, label: placeLine(inCity[0]), venues: inCity, all: venues };
  return null;
}

async function agaveNames(): Promise<Record<string, { name: string; page: boolean }>> {
  const out: Record<string, { name: string; page: boolean }> = {};
  for (const s of await fetchAllSpecies()) out[speciesDirectorySlug(s)] = { name: s.common_name, page: true };
  for (const [k, g] of Object.entries(SPECIES_GROUPS)) out[k] = { name: g.name, page: false };
  return out;
}

export async function generateMetadata({ params }: Params): Promise<Metadata> {
  const { slug } = await params;
  const f = await resolve(slug);
  if (!f) return {};
  const robots = venuesLayerOn() ? undefined : { index: false, follow: false };
  if (f.kind === "place") {
    const v = f.venue;
    const title = `${v.name}, ${placeLine(v)}: Agaves Beyond Espadín`;
    const description = `${typeLabel(v)} in ${placeLine(v)} with ${v.species.length} agaves beyond espadín on its ${v.type === "store" ? "shelf" : "menu"}. Directions, and when we last checked.`;
    return { title, description, alternates: { canonical: `/find/${v.slug}` }, robots, openGraph: { title, description, url: `/find/${v.slug}` } };
  }
  const title = `Agaves Beyond Espadín in ${f.label}`;
  const description = `${f.venues.length} bars, restaurants and shops in ${f.label} whose own menus or shelves list agaves other than espadín.`;
  return { title, description, alternates: { canonical: `/find/${f.key}` }, robots, openGraph: { title, description, url: `/find/${f.key}` } };
}

function ldJson(data: object) {
  // "<" escaped so a place name can never close the script tag.
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }} />;
}

export default async function FindSlugPage({ params, searchParams }: Params) {
  const { slug } = await params;
  const sp = await searchParams;
  const preview = sp.preview === "venues";
  if (!venuesLayerOn() && !preview) notFound();
  const f = await resolve(slug);
  if (!f) notFound();
  const names = await agaveNames();
  const q = preview ? "preview=venues" : "";
  const withQ = (path: string, extra = "") => { const s = [extra, q].filter(Boolean).join("&"); return s ? `${path}?${s}` : path; };
  const chip = (s: string) => {
    const n = names[s]?.name ?? s.replace(/_/g, " ");
    return <li key={s}>{names[s]?.page ? <Link className="f-sp" href={`/directory/${s}`}>{n}</Link> : <span className="f-sp">{n}</span>}</li>;
  };

  if (f.kind === "place") {
    const v = f.venue;
    const ck = cityKey(v);
    const others = f.all.filter((x) => x.slug !== v.slug && chainKey(x) === chainKey(v)).map((x) => ({ x, d: miles(v, x) })).sort((a, b) => a.d - b.d).slice(0, 6);
    const nearby = f.all.filter((x) => x.slug !== v.slug && chainKey(x) !== chainKey(v)).map((x) => ({ x, d: miles(v, x) })).filter((r) => r.d <= 25).sort((a, b) => a.d - b.d).slice(0, 5);
    const ldType = v.type === "store" ? "LiquorStore" : v.type === "bar" ? "BarOrPub" : "Restaurant";
    return (
      <article className="fp">
        {ldJson({ "@context": "https://schema.org", "@type": ldType, name: v.name, url: `${SITE_URL}/find/${v.slug}`,
          ...(v.address ? { address: v.address } : {}), geo: { "@type": "GeoCoordinates", latitude: v.lat, longitude: v.lng },
          ...(v.website ? { sameAs: v.website } : {}) })}
        <div className="s-wrap">
          <nav className="fp-crumbs" aria-label="Breadcrumb">
            <Link href={withQ("/find")}>Find it near you</Link>
            {ck ? <> <span aria-hidden="true">/</span> <Link href={withQ(`/find/${ck}`)}>{placeLine(v)}</Link></> : null}
          </nav>
          <h1>{v.name}</h1>
          <p className="fp-meta">{typeLabel(v)}{v.chain === "independent" ? " · Independent" : v.chain === "chain" ? " · Chain" : ""} · {placeLine(v)}</p>
          {v.address ? <p className="fp-addr">{v.address}</p> : null}
          <div className="fp-actions">
            <DirectionsLink venue={v} className="f-directions" />
            <Link className="fp-btn" href={withQ("/find", `venue=${encodeURIComponent(v.slug)}`)}>See it on the map</Link>
          </div>
          <h2 className="f-dh">Agaves on their {v.type === "store" ? "shelf" : "menu"}</h2>
          <ul className="f-species">{v.species.map(chip)}</ul>
          <p className="f-checked">{checkedLine(v)}</p>
          {v.tier === "website" ? <p className="f-tier">Confirmed from their own website.</p> : null}
          {hasOnlineShop(v) ? <p className="f-onlineshop"><ParcelIcon size={14} /> Takes orders on their website. Ask them about delivery to your state.</p> : null}
          <div className="f-actions">
            {v.website ? <a href={v.website} target="_blank" rel="noopener noreferrer" data-track-group="venue-site">{hostOf(v.website)}</a> : null}
            {v.menuUrl ? <a href={v.menuUrl} target="_blank" rel="noopener noreferrer" data-track-group="venue-menu">{v.type === "store" ? "Their shop" : "Their menu"}</a> : null}
            <PlaceActions slug={v.slug} name={v.name} line={placeLine(v)} />
          </div>
          {others.length ? (
            <section className="fp-sec">
              <h2 className="f-dh">Other locations</h2>
              <ul className="fp-list">{others.map(({ x, d }) => <li key={x.slug}><Link href={withQ(`/find/${x.slug}`)}><b>{x.address ?? placeLine(x)}</b><span>{fmtMiles(d)} away</span></Link></li>)}</ul>
            </section>
          ) : null}
          {nearby.length ? (
            <section className="fp-sec">
              <h2 className="f-dh">Nearby</h2>
              <ul className="fp-list">{nearby.map(({ x, d }) => <li key={x.slug}><Link href={withQ(`/find/${x.slug}`)}><b>{x.name}</b><span>{typeLabel(x)} · {fmtMiles(d)} away</span></Link></li>)}</ul>
            </section>
          ) : null}
          <p className="f-small">
            Menus and shelves change, so call ahead. <Link href={`/contact?venue=${encodeURIComponent(v.slug)}`}>Report a problem</Link>
            {" · "}<Link href={withQ("/find/add", `venue=${encodeURIComponent(v.slug)}`)}>Saw more agaves here? Add them</Link>
            {" · "}<Link href={withQ("/find/list-your-place", `venue=${encodeURIComponent(v.slug)}`)}>Own this place? Keep your agave list current</Link>
          </p>
        </div>
      </article>
    );
  }

  // City page.
  const count = new Map<string, number>();
  for (const v of f.venues) for (const s of v.species) count.set(s, (count.get(s) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  const sorted = [...f.venues].sort((a, b) => a.name.localeCompare(b.name));
  return (
    <article className="fp">
      <div className="s-wrap">
        <nav className="fp-crumbs" aria-label="Breadcrumb"><Link href={withQ("/find")}>Find it near you</Link></nav>
        <h1>Agaves beyond espadín in {f.label}</h1>
        <p className="fp-meta">{f.venues.length} {f.venues.length === 1 ? "place lists" : "bars, restaurants and shops list"} agaves other than espadín on their own menu or shelf.</p>
        <div className="fp-actions"><Link className="f-directions" href={withQ("/find", `in=${encodeURIComponent(f.key)}`)}>Open the map</Link></div>
        <h2 className="f-dh">Most listed here</h2>
        <ul className="f-species">{top.map(([s, n]) => (
          <li key={s}>{names[s]?.page ? <Link className="f-sp" href={`/directory/${s}`}>{names[s].name} <b className="f-spn">{n}</b></Link> : <span className="f-sp">{names[s]?.name ?? s} <b className="f-spn">{n}</b></span>}</li>
        ))}</ul>
        <h2 className="f-dh">Places</h2>
        <ul className="fp-list fp-cards">
          {sorted.map((v) => (
            <li key={v.slug}>
              <Link href={withQ(`/find/${v.slug}`)}>
                <b>{v.name}</b>
                <span>{typeLabel(v)}{v.address ? ` · ${v.address}` : ""}</span>
                <span className="fp-ag">{v.species.map((s) => names[s]?.name ?? s).join(", ")}</span>
              </Link>
            </li>
          ))}
        </ul>
        <p className="f-small">Know a place we missed? <Link href={withQ("/find/add")}>Add it in a minute</Link> · Run a bar or shop? <Link href={withQ("/find/list-your-place")}>Get on the map</Link></p>
      </div>
    </article>
  );
}
