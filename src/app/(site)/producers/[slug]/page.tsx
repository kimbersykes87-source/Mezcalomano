import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { bottlesForProducer, producerBySlug, usPrice, hostOf, seenDate } from "@/lib/bottles";
import { fetchAllSpecies } from "@/lib/species-list-server";
import { resolveMatrixImagePathForCommonName } from "@/lib/matrix-card-urls-server";
import { speciesDirectorySlug, toSlug } from "@/lib/slug";

type PageProps = { params: Promise<{ slug: string }> };

// Not live: the bottles work stays on its branch until it is complete (Kimber, 2026-12-08).
export const metadata: Metadata = { robots: { index: false, follow: false } };

export default async function ProducerPage({ params }: PageProps) {
  const { slug } = await params;
  const producer = producerBySlug(slug);
  if (!producer) notFound();
  const bottles = bottlesForProducer(producer.name);
  const species = await fetchAllSpecies();
  const bySlug = new Map(species.map((s) => [toSlug(s.common_name), s]));
  const agaves = producer.agaves.filter((a) => bySlug.has(a));
  const inUs = bottles.filter((b) => b.inUs).length;

  return (
    <main className="pr">
      <section className="d-sec">
        <p className="d-eyebrow">Producer</p>
        <h1 className="pr-h">{producer.name}</h1>
        {producer.knownBrand ? (
          <p className="sub">
            A mezcal brand we know of but have not yet seen on the shops we check, so it may not be sold in the US.
            {producer.expressions?.length ? ` Listed bottlings: ${producer.expressions.join(", ")}.` : ""}
          </p>
        ) : (
          <p className="sub">
            {bottles.length} {bottles.length === 1 ? "bottle" : "bottles"} from {agaves.length}{" "}
            {agaves.length === 1 ? "agave" : "agaves"} in the deck.{" "}
            {inUs === bottles.length ? "All sold in the US." : inUs === 0 ? "None sold in the US yet." : `${inUs} sold in the US.`}
          </p>
        )}
        <p className="pr-l">
          {producer.website ? (
            <a href={producer.website} target="_blank" rel="noopener noreferrer">
              Producer website
            </a>
          ) : null}
          <a
            href={producer.mezcalistas ?? `https://www.mezcalistas.com/?s=${encodeURIComponent(producer.name)}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            Reviews on Mezcalistas
          </a>
        </p>
      </section>

      <section className="d-sec">
        <h2>Agaves they bottle</h2>
        <ul className="pr-a">
          {agaves.map((a) => {
            const s = bySlug.get(a)!;
            const img = resolveMatrixImagePathForCommonName(s.common_name);
            return (
              <li key={a}>
                <a href={`/directory/${speciesDirectorySlug(s)}#bottles`}>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {img ? <img src={img} alt="" loading="lazy" /> : null}
                  <span className="notranslate" translate="no">
                    {s.common_name}
                  </span>
                </a>
              </li>
            );
          })}
        </ul>
      </section>

      <section className="d-sec bt">
        {bottles.length ? <h2>Bottles</h2> : null}
        <ul className="bt-g">
          {bottles.map((b) => {
            const buy = b.listings.find((l) => l.us && l.available) ?? b.listings.find((l) => l.us) ?? b.listings[0];
            const price = usPrice(b);
            return (
              <li key={b.id} className={`bt-c${b.inUs ? "" : " notus"}`}>
                <div className="bt-i">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  {b.image ? <img src={b.image} alt={`${b.producer} ${b.name} bottle`} loading="lazy" /> : null}
                  {b.image && b.imageCredit ? (
                    <span className="bt-cr">
                      Photo:{" "}
                      {b.imageSource ? (
                        <a href={b.imageSource} target="_blank" rel="noopener noreferrer">{b.imageCredit}</a>
                      ) : (
                        b.imageCredit
                      )}
                    </span>
                  ) : null}
              </div>
                <div className="bt-t">
                  <p className="bt-p">
                    {b.agaves.map((a) => bySlug.get(a)?.common_name ?? a.replace(/^x_/, "")).join(", ") || "Agave not named"}
                  </p>
                  <p className="bt-n">{b.name}</p>
                  <p className="bt-m">
                    {b.abv ? <span>{b.abv}% ABV</span> : null}
                    {b.maestro ? <span>Maestro: {b.maestro}</span> : null}
                  </p>
                  {b.inUs ? null : <p className="bt-flag">Not sold in the US yet</p>}
                </div>
                <div className="bt-b">
                  {buy ? (
                    <a href={buy.url} target="_blank" rel="noopener noreferrer">
                      {b.inUs ? (b.usAvailable ? "Buy" : "Sold out") : "See it"}
                      {price && b.inUs ? ` from $${Math.round(price)}` : ""}
                      <small>{hostOf(buy.url)}</small>
                    </a>
                  ) : null}
                  <small className="bt-s">Seen {seenDate(b.lastSeen)}</small>
                </div>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
