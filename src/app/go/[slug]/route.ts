import { after, NextResponse } from "next/server";
import { isBotClick, pressDb } from "@/lib/press-links";

/**
 * Tracked links to our social profiles: mezcalomano.com/go/<source>-<target>,
 * for example /go/sig-ig (email signature, Instagram) or /go/sig-pin.
 *
 * Instagram, TikTok and Pinterest never tell us where a profile visit came
 * from, so links we place ourselves (email signatures first) go through here.
 * The click is logged to Supabase `social_clicks` and the visitor is sent
 * straight on to the profile. Only the three targets below are allowed, so
 * this can never be used to redirect anywhere else.
 *
 * No IP address or cookies are stored. Crawlers and mail link scanners are
 * kept but flagged is_bot. A browser carrying the mm_ignore=1 cookie (Kimber's
 * and Siona's own) is not logged. The redirect never waits for the log.
 */

export const dynamic = "force-dynamic";

const TARGETS: Record<string, string> = {
  ig: "https://www.instagram.com/mezcalomano/",
  tt: "https://www.tiktok.com/@mezcalomano",
  pin: "https://www.pinterest.com/mezcalomano/",
};

const SLUG = /^([a-z0-9]{2,20})-(ig|tt|pin)$/;

async function logClick(source: string, target: string, ua: string, country: string | null, referer: string | null) {
  try {
    const db = pressDb();
    if (!db) {
      console.error("[social-click] Missing Supabase env vars");
      return;
    }
    let referrerHost: string | null = null;
    try {
      referrerHost = referer ? new URL(referer).hostname.slice(0, 100) : null;
    } catch {
      referrerHost = null;
    }
    const { error } = await db.from("social_clicks").insert({
      source,
      target,
      is_bot: isBotClick(ua, referrerHost),
      country: country ? country.slice(0, 2) : null,
      device: /mobile|iphone|android/i.test(ua) ? "mobile" : "desktop",
      referrer_host: referrerHost,
      user_agent: ua.slice(0, 200) || null,
    });
    if (error) console.error("[social-click] Insert failed:", error.message);
  } catch (err) {
    console.error("[social-click] Error:", err instanceof Error ? err.message : err);
  }
}

export async function GET(request: Request, ctx: { params: Promise<{ slug: string }> }) {
  const { slug: raw } = await ctx.params;
  const match = SLUG.exec(raw.toLowerCase());

  if (!match) {
    const res = NextResponse.redirect("https://mezcalomano.com/", 302);
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  const [, source, target] = match;
  const own = (request.headers.get("cookie") ?? "").split(/;\s*/).includes("mm_ignore=1");
  if (!own) {
    const ua = request.headers.get("user-agent") ?? "";
    after(() =>
      logClick(source, target, ua, request.headers.get("x-vercel-ip-country"), request.headers.get("referer")),
    );
  }

  const res = NextResponse.redirect(TARGETS[target], 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
