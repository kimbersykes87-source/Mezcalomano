import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { BIZ_REDIRECT_PATH, bizAppId, bizScopes } from "@/lib/metrics/tiktok-business";

/** One-time (and yearly re-connect) link for the TikTok API for Business app. Logged-in admin only. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL("/admin/login?next=/api/tiktok/business/connect", request.url));
  const appId = bizAppId();
  if (!appId) return new NextResponse("TikTok Business is not configured (TIKTOK_BIZ_APP_ID missing).", { status: 500 });

  const state = randomBytes(16).toString("hex");
  const origin = new URL(request.url).origin;
  const url = new URL("https://www.tiktok.com/v2/auth/authorize/");
  url.searchParams.set("client_key", appId);
  url.searchParams.set("scope", bizScopes());
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", `${origin}${BIZ_REDIRECT_PATH}`);
  url.searchParams.set("state", state);

  const res = NextResponse.redirect(url.toString());
  res.cookies.set("mm_ttb_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/tiktok/business", maxAge: 600 });
  return res;
}
