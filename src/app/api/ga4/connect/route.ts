import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { ga4AuthUrl, GA4_REDIRECT_PATH } from "@/lib/metrics/ga4-oauth";

/** One-time link: sign in to Google as hola@ so the admin can read GA4. Logged-in admin only. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL("/admin/login?next=/api/ga4/connect", request.url));
  const state = randomBytes(16).toString("hex");
  const url = ga4AuthUrl(`${new URL(request.url).origin}${GA4_REDIRECT_PATH}`, state);
  if (!url) return new NextResponse("GA4 sign-in is not configured (GA4_OAUTH_CLIENT_ID / SECRET missing in Vercel).", { status: 500 });
  const res = NextResponse.redirect(url);
  res.cookies.set("mm_ga4_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/ga4", maxAge: 600 });
  return res;
}
