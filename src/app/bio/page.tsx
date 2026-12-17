import type { Metadata } from "next";
import { after } from "next/server";
import { headers } from "next/headers";
import { randomBytes } from "node:crypto";
import Image from "next/image";
import SiteAnalytics from "@/components/SiteAnalytics";
import { bioPlatform, isOwnBrowser, logBioEvent } from "@/lib/bio";
import "./bio.css";

/**
 * Link in bio page for our social profiles: mezcalomano.com/bio?s=ig, ?s=tt, ?s=pin.
 * The shop is the hero (the one yellow button, it leaves the site); Find and the
 * agave directory sit underneath as olive tiles. No site header or footer, so it
 * fits one phone screen and loads fast in the Instagram and TikTok browsers.
 * Each open is logged as a 'view' in Supabase `bio_events`; the buttons go
 * through /bio/go/<target>, which logs the 'tap'. See src/lib/bio.ts.
 */

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: { absolute: "Mezcalómano: the Discovery Deck, Find and the agave directory" },
  description: "Shop the Discovery Deck, find mezcal near you, and meet the 40 agaves.",
  alternates: { canonical: "/bio" },
  robots: { index: false, follow: true },
  // Pinterest claim for mezcalomano.com/bio, so the Pinterest profile can link here (public code, not a secret).
  other: { "p:domain_verify": "6f9bf9bcb751fefa4b866396a728d019" },
};

const refHost = (r: string | null) => {
  try {
    return r ? new URL(r).hostname : "";
  } catch {
    return "";
  }
};

const Arrow = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M5 12h14M13 6l6 6-6 6" />
  </svg>
);

export default async function BioPage({ searchParams }: { searchParams: Promise<{ s?: string | string[] }> }) {
  const { s } = await searchParams;
  const h = await headers();
  // Pinterest's profile link can't carry ?s=pin (claimed URLs only), so a visit from pinterest.com counts as Pinterest.
  const fromPinterest = /(^|\.)pinterest\.[a-z.]+$/i.test(refHost(h.get("referer")));
  const platform = s ? bioPlatform(s) : fromPinterest ? "pin" : "other";
  const visitId = randomBytes(8).toString("hex");
  const own = isOwnBrowser(h.get("cookie"));

  if (!own) {
    const ua = h.get("user-agent") ?? "";
    const country = h.get("x-vercel-ip-country");
    const referer = h.get("referer");
    after(() => logBioEvent({ type: "view", visitId, platform, ua, country, referer }));
  }

  const go = (target: string) => `/bio/go/${target}?s=${platform}&v=${visitId}`;

  return (
    <main className="bio">
      <img className="bio-logo" src="/assets/brand/logos/mezcalomano_lockup_stacked_dark.svg" alt="Mezcalómano, Beyond Espadín" width={160} height={60} />

      <a className="bio-hero" href={go("shop")}>
        <Image
          className="bio-hero-img"
          src="/assets/photos/home_hero_mobile_1200x900.webp"
          alt="The Discovery Deck box on a spread of agave playing cards"
          width={1200}
          height={900}
          sizes="(max-width: 440px) 100vw, 440px"
          priority
        />
        <span className="bio-hero-body">
          <span className="bio-eyebrow">The Discovery Deck</span>
          <span className="bio-title">40 agaves. One deck.</span>
          <span className="bio-lede">Play cards, learn about mezcal.</span>
          <span className="bio-price">
            <strong>$29.99</strong>Free US shipping
          </span>
          <span className="bio-btn">
            Shop the deck
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M7 17 17 7M8 7h9v9" />
            </svg>
          </span>
          <span className="bio-fine">Ships in 2 business days. 30-day refunds.</span>
        </span>
      </a>

      <div className="bio-tiles">
        <a className="bio-tile" href={go("find")}>
          <span className="bio-go">
            <Arrow />
          </span>
          <span className="bio-art bio-art-map">
            <Image src="/assets/bio/find-map.webp" alt="" width={480} height={220} sizes="200px" />
          </span>
          <span className="bio-tile-title">Mezcal near you</span>
          <span className="bio-tile-text">Where you can find a bottle</span>
        </a>
        <a className="bio-tile" href={go("directory")}>
          <span className="bio-go">
            <Arrow />
          </span>
          <span className="bio-art">
            <Image src="/assets/matrix/cards/tobala.png" alt="" width={512} height={512} sizes="60px" />
          </span>
          <span className="bio-tile-title">Meet the 40 agaves</span>
          <span className="bio-tile-text">From Alto to Wocomahi</span>
        </a>
      </div>

      <p className="bio-foot">
        <a href="https://www.instagram.com/mezcalomano/" aria-label="Instagram">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="3" y="3" width="18" height="18" rx="5" />
            <circle cx="12" cy="12" r="4" />
            <circle cx="17.5" cy="6.5" r=".6" fill="currentColor" />
          </svg>
        </a>
        <a href="https://www.tiktok.com/@mezcalomano" aria-label="TikTok">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M19.59 6.69a4.83 4.83 0 0 1-3.77-4.25V2h-3.45v13.67a2.89 2.89 0 0 1-5.2 1.74 2.89 2.89 0 0 1 2.31-4.64 2.93 2.93 0 0 1 .88.13V9.4a6.84 6.84 0 0 0-1-.05A6.33 6.33 0 0 0 5 20.1a6.34 6.34 0 0 0 10.86-4.43v-7a8.16 8.16 0 0 0 4.77 1.52v-3.4a4.85 4.85 0 0 1-1-.1z" />
          </svg>
        </a>
        <a href="https://www.pinterest.com/mezcalomano/" aria-label="Pinterest">
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9" />
            <path d="M11 8.5c-1.8.4-3 1.9-3 3.6 0 1.2.5 2.1 1.3 2.4M12.5 8c2.2 0 3.5 1.5 3.5 3.3 0 2.2-1.2 3.9-2.9 3.9-.9 0-1.6-.7-1.4-1.6L10 21" />
          </svg>
        </a>
      </p>
      <p className="bio-tag">Beyond Espadín</p>
      <SiteAnalytics />
    </main>
  );
}
