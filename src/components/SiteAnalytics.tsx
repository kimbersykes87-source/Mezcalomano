"use client";

import Script from "next/script";
import { Analytics } from "@vercel/analytics/next";
import { useEffect, useState } from "react";

/**
 * Site-wide analytics, added once in the root layout.
 *
 * 1. Cloudflare Web Analytics beacon (cookieless page views). Only renders when
 *    NEXT_PUBLIC_CF_BEACON_TOKEN is set, so local dev and previews stay quiet
 *    unless the variable is added there. The token is public by design (it is
 *    visible in the page source), so it is not a secret.
 * 2. Google Analytics 4 (gtag.js). Only renders when NEXT_PUBLIC_GA_MEASUREMENT_ID
 *    is set (Production only in Vercel). The measurement ID is public by design.
 *    GA4 enhanced measurement counts App Router page changes on its own.
 *    The same gtag.js also carries the Google Ads tag when
 *    NEXT_PUBLIC_GOOGLE_ADS_ID is set (AW-..., Production only; public by design).
 * 3. Vercel Web Analytics (<Analytics />). Cookieless page views, read by the admin
 *    dashboard through Vercel's analytics API. Only loads on this component's
 *    not-ignored path, so own browsers stay out. Previews and local dev are
 *    recorded under the "preview" environment and filtered out of the dashboard.
 * 4. Outbound link click counter. Any click on a link that leaves
 *    mezcalomano.com is sent to /api/track with navigator.sendBeacon, which
 *    saves it to the Supabase `events` table. Links can add
 *    data-track-species and data-track-group for directory reporting.
 * 5. Campaign visits. When a page is opened with utm_campaign in the address
 *    (for example the Christmas letter link), one "campaign_landing" is sent to
 *    /api/track, and any later click to another site in that same visit is
 *    sent as "campaign_click". A random visit id lives in this tab's
 *    sessionStorage only (no cookie, cleared when the tab closes), so a reload
 *    is not counted twice and a shop click can be tied to its landing.
 *    Read by the "Campaign links" card on the admin dashboard.
 * 6. Own-browser switch. Open mezcalomano.com/?ignore=1 once in a browser to
 *    stop it being counted anywhere (page views, GA4, clicks, and the shop if the
 *    theme snippet is added); ?ignore=0 turns counting back on. It sets a plain
 *    cookie `mm_ignore=1` on .mezcalomano.com, only in that browser.
 */

const IGNORE_COOKIE = "mm_ignore";

function readIgnore(): boolean {
  const params = new URLSearchParams(window.location.search);
  const flag = params.get("ignore");
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  const domain = window.location.hostname.endsWith("mezcalomano.com") ? "; Domain=.mezcalomano.com" : "";
  if (flag === "1") document.cookie = `${IGNORE_COOKIE}=1; Max-Age=31536000; Path=/; SameSite=Lax${domain}${secure}`;
  if (flag === "0") document.cookie = `${IGNORE_COOKIE}=; Max-Age=0; Path=/; SameSite=Lax${domain}${secure}`;
  if (flag === "0") return false;
  return flag === "1" || document.cookie.split("; ").includes(`${IGNORE_COOKIE}=1`);
}

const CF_BEACON_TOKEN = process.env.NEXT_PUBLIC_CF_BEACON_TOKEN?.trim() ?? "";
const GA_ID = process.env.NEXT_PUBLIC_GA_MEASUREMENT_ID?.trim() ?? "";
const ADS_ID = process.env.NEXT_PUBLIC_GOOGLE_ADS_ID?.trim() ?? "";
// One gtag.js loader serves every Google tag ID configured below.
const GTAG_IDS = [GA_ID, ADS_ID].filter(Boolean);

const OWN_HOSTS = new Set(["mezcalomano.com", "www.mezcalomano.com", "localhost"]);

function beacon(data: Record<string, unknown>) {
  const payload = JSON.stringify(data);
  try {
    if (navigator.sendBeacon) {
      navigator.sendBeacon("/api/track", new Blob([payload], { type: "application/json" }));
    } else {
      void fetch("/api/track", {
        method: "POST",
        body: payload,
        headers: { "Content-Type": "application/json" },
        keepalive: true,
      });
    }
  } catch {
    // Tracking must never get in the way of the visitor.
  }
}

const VISIT_KEY = "mm_campaign_visit";
type CampaignVisit = { visit: string; campaign: string; source: string | null; medium: string | null; content: string | null };

function readVisit(): CampaignVisit | null {
  try {
    const raw = sessionStorage.getItem(VISIT_KEY);
    return raw ? (JSON.parse(raw) as CampaignVisit) : null;
  } catch {
    return null;
  }
}

/** Logs one landing per visit when the address carries utm_campaign. */
function noteCampaignLanding() {
  const params = new URLSearchParams(window.location.search);
  const campaign = params.get("utm_campaign")?.trim().toLowerCase();
  if (!campaign) return;
  const existing = readVisit();
  if (existing?.campaign === campaign) return; // a reload or a second page of the same visit
  const visit: CampaignVisit = {
    visit: typeof crypto.randomUUID === "function" ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    campaign,
    source: params.get("utm_source"),
    medium: params.get("utm_medium"),
    content: params.get("utm_content"),
  };
  try {
    sessionStorage.setItem(VISIT_KEY, JSON.stringify(visit));
  } catch {
    // Private mode can refuse storage; the landing is still counted.
  }
  beacon({ type: "campaign_landing", ...visit, path: window.location.pathname, referrer: document.referrer || null });
}

function sendClick(anchor: HTMLAnchorElement) {
  let target: URL;
  try {
    target = new URL(anchor.href, window.location.href);
  } catch {
    return;
  }
  if (target.protocol !== "http:" && target.protocol !== "https:") return;
  if (OWN_HOSTS.has(target.hostname)) return;

  beacon({
    type: "outbound_click",
    path: window.location.pathname,
    url: target.href,
    species: anchor.dataset.trackSpecies || null,
    group: anchor.dataset.trackGroup || null,
    referrer: document.referrer || null,
  });

  const visit = readVisit();
  if (visit) beacon({ type: "campaign_click", ...visit, path: window.location.pathname, url: target.href });
}

export default function SiteAnalytics() {
  // null = not checked yet; nothing is loaded until we know this browser is not ignored.
  const [ignored, setIgnored] = useState<boolean | null>(null);

  useEffect(() => {
    // The cookie can only be read in the browser, so this has to run after mount.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setIgnored(readIgnore());
  }, []);

  useEffect(() => {
    if (ignored !== false) return;
    noteCampaignLanding();
  }, [ignored]);

  useEffect(() => {
    if (ignored !== false) return;
    const onClick = (event: MouseEvent) => {
      const el = event.target as Element | null;
      const anchor = el?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (anchor) sendClick(anchor);
    };
    // auxclick covers middle-click "open in new tab".
    document.addEventListener("click", onClick, { capture: true });
    document.addEventListener("auxclick", onClick, { capture: true });
    return () => {
      document.removeEventListener("click", onClick, { capture: true });
      document.removeEventListener("auxclick", onClick, { capture: true });
    };
  }, [ignored]);

  if (ignored !== false) return null;

  return (
    <>
      <Analytics />
      {CF_BEACON_TOKEN && (
        <Script
          id="cf-web-analytics"
          src="https://static.cloudflareinsights.com/beacon.min.js"
          strategy="afterInteractive"
          data-cf-beacon={JSON.stringify({ token: CF_BEACON_TOKEN, spa: true })}
        />
      )}
      {GTAG_IDS.length > 0 && (
        <>
          <Script id="ga-loader" src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(GTAG_IDS[0])}`} strategy="afterInteractive" />
          <Script id="ga-init" strategy="afterInteractive">
            {`window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());
${GTAG_IDS.map((id) => `gtag('config', ${JSON.stringify(id)});`).join("\n")}`}
          </Script>
        </>
      )}
    </>
  );
}
