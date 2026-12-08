import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import AddPlaceForm from "@/components/AddPlaceForm";
import { agaveOptions, listedVenue } from "@/lib/venues-add";
import { venuesLayerOn } from "@/lib/venues-public";

// DRAFT title, description and copy, pending Siona's sign-off.
export async function generateMetadata(): Promise<Metadata> {
  return {
    title: "Get Your Bar or Shop on the Map: Find It Near You",
    description: "Pour or sell agaves beyond espadín? Get your bar, restaurant or shop on Find it near you. It's free, and it sends you people looking for exactly what you stock.",
    alternates: { canonical: "/find/list-your-place" },
    // Kept out of search engines until the switch is on.
    robots: venuesLayerOn() ? undefined : { index: false, follow: false },
  };
}

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function ListYourPlacePage({ searchParams }: PageProps) {
  const params = await searchParams;
  if (!venuesLayerOn() && params.preview !== "venues") notFound();
  const slug = typeof params.venue === "string" ? params.venue : undefined;
  const [agaves, venue] = await Promise.all([agaveOptions(), listedVenue(slug)]);

  return (
    <section className="c-main">
      <div className="s-wrap">
        <div>
          <p className="s-eyebrow">For bars, restaurants and shops</p>
          <h1>{venue ? "Keep your agave list current" : "Get your place on the map"}</h1>
          <p>
            Pour or sell more than espadín? Find it near you sends people to the places that stock exactly what they&apos;re looking
            for, from tobalá to tepextate. It&apos;s free.
          </p>
          <p>
            Tick the agaves you carry and add a link to your menu or shop, or a photo of it. We check every listing by hand, then
            your place goes on the map.
          </p>
          <p className="f-small">
            Just a fan of the place? <Link href={`/find/add${slug ? `?venue=${encodeURIComponent(slug)}` : ""}`}>Add it as a drinker</Link>.
          </p>
        </div>
        <div className="c-form">
          <AddPlaceForm kind="venue" agaves={agaves} venue={venue} />
        </div>
      </div>
    </section>
  );
}
