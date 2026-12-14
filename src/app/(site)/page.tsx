/* eslint-disable @next/next/no-img-element -- LCP hero; CSS switches contain/cover by breakpoint */
import type { Metadata } from "next";
import Link from "next/link";
import JsonLd from "@/components/JsonLd";
import {
  DISCOVERY_DECK_PRODUCT_DESCRIPTION,
  DISCOVERY_DECK_PRODUCT_URL,
  HOME_META_DESCRIPTION,
  OG_IMAGE_PATH,
  SITE_URL,
} from "@/lib/site-seo";
import { SMALL_POURS_NAME, hasPublishedPosts, publishedPosts } from "@/lib/small-pours";

/** DRAFT pending Siona: Small Pours posts linked from the home page (the ones closest to page 1 on Google). */
const HOME_POSTS = [
  "artesanal-vs-ancestral-mezcal",
  "joven-reposado-anejo-mezcal",
  "how-long-does-agave-take-to-grow",
  "what-does-mezcal-taste-like",
];

const OG_IMAGE_ALT =
  "The Discovery Deck box beside the Sierra Negra card on a charcoal background";

const HOME_TITLE = "The Discovery Deck: Mezcal Playing Cards | Mezcalómano";

const discoveryDeckProductLd = {
  "@context": "https://schema.org",
  "@type": "Product",
  name: "The Discovery Deck",
  sku: "MM-1002",
  brand: { "@type": "Brand", name: "Mezcalómano" },
  description: DISCOVERY_DECK_PRODUCT_DESCRIPTION,
  image: SITE_URL + OG_IMAGE_PATH,
  url: DISCOVERY_DECK_PRODUCT_URL,
  offers: {
    "@type": "Offer",
    url: DISCOVERY_DECK_PRODUCT_URL,
    priceCurrency: "USD",
    price: "29.99",
    availability: "https://schema.org/InStock",
    itemCondition: "https://schema.org/NewCondition",
    // Same facts as the shop's Product JSON-LD (theme snippet mm-product-schema) and its shipping and refund policies.
    shippingDetails: {
      "@type": "OfferShippingDetails",
      shippingRate: { "@type": "MonetaryAmount", value: 0, currency: "USD" },
      shippingDestination: { "@type": "DefinedRegion", addressCountry: "US" },
      deliveryTime: {
        "@type": "ShippingDeliveryTime",
        handlingTime: { "@type": "QuantitativeValue", minValue: 0, maxValue: 2, unitCode: "DAY" },
        transitTime: { "@type": "QuantitativeValue", minValue: 3, maxValue: 7, unitCode: "DAY" },
      },
    },
    hasMerchantReturnPolicy: {
      "@type": "MerchantReturnPolicy",
      applicableCountry: "US",
      returnPolicyCountry: "US",
      returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
      merchantReturnDays: 30,
      returnMethod: "https://schema.org/ReturnByMail",
      returnFees: "https://schema.org/ReturnFeesCustomerResponsibility",
      refundType: "https://schema.org/FullRefund",
      itemCondition: "https://schema.org/NewCondition",
    },
  },
};

export const metadata: Metadata = {
  title: { absolute: HOME_TITLE },
  description: HOME_META_DESCRIPTION,
  alternates: { canonical: "/" },
  openGraph: {
    title: HOME_TITLE,
    description: HOME_META_DESCRIPTION,
    url: SITE_URL,
    images: [
      {
        url: OG_IMAGE_PATH,
        width: 1200,
        height: 630,
        alt: OG_IMAGE_ALT,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: HOME_TITLE,
    description: HOME_META_DESCRIPTION,
    images: [OG_IMAGE_PATH],
  },
};

type Feature = { quote?: string; outlet: string; title?: string; href: string };

// Lead card: title only for now. Add a `quote` and it shows above the title.
const FEATURED_LEAD: Feature = {
  outlet: "Mezcalistas",
  title: "Featured in the Mezcalistas 2026 Annual Mezcal Holiday Gift Guide",
  href: "https://www.mezcalistas.com/2026-annual-mezcal-holiday-gift-guide#:~:text=Half%20cheat%20sheet",
};

const FEATURED: Feature[] = [
  {
    quote: "Equal parts educational resource, tasting companion, and conversation starter.",
    outlet: "Gear Diary",
    href: "https://geardiary.com/2026/11/27/holiday-gift-guide-wine-and-spirits/#The_Mezcalomano_Discovery_Deck_Mezcal_Playing_Cards",
  },
  {
    quote: "If you or a friend loves mezcal this is a MUST HAVE!",
    outlet: "Adventure of a Foodie",
    href: "https://adventureofafoodie.substack.com/p/the-foodie-gift-guide#:~:text=Discovery%20card%20deck",
  },
  {
    quote: "Mezcal playing cards for the agave nerd.",
    outlet: "Mezcal Culture",
    href: "https://www.mezcalculture.com/learn/2026-christmas-gift-guide-for-mezcal-lovers#:~:text=playing%20cards%20for%20the%20agave%20nerd",
  },
  {
    quote: "Mezcal playing cards a cocktail lover would certainly delight in.",
    outlet: "Liven Design Co",
    href: "https://livendesignco.com/blog-2/2026/11/8/gifting-season-2026-gifts-for-the-cocktail-lover#:~:text=mezcal%20playing%20cards",
  },
];

function ReadLink({ href, outlet }: { href: string; outlet: string }) {
  return (
    <a className="h-read" href={href} target="_blank" rel="noopener" aria-label={`Read on ${outlet} (opens in a new tab)`}>
      Read
    </a>
  );
}

const HOME_HERO_SRC = "/assets/photos/Hero_New.webp";
const HOME_HERO_WIDTH = 713;
const HOME_HERO_HEIGHT = 769;
const HOME_HERO_ALT =
  "A Discovery Deck card standing on terracotta plaster, its agave back casting a long shadow on the wall.";

export default function HomePage() {
  const posts = hasPublishedPosts() ? publishedPosts() : [];
  const homePosts = HOME_POSTS.map((slug) => posts.find((e) => e.slug === slug)).filter(
    (e): e is (typeof posts)[number] => !!e,
  );
  return (
    <>
      <JsonLd data={discoveryDeckProductLd} />
      <section className="h-hero" aria-labelledby="home-landing-title">
        <div className="s-wrap">
          <div>
            <p className="s-eyebrow">The Discovery Deck</p>
            <h1 id="home-landing-title">
              <span>Life&apos;s too short for just one agave.</span>
              <span>So here are 40 in a deck of playing cards.</span>
              <span>Gift it or keep it.</span>
            </h1>
            <Link href="/buy" className="s-cta cta">
              Shop the Discovery Deck
            </Link>
          </div>
          <div className="h-photo">
            <img
              src={HOME_HERO_SRC}
              alt={HOME_HERO_ALT}
              width={HOME_HERO_WIDTH}
              height={HOME_HERO_HEIGHT}
              fetchPriority="high"
            />
          </div>
        </div>
      </section>

      <section className="h-press" aria-labelledby="home-featured">
        <div className="s-wrap">
          <h2 id="home-featured">What people are saying</h2>
          <ul className="h-press-grid">
            <li className="h-press-card h-press-lead">
              {FEATURED_LEAD.quote ? <blockquote>“{FEATURED_LEAD.quote}”</blockquote> : null}
              <h3>{FEATURED_LEAD.title}</h3>
              <ReadLink href={FEATURED_LEAD.href} outlet={FEATURED_LEAD.outlet} />
            </li>
            {FEATURED.map((f) => (
              <li key={f.outlet} className="h-press-card">
                <blockquote>“{f.quote}”</blockquote>
                <cite>{f.outlet}</cite>
                <ReadLink href={f.href} outlet={f.outlet} />
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section className="h-price" aria-label="Price and shipping">
        <div className="s-wrap">
          <strong>$29.99</strong>
          <p>
            Free US shipping. In stock and shipping now. Order by December 14 for US Christmas delivery.
            <span>Gift it to the friend who always orders espadín. Or keep it.</span>
          </p>
        </div>
      </section>

      <section className="h-feat" aria-label="What the deck does">
        <div className="s-wrap">
          <div className="grid">
            <div className="h-card">
              <i>40</i>
              <h2>Agaves in your hand</h2>
              <p>
                A deck of playing cards that introduces 40 kinds of mezcal and the agaves behind
                them. About 85% of mezcal is made from espadín. It&apos;s a great place to start,
                but there&apos;s a lot more to taste.
              </p>
            </div>
            <div className="h-card">
              <i>3</i>
              <h2>Notes on every card</h2>
              <p>
                Each agave card gives its local and species name, a memorable nickname, and a
                flavor compass for smoke, agave and fermentation.
              </p>
            </div>
            <div className="h-card">
              <i>QR</i>
              <h2>Scan to explore</h2>
              <p>
                A QR code on the box opens our online directory: where each agave grows and
                who&apos;s bottling it. And it&apos;s still a proper deck of cards, so deal a hand
                while you pour.
              </p>
            </div>
          </div>
        </div>
      </section>

      {homePosts.length > 0 ? (
        <section className="h-pours" aria-labelledby="home-pours">
          <div className="s-wrap">
            <h2 id="home-pours">From {SMALL_POURS_NAME}</h2>
            <ul>
              {homePosts.map((e) => (
                <li key={e.slug}>
                  <Link href={`/small-pours/${e.slug}`}>{e.title}</Link>
                </li>
              ))}
            </ul>
            <p>
              <Link href="/small-pours">All articles</Link>
            </p>
          </div>
        </section>
      ) : null}
    </>
  );
}
