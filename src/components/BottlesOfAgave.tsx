"use client";

import { useMemo, useState } from "react";
import type { Bottle } from "@/lib/bottles";

/** Only what the card shows, so a big agave page stays light: the best listing and how many shops list it. */
export type Row = Pick<Bottle, "id" | "producer" | "name" | "agaves" | "abv" | "maestro" | "image" | "imageCredit" | "imageSource" | "inUs" | "usAvailable" | "status" | "lastSeen"> & {
  producerSlug: string | null;
  price: number | null;
  buy: { url: string } | null;
  shops: number;
};
type Filter = "all" | "us" | "notus";

const hostOf = (url: string) => {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url;
  }
};
const seen = (iso: string) => {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
};

/**
 * "Bottles of this agave": every bottle we have seen that names this agave, so a drinker who liked one can find
 * other producers to try. Not reviews: producer pages link out for those. Bottles not sold in the US are listed
 * and called out. Images are the producer's own; the agave card stands in when there is none.
 */
export default function BottlesOfAgave({
  name,
  cardImage,
  bottles,
  agaveNames,
  alsoKnown = [],
}: {
  name: string;
  cardImage: string | null;
  bottles: Row[];
  /** Producers from our own research with no bottle in the shop harvest yet. */
  alsoKnown?: { producer: string; producerSlug: string | null; url: string | null }[];
  /** slug -> common name, for ensamble labels. */
  agaveNames: Record<string, string>;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const [blends, setBlends] = useState(true);
  const [limit, setLimit] = useState(24);
  const counts = useMemo(
    () => ({
      all: bottles.length,
      us: bottles.filter((b) => b.inUs).length,
      notus: bottles.filter((b) => !b.inUs).length,
      producers: new Set(bottles.map((b) => b.producer)).size,
      single: bottles.filter((b) => b.agaves.length === 1).length,
    }),
    [bottles]
  );
  const shown = bottles.filter(
    (b) => (filter === "all" || (filter === "us" ? b.inUs : !b.inUs)) && (blends || b.agaves.length === 1)
  );
  if (bottles.length === 0 && alsoKnown.length === 0) return null;

  return (
    <section className="d-sec bt" id="bottles" aria-labelledby="bottles-title">
      <p className="d-eyebrow">Bottles</p>
      <h2 id="bottles-title">
        Bottles of <span className="notranslate" translate="no">{name}</span>
      </h2>
      <p className="sub">
        Liked one? Try another maker. {counts.all} {counts.all === 1 ? "bottle" : "bottles"} from {counts.producers}{" "}
        {counts.producers === 1 ? "producer" : "producers"}, {counts.single} made from{" "}
        <span className="notranslate" translate="no">{name}</span> alone.
      </p>
      <div className="bt-f" role="group" aria-label="Filter bottles">
        {(
          [
            ["all", `All ${counts.all}`],
            ["us", `Sold in the US ${counts.us}`],
            ["notus", `Not sold in the US yet ${counts.notus}`],
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} type="button" className={filter === k ? "on" : ""} aria-pressed={filter === k} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
        <label className="bt-x">
          <input type="checkbox" checked={blends} onChange={(e) => setBlends(e.target.checked)} /> Include ensambles
        </label>
      </div>
      <ul className="bt-g">
        {shown.slice(0, limit).map((b) => {
          const buy = b.buy;
          const others = b.agaves.filter((a) => a !== undefined && agaveNames[a] && agaveNames[a] !== name);
          return (
            <li key={b.id} className={`bt-c${b.inUs ? "" : " notus"}`}>
              <div className="bt-i">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {b.image ? <img src={b.image} alt={`${b.producer} ${b.name} bottle`} loading="lazy" /> : cardImage ? <img className="card" src={cardImage} alt="" loading="lazy" /> : null}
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
                  {b.producerSlug ? <a href={`/producers/${b.producerSlug}`}>{b.producer}</a> : b.producer}
                </p>
                <p className="bt-n">{b.name}</p>
                <p className="bt-m">
                  {others.length ? <span>Ensamble with {others.map((a) => agaveNames[a]).join(", ")}</span> : null}
                  {b.abv ? <span>{b.abv}% ABV</span> : null}
                  {b.maestro ? <span>Maestro: {b.maestro}</span> : null}
                </p>
                {b.inUs ? null : <p className="bt-flag">Not sold in the US yet</p>}
                {b.status === "may_be_discontinued" ? <p className="bt-flag dim">May be discontinued</p> : null}
              </div>
              <div className="bt-b">
                {buy ? (
                  <a href={buy.url} target="_blank" rel="noopener noreferrer" data-track-group={b.inUs ? "bottle-us" : "bottle-intl"}>
                    {b.inUs ? (b.usAvailable ? "Buy" : "Sold out") : "See it"}
                    {b.price && b.inUs ? ` from $${Math.round(b.price)}` : ""}
                    <small>
                      {hostOf(buy.url)}
                      {b.shops > 1 ? ` + ${b.shops - 1} more` : ""}
                    </small>
                  </a>
                ) : null}
                <small className="bt-s">Seen {seen(b.lastSeen)}</small>
              </div>
            </li>
          );
        })}
      </ul>
      {shown.length > limit ? (
        <button type="button" className="bt-more" onClick={() => setLimit((n) => n + 48)}>
          Show more ({shown.length - limit} to go)
        </button>
      ) : null}
      {shown.length === 0 && bottles.length ? <p className="sub">No bottles match these filters.</p> : null}
      {alsoKnown.length ? (
        <div className="bt-k">
          <h3>Also made by</h3>
          <p className="sub">
            Producers we know bottle <span className="notranslate" translate="no">{name}</span>, not on the shop shelves we
            check right now.
          </p>
          <ul>
            {alsoKnown.map((k) => (
              <li key={k.producer}>
                {k.producerSlug ? <a href={`/producers/${k.producerSlug}`}>{k.producer}</a> : k.producer}
                {k.url ? (
                  <>
                    {" "}
                    <a className="bt-kl" href={k.url} target="_blank" rel="noopener noreferrer">
                      {hostOf(k.url)}
                    </a>
                  </>
                ) : null}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
