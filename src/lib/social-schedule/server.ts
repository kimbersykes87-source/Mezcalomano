import { serviceClient } from "@/lib/metrics/store";
import type { Reviewer } from "@/lib/social-review/shared";
import { editable, type Post } from "./shared";

const db = () => serviceClient();

function fail(error: { message: string } | null) {
  if (error) throw new Error(error.message);
}

/** Posts from two days ago onwards, plus anything that failed. */
export async function listPosts(): Promise<Post[]> {
  // 8 days back so the calendar can show the whole current week.
  const since = new Date(Date.now() - 8 * 86400_000).toISOString();
  const { data, error } = await db()
    .from("social_posts")
    .select("*")
    .or(`scheduled_at.gte.${since},status.eq.failed`)
    .order("scheduled_at", { ascending: true })
    .limit(1000);
  fail(error);
  return (data ?? []) as Post[];
}

export async function logAction(postId: string | null, who: string, action: string, detail?: string) {
  await db().from("social_post_log").insert({ post_id: postId, who, action, detail: detail?.slice(0, 2000) ?? null });
}

async function load(ids: string[]): Promise<Post[]> {
  const { data, error } = await db().from("social_posts").select("*").in("id", ids);
  fail(error);
  return (data ?? []) as Post[];
}

async function update(id: string, patch: Partial<Post>) {
  const { error } = await db()
    .from("social_posts")
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq("id", id);
  fail(error);
}

export type Action = "siona_ok" | "siona_undo" | "confirm" | "unconfirm" | "cancel" | "restore" | "retry" | "edit";

const COPY_FIELDS = ["title", "caption", "link", "alt_text", "board"] as const;

/**
 * Applies one action to some posts. Rules:
 * - Only Siona can give or take back her OK; only Kimber can confirm, and only after Siona's OK.
 * - Changing the words clears both; changing the time clears Kimber's confirm.
 */
export async function act(who: Reviewer, action: Action, ids: string[], patch?: Record<string, unknown>): Promise<{ changed: number; skipped: string[] }> {
  const posts = await load(ids);
  const skipped: string[] = [];
  let changed = 0;
  const now = new Date().toISOString();

  for (const p of posts) {
    const skip = (why: string) => skipped.push(`${p.title}: ${why}`);
    if (action === "siona_ok" || action === "siona_undo") {
      if (who !== "siona") { skip("only Siona can sign off copy"); continue; }
      if (!editable(p)) { skip("already posting or posted"); continue; }
      await update(p.id, action === "siona_ok" ? { siona_ok_at: now } : { siona_ok_at: null, confirmed_at: null });
    } else if (action === "confirm" || action === "unconfirm") {
      if (who !== "kimber") { skip("only Kimber can confirm"); continue; }
      if (!editable(p)) { skip("already posting or posted"); continue; }
      if (action === "confirm" && !p.siona_ok_at) { skip("needs Siona's OK first"); continue; }
      if (action === "confirm" && !p.media.length) { skip("no file attached yet"); continue; }
      await update(p.id, action === "confirm" ? { confirmed_at: now } : { confirmed_at: null });
    } else if (action === "cancel") {
      if (!editable(p)) { skip("already posting or posted"); continue; }
      await update(p.id, { status: "cancelled", confirmed_at: null });
    } else if (action === "restore") {
      if (p.status !== "cancelled") { skip("not cancelled"); continue; }
      await update(p.id, { status: "waiting" });
    } else if (action === "retry") {
      if (p.status !== "failed") { skip("not failed"); continue; }
      await update(p.id, { status: "waiting", error: null, container_id: null, attempts: 0 });
    } else if (action === "edit") {
      if (!editable(p)) { skip("already posting or posted"); continue; }
      const next: Partial<Post> = {};
      let wordsChanged = false;
      for (const f of COPY_FIELDS) {
        if (patch && f in patch) {
          const v = String(patch[f] ?? "").slice(0, f === "caption" ? 2200 : 500);
          if ((p[f] ?? "") !== v) { (next as Record<string, unknown>)[f] = v || (f === "caption" || f === "title" ? "" : null); wordsChanged = true; }
        }
      }
      if (patch && typeof patch.scheduled_at === "string") {
        const t = new Date(patch.scheduled_at);
        if (Number.isNaN(t.getTime())) { skip("bad time"); continue; }
        if (t.toISOString() !== new Date(p.scheduled_at).toISOString()) {
          next.scheduled_at = t.toISOString();
          next.confirmed_at = null;
        }
      }
      if (wordsChanged) { next.siona_ok_at = null; next.confirmed_at = null; }
      if (!Object.keys(next).length) continue;
      await update(p.id, next);
    }
    changed++;
    await logAction(p.id, who, action, patch ? JSON.stringify(patch) : undefined);
  }
  return { changed, skipped };
}
