import { pinterestAccount, pinterestCall, PIN_SANDBOX_API, PIN_SANDBOX_PROVIDER, type PinterestAccount } from "@/lib/metrics/pinterest";
import { serviceClient } from "@/lib/metrics/store";
import type { Post } from "./shared";

/**
 * Behind /admin/pinterest-test: sends a planned image pin to Pinterest's sandbox, so the pin flow can be tried (and filmed
 * for Pinterest's Standard access review) without posting anything in public. It only reads social_posts, never writes to it.
 */

type Board = { id: string; name: string };
export type TestPin = { id: string; title?: string | null; description?: string | null; link?: string | null; media?: { images?: Record<string, { url?: string }> } };

async function sandboxToken(): Promise<string | null> {
  const { data, error } = await serviceClient().from("admin_tokens").select("token, expires_at").eq("provider", PIN_SANDBOX_PROVIDER).maybeSingle();
  if (error) throw new Error(`loading the Pinterest test connection: ${error.message}`);
  if (!data?.token || (data.expires_at && new Date(data.expires_at).getTime() < Date.now())) return null;
  return data.token;
}

export async function testAccount(): Promise<PinterestAccount | null> {
  const token = await sandboxToken();
  return token ? pinterestAccount(token, PIN_SANDBOX_API) : null;
}

/** Planned image pins still to go out (the sandbox takes no video pins). */
export async function testablePins(): Promise<Post[]> {
  const { data, error } = await serviceClient()
    .from("social_posts")
    .select("*")
    .eq("platform", "pinterest")
    .eq("format", "pin_image")
    .in("status", ["waiting", "scheduled_in_app"])
    .gte("scheduled_at", new Date().toISOString())
    .order("scheduled_at", { ascending: true })
    .limit(6);
  if (error) throw new Error(error.message);
  return (data ?? []) as Post[];
}

/**
 * The sandbox cannot use our real boards but refuses a board with the same name as one, so test pins go to "<board> (test)",
 * made the first time it is needed and visible only to us.
 */
async function sandboxBoard(token: string, realName: string): Promise<string> {
  const name = `${realName} (test)`;
  let bookmark: string | null | undefined;
  for (let page = 0; page < 10; page++) {
    const q = new URLSearchParams({ page_size: "250", ...(bookmark ? { bookmark } : {}) });
    // Pinterest can return empty pages before the sandbox boards appear, so keep following the bookmark.
    const r = await pinterestCall<{ items?: Board[]; bookmark?: string | null }>(token, "GET", `/boards?${q}`, undefined, PIN_SANDBOX_API);
    const hit = r.items?.find((b) => b.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (hit) return hit.id;
    if (!r.bookmark) break;
    bookmark = r.bookmark;
  }
  return (await pinterestCall<Board>(token, "POST", "/boards", { name }, PIN_SANDBOX_API)).id;
}

export async function sendTestPin(postId: string): Promise<string> {
  const token = await sandboxToken();
  if (!token) throw new Error("Connect with Pinterest first.");
  const { data, error } = await serviceClient().from("social_posts").select("*").eq("id", postId).maybeSingle();
  if (error) throw new Error(error.message);
  const p = data as Post | null;
  if (!p || p.platform !== "pinterest" || p.format !== "pin_image" || !p.media[0]) throw new Error("That is not an image pin.");
  const pin = await pinterestCall<{ id: string }>(
    token,
    "POST",
    "/pins",
    {
      board_id: await sandboxBoard(token, p.board ?? "Mezcal 101"),
      title: p.title.slice(0, 100),
      description: p.caption.slice(0, 500),
      link: p.link ?? undefined,
      alt_text: p.alt_text?.slice(0, 500) ?? undefined,
      media_source: { source_type: "image_url", url: p.media[0] },
    },
    PIN_SANDBOX_API
  );
  return pin.id;
}

/** The pin read back from Pinterest, to show that it really arrived. */
export async function readTestPin(id: string): Promise<TestPin | null> {
  const token = await sandboxToken();
  if (!token || !/^\d+$/.test(id)) return null;
  return pinterestCall<TestPin>(token, "GET", `/pins/${id}`, undefined, PIN_SANDBOX_API);
}
