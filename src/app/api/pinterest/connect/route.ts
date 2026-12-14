import { randomBytes } from "node:crypto";
import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { PIN_REDIRECT_PATH, PIN_SCOPES } from "@/lib/metrics/pinterest";

/** One-time (and re-connect) link: sends the account owner to Pinterest's consent screen. Logged-in admin only. */
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL("/admin/login?next=/api/pinterest/connect", request.url));
  const id = process.env.PINTEREST_APP_ID?.trim();
  if (!id) return new NextResponse("Pinterest is not configured (PINTEREST_APP_ID missing).", { status: 500 });

  const state = randomBytes(16).toString("hex");
  const origin = new URL(request.url).origin;
  const url = new URL("https://www.pinterest.com/oauth/");
  url.searchParams.set("client_id", id);
  url.searchParams.set("redirect_uri", `${origin}${PIN_REDIRECT_PATH}`);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", PIN_SCOPES);
  url.searchParams.set("state", state);

  const res = NextResponse.redirect(url.toString());
  res.cookies.set("mm_pin_state", state, { httpOnly: true, secure: true, sameSite: "lax", path: "/api/pinterest", maxAge: 600 });
  return res;
}
