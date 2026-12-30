import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { sendTestPin } from "@/lib/social-schedule/pinterest-test";

/** The "Send this pin to Pinterest" button on /admin/pinterest-test. Sandbox only: nothing is posted in public. */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(request: Request) {
  const back = (q: Record<string, string>) => {
    const url = new URL("/pinterest-test", request.url);
    for (const [k, v] of Object.entries(q)) url.searchParams.set(k, v);
    return NextResponse.redirect(url, 303);
  };
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL("/admin/login?next=/pinterest-test", request.url), 303);
  const id = (await request.formData()).get("id");
  if (typeof id !== "string" || !/^[0-9a-f-]{36}$/i.test(id)) return back({ error: "Pick a pin first." });
  try {
    return back({ pin: await sendTestPin(id) });
  } catch (err) {
    return back({ error: (err instanceof Error ? err.message : "Pinterest did not accept the pin.").slice(0, 200) });
  }
}
