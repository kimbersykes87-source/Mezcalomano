import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { pinExpectedUsername, pinterestAccount, pinterestToken, PIN_REDIRECT_PATH, savePinterestTokens } from "@/lib/metrics/pinterest";

/** Pinterest returns here after approval: checks state and account, saves the tokens. Tokens are never shown or logged. */
export const dynamic = "force-dynamic";

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${body}</p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } }
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const expected = jar.get("mm_pin_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return page("Pinterest was not connected", "The approval did not complete. Please open the connect link again.", 400);
  }

  try {
    const t = await pinterestToken({
      grant_type: "authorization_code",
      code,
      redirect_uri: `${url.origin}${PIN_REDIRECT_PATH}`,
    });
    const acct = await pinterestAccount(t.access_token!);
    const username = (acct.username ?? "").toLowerCase();
    if (username !== pinExpectedUsername()) {
      return page("Wrong account", `This link only connects pinterest.com/${pinExpectedUsername()}. Nothing was saved.`, 403);
    }
    await savePinterestTokens(t, acct.username ?? "", acct.id ?? null);
    const res = page("Pinterest connected", `pinterest.com/${acct.username} is connected to the Mezcalómano dashboard. You can close this page.`);
    res.cookies.set("mm_pin_state", "", { path: "/api/pinterest", maxAge: 0 });
    return res;
  } catch (err) {
    console.error("[pinterest/callback]", err instanceof Error ? err.message : err);
    return page("Something went wrong", "Pinterest could not be connected. Please tell Kimber the time you tried.", 500);
  }
}
