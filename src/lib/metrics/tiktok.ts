import { serviceClient, type MetricRow } from "./store";
import { BIZ_PROVIDER, collectTiktokBusiness } from "./tiktok-business";

/**
 * TikTok figures for @mezcalomano via TikTok for Developers (Login Kit +
 * Display API). Env: TIKTOK_CLIENT_KEY (not secret), TIKTOK_CLIENT_SECRET
 * (secret). Optional TIKTOK_EXPECTED_USERNAME (defaults to mezcalomano).
 *
 * Access tokens last 24 hours. The refresh token lasts 365 days from the first
 * approval and refreshing does not extend it, so @mezcalomano must approve again
 * once a year: the job saves `token_days_left` so the dashboard can warn early.
 *
 * Per video figures (views, likes, comments, shares) are saved like Instagram's,
 * keyed by video id. TikTok cover links expire after about 6 hours, so each new
 * cover is copied once into the public Storage bucket `tiktok-covers`.
 */

export const TT_SCOPES = "user.info.basic,user.info.profile,user.info.stats,video.list";
export const TT_REDIRECT_PATH = "/api/tiktok/callback";
export const ttExpectedUsername = () =>
  (process.env.TIKTOK_EXPECTED_USERNAME?.trim() || "mezcalomano").toLowerCase();

const API = "https://open.tiktokapis.com/v2";

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_expires_in?: number;
  open_id?: string;
  error?: string;
  error_description?: string;
};

export async function tiktokToken(params: Record<string, string>): Promise<TokenResponse> {
  const key = process.env.TIKTOK_CLIENT_KEY?.trim();
  const secret = process.env.TIKTOK_CLIENT_SECRET?.trim();
  if (!key || !secret) throw new Error("TIKTOK_CLIENT_KEY or TIKTOK_CLIENT_SECRET is not set");
  const res = await fetch(`${API}/oauth/token/`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", "Cache-Control": "no-cache" },
    body: new URLSearchParams({ client_key: key, client_secret: secret, ...params }),
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!json.access_token) throw new Error(`TikTok token: ${json.error_description || json.error || `HTTP ${res.status}`}`);
  return json;
}

export async function saveTiktokTokens(t: TokenResponse, username: string) {
  const { error } = await serviceClient()
    .from("admin_tokens")
    .upsert({
      provider: "tiktok",
      account_id: t.open_id ?? null,
      account_name: username,
      token: t.access_token,
      expires_at: new Date(Date.now() + (t.expires_in ?? 86400) * 1000).toISOString(),
      refresh_token: t.refresh_token ?? null,
      refresh_expires_at: t.refresh_expires_in ? new Date(Date.now() + t.refresh_expires_in * 1000).toISOString() : null,
      refreshed_at: new Date().toISOString(),
    });
  if (error) throw new Error(`saving TikTok token: ${error.message}`);
}

type UserInfo = {
  data?: {
    user?: {
      username?: string;
      follower_count?: number;
      following_count?: number;
      likes_count?: number;
      video_count?: number;
    };
  };
  error?: { code?: string; message?: string };
};

export async function tiktokUser(accessToken: string) {
  const res = await fetch(`${API}/user/info/?fields=username,follower_count,following_count,likes_count,video_count`, {
    headers: { Authorization: `Bearer ${accessToken}` },
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as UserInfo;
  if (json.error?.code && json.error.code !== "ok") throw new Error(`TikTok user info: ${json.error.message || json.error.code}`);
  return json.data?.user ?? {};
}

export type TikTokVideo = {
  id?: string;
  title?: string;
  video_description?: string;
  create_time?: number;
  share_url?: string;
  cover_image_url?: string;
  view_count?: number;
  like_count?: number;
  comment_count?: number;
  share_count?: number;
};

type VideoList = {
  data?: { videos?: TikTokVideo[]; cursor?: number; has_more?: boolean };
  error?: { code?: string; message?: string };
};

const VIDEO_FIELDS = "id,title,video_description,create_time,share_url,cover_image_url,view_count,like_count,comment_count,share_count";
const COVER_BUCKET = "tiktok-covers";

/** Up to 100 most recent public videos (TikTok pages 20 at a time, newest first). */
async function recentVideos(accessToken: string): Promise<TikTokVideo[]> {
  let cursor: number | undefined;
  const out: TikTokVideo[] = [];
  for (let page = 0; page < 5; page++) {
    const res = await fetch(`${API}/video/list/?fields=${VIDEO_FIELDS}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
      body: JSON.stringify(cursor ? { max_count: 20, cursor } : { max_count: 20 }),
    });
    const json = (await res.json().catch(() => ({}))) as VideoList;
    if (json.error?.code && json.error.code !== "ok") throw new Error(`TikTok videos: ${json.error.message || json.error.code}`);
    for (const v of json.data?.videos ?? []) if (v.id) out.push(v);
    if (!json.data?.has_more) break;
    cursor = json.data.cursor;
  }
  return out;
}

const londonDate = (unixSeconds: number) =>
  new Date(unixSeconds * 1000).toLocaleDateString("en-CA", { timeZone: "Europe/London" });

const shortTitle = (v: TikTokVideo) => {
  const t = (v.title || v.video_description || "").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t;
};

/** Saves title, date and link for each video, and copies the cover once (TikTok's cover link expires). */
export async function saveVideoDetails(videos: TikTokVideo[]): Promise<void> {
  const db = serviceClient();
  const { data: known } = await db.from("tiktok_videos").select("id, thumb");
  const hasThumb = new Set((known ?? []).filter((k) => k.thumb).map((k) => k.id as string));
  const rows = [];
  for (const v of videos) {
    let thumb: string | null = null;
    if (!hasThumb.has(v.id!) && v.cover_image_url) {
      try {
        const img = await fetch(v.cover_image_url);
        if (img.ok) {
          const path = `${v.id}.jpg`;
          const up = await db.storage
            .from(COVER_BUCKET)
            .upload(path, await img.arrayBuffer(), { contentType: img.headers.get("content-type") ?? "image/jpeg", upsert: true });
          if (!up.error) thumb = db.storage.from(COVER_BUCKET).getPublicUrl(path).data.publicUrl;
        }
      } catch (err) {
        console.error("[tiktok] cover:", err instanceof Error ? err.message : err);
      }
    }
    rows.push({
      id: v.id,
      title: shortTitle(v) || null,
      posted_on: v.create_time ? londonDate(v.create_time) : null,
      share_url: v.share_url ?? null,
      ...(thumb ? { thumb } : {}),
      updated_at: new Date().toISOString(),
    });
  }
  if (!rows.length) return;
  // defaultToNull false: rows without a new cover keep the saved one. Without it, a batch where only some rows
  // carry `thumb` writes null into the others and their covers vanish from the dashboard.
  const { error } = await db.from("tiktok_videos").upsert(rows, { onConflict: "id", defaultToNull: false });
  if (error) throw new Error(`saving TikTok videos: ${error.message}`);
}

export async function collectTiktok(): Promise<MetricRow[]> {
  // Once @mezcalomano has approved the Business API app, that richer source wins.
  const { data: biz } = await serviceClient()
    .from("admin_tokens")
    .select("refresh_token")
    .eq("provider", BIZ_PROVIDER)
    .maybeSingle();
  if (biz?.refresh_token) return collectTiktokBusiness();

  const { data, error } = await serviceClient()
    .from("admin_tokens")
    .select("refresh_token, account_name")
    .eq("provider", "tiktok")
    .maybeSingle();
  if (error) throw new Error(`loading TikTok token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("TikTok is not connected yet (open /api/tiktok/connect)");

  const t = await tiktokToken({ grant_type: "refresh_token", refresh_token: data.refresh_token });
  await saveTiktokTokens(t, data.account_name ?? "");

  const user = await tiktokUser(t.access_token!);
  const rows: MetricRow[] = [
    { metric: "followers", value: user.follower_count ?? 0 },
    { metric: "following", value: user.following_count ?? 0 },
    { metric: "likes_total", value: user.likes_count ?? 0 },
    { metric: "videos", value: user.video_count ?? 0 },
  ];
  if (t.refresh_expires_in) rows.push({ metric: "token_days_left", value: Math.floor(t.refresh_expires_in / 86400) });

  try {
    const videos = await recentVideos(t.access_token!);
    let total = 0;
    for (const v of videos) {
      total += v.view_count ?? 0;
      rows.push({ metric: "post_views", dimension: v.id, value: v.view_count ?? 0 });
      rows.push({ metric: "post_likes", dimension: v.id, value: v.like_count ?? 0 });
      rows.push({ metric: "post_comments", dimension: v.id, value: v.comment_count ?? 0 });
      rows.push({ metric: "post_shares", dimension: v.id, value: v.share_count ?? 0 });
    }
    rows.push({ metric: "total_video_views", value: total });
    try {
      await saveVideoDetails(videos);
    } catch (err) {
      rows.push({ metric: "source_note", dimension: `video details not saved: ${err instanceof Error ? err.message : err}`, value: 1 });
    }
  } catch (err) {
    rows.push({ metric: "source_note", dimension: `videos not available: ${err instanceof Error ? err.message : err}`, value: 1 });
  }
  return rows;
}
