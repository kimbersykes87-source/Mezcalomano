import { after, NextResponse } from "next/server";
import { BIO_TARGETS, bioDestination, bioPlatform, isOwnBrowser, logBioEvent, VISIT_RE, type BioTarget } from "@/lib/bio";

/**
 * Buttons on the link in bio page: /bio/go/shop?s=ig&v=<visit id>.
 * Logs the tap to Supabase `bio_events`, then sends the visitor on: the shop
 * with UTMs, /find or /directory. Only those three targets exist, so this can
 * never redirect anywhere else. The redirect never waits for the log.
 */

export const dynamic = "force-dynamic";

export async function GET(request: Request, ctx: { params: Promise<{ target: string }> }) {
  const { target: raw } = await ctx.params;
  const target = raw.toLowerCase() as BioTarget;
  const url = new URL(request.url);
  const platform = bioPlatform(url.searchParams.get("s"));

  if (!BIO_TARGETS.includes(target)) {
    const res = NextResponse.redirect(new URL("/bio", url), 302);
    res.headers.set("X-Robots-Tag", "noindex, nofollow");
    return res;
  }

  if (!isOwnBrowser(request.headers.get("cookie"))) {
    const v = url.searchParams.get("v");
    const ua = request.headers.get("user-agent") ?? "";
    after(() =>
      logBioEvent({
        type: "tap",
        visitId: v && VISIT_RE.test(v) ? v : null,
        platform,
        target,
        ua,
        country: request.headers.get("x-vercel-ip-country"),
        referer: request.headers.get("referer"),
      }),
    );
  }

  const dest = bioDestination(target, platform);
  const res = NextResponse.redirect(dest.startsWith("/") ? new URL(dest, url) : dest, 302);
  res.headers.set("Cache-Control", "no-store");
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}
