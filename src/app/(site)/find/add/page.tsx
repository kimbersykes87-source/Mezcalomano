import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import AddPlaceForm from "@/components/AddPlaceForm";
import { agaveOptions, listedVenue } from "@/lib/venues-add";
import { venuesLayerOn } from "@/lib/venues-public";

// DRAFT title, description and copy, pending Siona's sign-off.
export const metadata: Metadata = {
  title: "Add a Place: Bars and Shops Pouring Agaves Beyond Espadín",
  description: "Spotted a bar, restaurant or shop with a real agave list? Add it to Find it near you in a minute and help the next person find it.",
  alternates: { canonical: "/find/add" },
  robots: { index: false, follow: true },
};

type PageProps = { searchParams: Promise<Record<string, string | string[] | undefined>> };

export default async function AddPlacePage({ searchParams }: PageProps) {
  const params = await searchParams;
  if (!venuesLayerOn() && params.preview !== "venues") notFound();
  const slug = typeof params.venue === "string" ? params.venue : undefined;
  const [agaves, venue] = await Promise.all([agaveOptions(), listedVenue(slug)]);

  return (
    <section className="c-main">
      <div className="s-wrap">
        <div>
          <p className="s-eyebrow">Find it near you</p>
          <h1>Add a place</h1>
          <p>
            We built this map because we&apos;re always hunting for a good agave list, at home and in every new city. It gets better
            every time someone adds a place.
          </p>
          <p>
            Spotted a bar, restaurant or shop pouring more than espadín? Snap the menu or shelf, tick the agaves you saw, and
            we&apos;ll check it before it goes on the map.
          </p>
          <p className="f-small">
            Run the place yourself? <Link href={`/find/list-your-place${slug ? `?venue=${encodeURIComponent(slug)}` : ""}`}>Get your place on the map</Link>.
          </p>
        </div>
        <div className="c-form">
          <AddPlaceForm kind="drinker" agaves={agaves} venue={venue} />
        </div>
      </div>
    </section>
  );
}
