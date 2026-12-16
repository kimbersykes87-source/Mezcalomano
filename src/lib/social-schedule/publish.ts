import { postMail, weeklyTo } from "@/lib/admin/weekly";
import { freshToken, GRAPH } from "@/lib/metrics/instagram";
import { pinterestCall, pinterestLiveToken } from "@/lib/metrics/pinterest";
import { serviceClient } from "@/lib/metrics/store";
import { bizGet, bizLiveToken, bizPostAuth } from "@/lib/metrics/tiktok-business";
import { logAction } from "./server";
import { PLATFORM_NAME, ukTime, type Post } from "./shared";

/**
 * The publisher. /api/cron/publish runs this every 5 minutes (Supabase pg_cron).
 *
 * A post is picked up only when route = 'api', Siona has OKed it and Kimber has confirmed it.
 * Work that needs processing time starts up to PREP_MINUTES early so the post goes live on time:
 *   Instagram: containers are created early; Meta processes the video; media_publish at the time.
 *   Pinterest video: the file is uploaded early; the pin is created at the time.
 *   TikTok and Pinterest image pins: one call at the time, then a status check on the next run.
 * A step that throws is retried on the next run; after MAX_ATTEMPTS it is marked failed and hola@ gets an email.
 */

const PREP_MINUTES = 30;
const MISSED_HOURS = 6;
const MAX_ATTEMPTS = 3;
const PER_RUN = 8;

const db = () => serviceClient();
const adminUrl = () => process.env.ADMIN_URL?.trim() || "https://admin.mezcalomano.com";

type Patch = Partial<Post>;
type Step = { patch: Patch; note: string } | null;

async function save(p: Post, patch: Patch) {
  const { error } = await db().from("social_posts").update({ ...patch, updated_at: new Date().toISOString() }).eq("id", p.id);
  if (error) throw new Error(`saving post ${p.id}: ${error.message}`);
}

// ---------- Instagram (Graph API, token from the admin connection) ----------

async function graphPost<T>(path: string, params: Record<string, string>): Promise<T> {
  const res = await fetch(`${GRAPH}${path}`, { method: "POST", body: new URLSearchParams(params), cache: "no-store" });
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string; code?: number } }) | null;
  if (!res.ok || !json || json.error) throw new Error(`Meta ${path}: ${json?.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}
async function graphGetTok<T>(path: string, token: string, fields: string): Promise<T> {
  const url = new URL(`${GRAPH}${path}`);
  url.searchParams.set("fields", fields);
  url.searchParams.set("access_token", token);
  const res = await fetch(url, { cache: "no-store" });
  const json = (await res.json().catch(() => null)) as (T & { error?: { message?: string } }) | null;
  if (!res.ok || !json || json.error) throw new Error(`Meta ${path}: ${json?.error?.message ?? `HTTP ${res.status}`}`);
  return json;
}

const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

type IgState = { children?: string[]; id?: string };

async function igStep(p: Post, now: number, due: number): Promise<Step> {
  const { token, igId } = await freshToken();
  const state: IgState = p.container_id ? JSON.parse(p.container_id) : {};

  if (p.status === "waiting") {
    if (!p.media.length) throw new Error("no media attached");
    if (p.format === "carousel") {
      if (p.media.length < 2 || p.media.length > 10) throw new Error("a carousel needs 2 to 10 files");
      const children: string[] = [];
      for (const u of p.media) {
        const c = await graphPost<{ id: string }>(`/${igId}/media`, {
          access_token: token,
          is_carousel_item: "true",
          ...(isVideo(u) ? { media_type: "VIDEO", video_url: u } : { image_url: u }),
        });
        children.push(c.id);
      }
      return { patch: { status: "preparing", container_id: JSON.stringify({ children }) }, note: `${children.length} slides sent to Meta` };
    }
    const params: Record<string, string> = { access_token: token, caption: p.caption };
    if (p.format === "reel") {
      // Agreed defaults (Kimber 16 Dec): Reels also show in the grid, and our own track gets a proper name.
      // Instagram lets the audio be renamed only once, so it is set here at upload.
      Object.assign(params, {
        media_type: "REELS",
        video_url: p.media[0],
        share_to_feed: "true",
        audio_name: "Mezcalómano original audio",
      });
      if (p.cover_url) params.cover_url = p.cover_url;
    } else {
      params.image_url = p.media[0];
      if (p.alt_text) params.alt_text = p.alt_text;
    }
    const c = await graphPost<{ id: string }>(`/${igId}/media`, params);
    return { patch: { status: "preparing", container_id: JSON.stringify({ id: c.id }) }, note: `container ${c.id}` };
  }

  // preparing: wait for Meta to finish processing, build the carousel, publish at the time.
  const statusOf = async (id: string) => (await graphGetTok<{ status_code?: string; status?: string }>(`/${id}`, token, "status_code,status"));
  if (!state.id && state.children) {
    for (const c of state.children) {
      const s = await statusOf(c);
      if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new FatalError(`slide failed at Meta: ${s.status ?? s.status_code}`);
      if (s.status_code !== "FINISHED") return null;
    }
    const parent = await graphPost<{ id: string }>(`/${igId}/media`, {
      access_token: token,
      media_type: "CAROUSEL",
      children: state.children.join(","),
      caption: p.caption,
    });
    return { patch: { container_id: JSON.stringify({ ...state, id: parent.id }) }, note: `carousel container ${parent.id}` };
  }
  if (!state.id) throw new Error("lost the container id");
  const s = await statusOf(state.id);
  if (s.status_code === "ERROR" || s.status_code === "EXPIRED") throw new FatalError(`Meta could not process it: ${s.status ?? s.status_code}`);
  if (s.status_code !== "FINISHED" || now < due) return null;
  const done = await graphPost<{ id: string }>(`/${igId}/media_publish`, { access_token: token, creation_id: state.id });
  let permalink: string | null = null;
  try {
    permalink = (await graphGetTok<{ permalink?: string }>(`/${done.id}`, token, "permalink")).permalink ?? null;
  } catch {
    /* the post is live; the link can be looked up later */
  }
  return { patch: { status: "published", external_id: done.id, permalink, published_at: new Date().toISOString() }, note: `posted ${done.id}` };
}

// ---------- TikTok (API for Business, owned account) ----------

async function ttStep(p: Post, now: number, due: number): Promise<Step> {
  const { token, openId } = await bizLiveToken();
  if (p.status === "waiting") {
    if (now < due) return null;
    if (!p.media[0]) throw new Error("no video attached");
    const body: Record<string, unknown> = {
      business_id: openId,
      video_url: p.media[0],
      // Kimber's posting defaults (16 Dec 2026): comments, duet and stitch on; no AI label;
      // "Your brand" (brand organic) disclosure only when the caption mentions the Deck.
      // 18+ is not an API option: it comes from the account-wide Audience controls setting.
      post_info: {
        caption: p.caption,
        disable_comment: false,
        disable_duet: false,
        disable_stitch: false,
        is_ai_generated: false,
        is_brand_organic: /\bdeck\b/i.test(p.caption),
        is_branded_content: false,
      },
    };
    if (p.cover_url) body.custom_thumbnail_url = p.cover_url;
    const r = await bizPostAuth<{ share_id?: string; publish_id?: string }>("/business/video/publish/", token, body);
    const id = r.share_id ?? r.publish_id;
    if (!id) throw new Error("TikTok gave no publish id");
    return { patch: { status: "publishing", container_id: id }, note: `sent to TikTok (${id})` };
  }
  const s = await bizGet<{ status?: string; post_ids?: string[]; reason?: string }>("/business/publish/status/", token, {
    business_id: openId,
    publish_id: p.container_id ?? "",
  });
  const st = (s.status ?? "").toUpperCase();
  if (st.includes("FAIL")) throw new FatalError(`TikTok rejected it: ${s.reason ?? st}`);
  if (st !== "PUBLISH_COMPLETE" && !s.post_ids?.length) return null;
  const postId = s.post_ids?.[0] ?? null;
  return {
    patch: {
      status: "published",
      external_id: postId,
      permalink: postId ? `https://www.tiktok.com/@mezcalomano/video/${postId}` : null,
      published_at: new Date().toISOString(),
    },
    note: `posted ${postId ?? ""}`,
  };
}

// ---------- Pinterest (API v5; pins are only public once the app has Standard access) ----------

async function boardId(token: string, name: string | null): Promise<string> {
  if (!name) throw new Error("no board set");
  if (/^\d+$/.test(name)) return name;
  const r = await pinterestCall<{ items?: { id: string; name: string }[] }>(token, "GET", "/boards?page_size=100");
  const hit = r.items?.find((b) => b.name.trim().toLowerCase() === name.trim().toLowerCase());
  if (!hit) throw new FatalError(`board "${name}" not found`);
  return hit.id;
}

async function pinStep(p: Post, now: number, due: number): Promise<Step> {
  const token = await pinterestLiveToken();
  const pinBody = async (media_source: Record<string, unknown>) => ({
    board_id: await boardId(token, p.board),
    title: p.title.slice(0, 100),
    description: p.caption.slice(0, 500),
    link: p.link ?? undefined,
    alt_text: p.alt_text?.slice(0, 500) ?? undefined,
    media_source,
  });
  const done = (id: string): Step => ({
    patch: { status: "published", external_id: id, permalink: `https://www.pinterest.com/pin/${id}/`, published_at: new Date().toISOString() },
    note: `pin ${id}`,
  });

  if (p.format === "pin_image") {
    if (now < due) return null;
    const pin = await pinterestCall<{ id: string }>(token, "POST", "/pins", await pinBody({ source_type: "image_url", url: p.media[0] }));
    return done(pin.id);
  }

  if (p.status === "waiting") {
    // Register the upload, then send the file to Pinterest's storage.
    const reg = await pinterestCall<{ media_id: string; upload_url: string; upload_parameters: Record<string, string> }>(token, "POST", "/media", {
      media_type: "video",
    });
    const file = await fetch(p.media[0], { cache: "no-store" });
    if (!file.ok) throw new Error(`could not read the video (HTTP ${file.status})`);
    const form = new FormData();
    for (const [k, v] of Object.entries(reg.upload_parameters)) form.append(k, v);
    form.append("file", new Blob([await file.arrayBuffer()], { type: "video/mp4" }));
    const up = await fetch(reg.upload_url, { method: "POST", body: form });
    if (!up.ok) throw new Error(`Pinterest upload failed (HTTP ${up.status})`);
    return { patch: { status: "preparing", container_id: reg.media_id }, note: `video uploaded (${reg.media_id})` };
  }
  const m = await pinterestCall<{ status?: string }>(token, "GET", `/media/${p.container_id}`);
  if (m.status === "failed") throw new FatalError("Pinterest could not process the video");
  if (m.status !== "succeeded" || now < due) return null;
  if (!p.cover_url) throw new FatalError("a video pin needs a cover image");
  const pin = await pinterestCall<{ id: string }>(
    token,
    "POST",
    "/pins",
    await pinBody({ source_type: "video_id", media_id: p.container_id, cover_image_url: p.cover_url })
  );
  return done(pin.id);
}

// ---------- the run ----------

class FatalError extends Error {}

async function failMail(p: Post, error: string) {
  const link = `${adminUrl()}/schedule`;
  const what = `${PLATFORM_NAME[p.platform]}: ${p.title}`;
  const subject = `Post failed: ${what}`;
  const text = `This scheduled post did not go out.\n\n${what}\nDue ${ukTime(p.scheduled_at)} UK\nError: ${error}\n\nRetry or fix it here: ${link}\n`;
  const html = `<p>This scheduled post did not go out.</p><p><strong>${what}</strong><br>Due ${ukTime(p.scheduled_at)} UK<br>Error: ${error.replace(/</g, "&lt;")}</p><p><a href="${link}">Open the schedule</a> to retry or fix it.</p>`;
  try {
    await postMail(weeklyTo(), { subject, html, text });
  } catch (err) {
    console.error("[publish] failure email not sent:", err instanceof Error ? err.message : err);
  }
}

export async function runPublisher(): Promise<{ handled: number; results: string[] }> {
  const now = Date.now();
  const horizon = new Date(now + PREP_MINUTES * 60_000).toISOString();
  const { data, error } = await db()
    .from("social_posts")
    .select("*")
    .eq("route", "api")
    .not("siona_ok_at", "is", null)
    .not("confirmed_at", "is", null)
    .in("status", ["waiting", "preparing", "publishing"])
    .lte("scheduled_at", horizon)
    .order("scheduled_at", { ascending: true })
    .limit(PER_RUN);
  if (error) throw new Error(error.message);

  const results: string[] = [];
  for (const p of (data ?? []) as Post[]) {
    const due = new Date(p.scheduled_at).getTime();
    const label = `${p.platform} ${p.title}`;
    try {
      if (p.status === "waiting" && now - due > MISSED_HOURS * 3600_000) throw new FatalError(`missed: it was due more than ${MISSED_HOURS} hours ago`);
      if (p.status !== "waiting" && now - due > 3 * 3600_000) throw new FatalError("still processing 3 hours after it was due");
      const step = p.platform === "instagram" ? await igStep(p, now, due) : p.platform === "tiktok" ? await ttStep(p, now, due) : await pinStep(p, now, due);
      if (!step) {
        results.push(`${label}: waiting`);
        continue;
      }
      await save(p, { ...step.patch, error: null, attempts: 0 });
      await logAction(p.id, "publisher", "step", step.note);
      results.push(`${label}: ${step.note}`);
    } catch (err) {
      const message = (err instanceof Error ? err.message : String(err)).slice(0, 500);
      const attempts = p.attempts + 1;
      const fatal = err instanceof FatalError || attempts >= MAX_ATTEMPTS;
      await save(p, fatal ? { status: "failed", error: message, attempts } : { error: message, attempts });
      await logAction(p.id, "publisher", fatal ? "failed" : "error", message);
      if (fatal) await failMail(p, message);
      results.push(`${label}: ${fatal ? "FAILED" : "error, will retry"}: ${message}`);
    }
  }
  return { handled: results.length, results };
}
