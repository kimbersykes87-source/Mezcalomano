import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { ttExpectedUsername } from "@/lib/metrics/tiktok";
import { bizAccount, bizTokenFromCode, BIZ_REDIRECT_PATH, saveBizTokens } from "@/lib/metrics/tiktok-business";

/** TikTok returns here after @mezcalomano approves the Business app: checks state and account, saves the tokens. Tokens are never shown or logged. */
export const dynamic = "force-dynamic";

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${body}</p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code") || url.searchParams.get("auth_code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const expected = jar.get("mm_ttb_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return page("TikTok was not connected", "The approval did not complete. Please open the connect link again.", 400);
  }

  try {
    const t = await bizTokenFromCode(code, `${url.origin}${BIZ_REDIRECT_PATH}`);
    if (!t.open_id) throw new Error("no account id returned");
    const account = await bizAccount(t.access_token!, t.open_id);
    const username = (account.username ?? "").toLowerCase();
    if (username !== ttExpectedUsername()) {
      return page("Wrong account", `This link only connects @${ttExpectedUsername()}. Nothing was saved.`, 403);
    }
    await saveBizTokens(t, account.username ?? "");
    const res = page(
      "TikTok connected",
      `@${account.username} is connected to the Mezcalómano dashboard through TikTok API for Business. Figures arrive with the next nightly pull. You can close this page.`
    );
    res.cookies.set("mm_ttb_state", "", { path: "/api/tiktok/business", maxAge: 0 });
    return res;
  } catch (err) {
    console.error("[tiktok/business/callback]", err instanceof Error ? err.message : err);
    return page("Something went wrong", "TikTok could not be connected. Please tell Kimber the time you tried.", 500);
  }
}
