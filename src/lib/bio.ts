import { isBotClick, pressDb } from "@/lib/press-links";

/**
 * Link in bio page: mezcalomano.com/bio?s=ig (Instagram), ?s=tt (TikTok),
 * ?s=pin (Pinterest). Server-only helpers shared by the page, the tap
 * redirect and the admin card. Logging never throws and never blocks.
 */

export const BIO_PLATFORMS: Record<string, { name: string; utm: string }> = {
  ig: { name: "Instagram", utm: "instagram" },
  tt: { name: "TikTok", utm: "tiktok" },
  pin: { name: "Pinterest", utm: "pinterest" },
  other: { name: "Other", utm: "bio" },
};

export type BioTarget = "shop" | "find" | "directory";
export const BIO_TARGETS: BioTarget[] = ["shop", "find", "directory"];

export const SHOP_PRODUCT_URL = "https://shop.mezcalomano.com/products/discovery-deck";

/** ?s=ig -> "ig"; anything unknown or missing -> "other". */
export function bioPlatform(raw: string | string[] | null | undefined): string {
  const v = (Array.isArray(raw) ? raw[0] : raw ?? "").toLowerCase().trim();
  return v in BIO_PLATFORMS ? v : "other";
}

/** Where a button goes. The shop carries UTMs so Shopify orders show they came from the bio link. */
export function bioDestination(target: BioTarget, platform: string): string {
  if (target === "find") return "/find";
  if (target === "directory") return "/directory";
  const p = new URLSearchParams({
    utm_source: BIO_PLATFORMS[platform]?.utm ?? "bio",
    utm_medium: "social",
    utm_campaign: "bio",
    utm_content: "shop",
  });
  return `${SHOP_PRODUCT_URL}?${p.toString()}`;
}

export const VISIT_RE = /^[a-z0-9]{8,24}$/;

/** Kimber's and Siona's own browsers carry mm_ignore=1 and are never logged. */
export function isOwnBrowser(cookieHeader: string | null): boolean {
  return (cookieHeader ?? "").split(/;\s*/).includes("mm_ignore=1");
}

export async function logBioEvent(e: {
  type: "view" | "tap";
  visitId: string | null;
  platform: string;
  target?: BioTarget;
  ua: string;
  country: string | null;
  referer: string | null;
}) {
  try {
    const db = pressDb();
    if (!db) {
      console.error("[bio] Missing Supabase env vars");
      return;
    }
    let referrerHost: string | null = null;
    try {
      referrerHost = e.referer ? new URL(e.referer).hostname.slice(0, 100) : null;
    } catch {
      referrerHost = null;
    }
    // A tap's referrer is our own /bio page, so only the user agent decides is_bot for taps.
    const isBot = e.type === "tap" ? isBotClick(e.ua) : isBotClick(e.ua, referrerHost);
    const { error } = await db.from("bio_events").insert({
      type: e.type,
      visit_id: e.visitId,
      platform: e.platform,
      target: e.target ?? null,
      is_bot: isBot,
      country: e.country ? e.country.slice(0, 2) : null,
      device: /mobile|iphone|android/i.test(e.ua) ? "mobile" : "desktop",
      referrer_host: referrerHost,
      user_agent: e.ua.slice(0, 200) || null,
    });
    if (error) console.error("[bio] Insert failed:", error.message);
  } catch (err) {
    console.error("[bio] Error:", err instanceof Error ? err.message : err);
  }
}
