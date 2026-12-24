import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { adminEmail } from "@/lib/admin/auth";
import { emailFromIdToken, ga4TokenFromCode, GA4_REDIRECT_PATH, saveGa4Tokens } from "@/lib/metrics/ga4-oauth";

/** Google returns here after hola@ approves read-only GA4 access: checks state and account, saves the tokens. Tokens are never shown or logged. */
export const dynamic = "force-dynamic";

const page = (title: string, body: string, status = 200) =>
  new NextResponse(
    `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><body style="font-family:system-ui,sans-serif;max-width:32rem;margin:4rem auto;padding:0 1rem;line-height:1.5"><h1 style="font-size:1.4rem">${title}</h1><p>${body}</p></body>`,
    { status, headers: { "Content-Type": "text/html; charset=utf-8" } },
  );

export async function GET(request: Request) {
  const url = new URL(request.url);
  const code = url.searchParams.get("code");
  const state = url.searchParams.get("state");
  const jar = await cookies();
  const expected = jar.get("mm_ga4_state")?.value;
  if (!code || !state || !expected || state !== expected) {
    return page("GA4 was not connected", "The approval did not complete. Please open the connect link again.", 400);
  }
  try {
    const t = await ga4TokenFromCode(code, `${url.origin}${GA4_REDIRECT_PATH}`);
    const email = emailFromIdToken(t.id_token);
    if (email !== adminEmail()) {
      return page("Wrong account", `This link only connects ${adminEmail()}. Nothing was saved.`, 403);
    }
    await saveGa4Tokens(t, email);
    const res = page("GA4 connected", "The dashboard can now read Google Analytics, and Search Console if you ticked its box. Open the dashboard to see GA4 figures on the Campaign links card, and AI answers for Search Console. You can close this page.");
    res.cookies.set("mm_ga4_state", "", { path: "/api/ga4", maxAge: 0 });
    return res;
  } catch (err) {
    console.error("[ga4/callback]", err instanceof Error ? err.message : err);
    return page("Something went wrong", "GA4 could not be connected. Please tell Kimber the time you tried.", 500);
  }
}
