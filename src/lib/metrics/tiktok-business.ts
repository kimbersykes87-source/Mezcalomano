import { serviceClient, type MetricRow } from "./store";
import { saveVideoDetails, ttExpectedUsername, type TikTokVideo } from "./tiktok";

/**
 * TikTok figures for @mezcalomano via TikTok API for Business (Accounts API),
 * app "Mezcalómano Dashboard" (approved 2026-12-14). Env: TIKTOK_BIZ_APP_ID,
 * TIKTOK_BIZ_SECRET (secret). Optional TIKTOK_BIZ_SCOPES to override the scopes
 * asked for on the consent screen.
 *
 * Richer than the sandbox Display API: per video reach, watch time, full watch
 * rate, new followers and profile visits. Once this is connected the nightly job
 * uses it instead of the sandbox app (see collectTiktok). Figures keep the same
 * metric names, so the dashboard history carries on.
 *
 * Every call answers HTTP 200 with { code, message, data }: code 0 means OK.
 * Access tokens last 24 hours; the job refreshes each night with the refresh token.
 */

export const BIZ_PROVIDER = "tiktok_business";
export const BIZ_REDIRECT_PATH = "/api/tiktok/business/callback";
export const bizScopes = () =>
  process.env.TIKTOK_BIZ_SCOPES?.trim() ||
  // The scopes the portal lists for this app (TikTok account holder authorization URL, 2026-12-16,
  // after the posting scope change was approved: adds video.publish and video.upload).
  "user.info.basic,user.info.username,user.info.stats,user.info.profile,user.account.type,user.insights,video.publish,video.upload,biz.spark.auth,video.list,video.insights";

const API = "https://business-api.tiktok.com/open_api/v1.3";

type Envelope<T> = { code?: number; message?: string; request_id?: string; data?: T };

type BizToken = {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  refresh_token_expires_in?: number;
  open_id?: string;
  scope?: string;
};

function appKeys() {
  const id = process.env.TIKTOK_BIZ_APP_ID?.trim();
  const secret = process.env.TIKTOK_BIZ_SECRET?.trim();
  if (!id || !secret) throw new Error("TIKTOK_BIZ_APP_ID or TIKTOK_BIZ_SECRET is not set");
  return { id, secret };
}

export const bizAppId = () => process.env.TIKTOK_BIZ_APP_ID?.trim() || "";

async function bizPost<T>(path: string, body: Record<string, string>): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  const json = (await res.json().catch(() => ({}))) as Envelope<T>;
  if (json.code !== 0 || !json.data) throw new Error(`TikTok Business ${path}: ${json.message || `HTTP ${res.status}`}`);
  return json.data;
}

async function bizGet<T>(path: string, token: string, params: Record<string, string>): Promise<T> {
  const url = new URL(`${API}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { "Access-Token": token }, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as Envelope<T>;
  if (json.code !== 0 || !json.data) throw new Error(`TikTok Business ${path}: ${json.message || `HTTP ${res.status}`}`);
  return json.data;
}

/** Swaps the one-time code from the consent screen for tokens. */
export async function bizTokenFromCode(code: string, redirectUri: string): Promise<BizToken> {
  const { id, secret } = appKeys();
  const t = await bizPost<BizToken>("/tt_user/oauth2/token/", {
    client_id: id,
    client_secret: secret,
    grant_type: "authorization_code",
    auth_code: code,
    redirect_uri: redirectUri,
  });
  if (!t.access_token) throw new Error("TikTok Business token: no access token returned");
  return t;
}

async function bizRefresh(refreshToken: string): Promise<BizToken> {
  const { id, secret } = appKeys();
  const t = await bizPost<BizToken>("/tt_user/oauth2/refresh_token/", {
    client_id: id,
    client_secret: secret,
    grant_type: "refresh_token",
    refresh_token: refreshToken,
  });
  if (!t.access_token) throw new Error("TikTok Business refresh: no access token returned");
  return t;
}

export async function saveBizTokens(t: BizToken, username: string) {
  const { error } = await serviceClient()
    .from("admin_tokens")
    .upsert({
      provider: BIZ_PROVIDER,
      account_id: t.open_id ?? null,
      account_name: username,
      token: t.access_token,
      expires_at: new Date(Date.now() + (t.expires_in ?? 86400) * 1000).toISOString(),
      refresh_token: t.refresh_token ?? null,
      refresh_expires_at: t.refresh_token_expires_in
        ? new Date(Date.now() + t.refresh_token_expires_in * 1000).toISOString()
        : null,
      refreshed_at: new Date().toISOString(),
    });
  if (error) throw new Error(`saving TikTok Business token: ${error.message}`);
}

type BizAccount = {
  username?: string;
  display_name?: string;
  followers_count?: number;
  following_count?: number;
  total_likes?: number;
  videos_count?: number;
};

export async function bizAccount(token: string, openId: string): Promise<BizAccount> {
  return bizGet<BizAccount>("/business/get/", token, {
    business_id: openId,
    fields: JSON.stringify(["username", "display_name", "followers_count", "following_count", "total_likes", "videos_count"]),
  });
}

type BizVideo = {
  item_id?: string;
  create_time?: string | number;
  thumbnail_url?: string;
  share_url?: string;
  caption?: string;
  video_views?: number;
  likes?: number;
  comments?: number;
  shares?: number;
  favorites?: number;
  reach?: number;
  video_duration?: number;
  total_time_watched?: number;
  average_time_watched?: number;
  full_video_watched_rate?: number;
  new_followers?: number;
  profile_views?: number;
  website_clicks?: number;
};

// video.list fields, then video.insights fields (watch time and actions).
const BASE_FIELDS = ["item_id", "create_time", "thumbnail_url", "share_url", "caption", "video_views", "likes", "comments", "shares", "favorites", "reach", "video_duration"];
const INSIGHT_FIELDS = ["total_time_watched", "average_time_watched", "full_video_watched_rate", "new_followers", "profile_views", "website_clicks"];

/** Up to 100 most recent posts, 20 a page. */
async function bizVideos(token: string, openId: string, fields: string[]): Promise<BizVideo[]> {
  const out: BizVideo[] = [];
  let cursor: number | undefined;
  for (let page = 0; page < 5; page++) {
    const params: Record<string, string> = { business_id: openId, fields: JSON.stringify(fields), max_count: "20" };
    if (cursor !== undefined) params.cursor = String(cursor);
    const data = await bizGet<{ videos?: BizVideo[]; cursor?: number; has_more?: boolean }>("/business/video/list/", token, params);
    for (const v of data.videos ?? []) if (v.item_id) out.push(v);
    if (!data.has_more || data.cursor === undefined) break;
    cursor = data.cursor;
  }
  return out;
}

export async function collectTiktokBusiness(): Promise<MetricRow[]> {
  const db = serviceClient();
  const { data, error } = await db
    .from("admin_tokens")
    .select("refresh_token, refresh_expires_at, account_name")
    .eq("provider", BIZ_PROVIDER)
    .maybeSingle();
  if (error) throw new Error(`loading TikTok Business token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("TikTok Business is not connected yet (open /api/tiktok/business/connect)");

  const t = await bizRefresh(data.refresh_token);
  if (!t.open_id) throw new Error("TikTok Business refresh: no account id returned");
  await saveBizTokens(t, data.account_name ?? ttExpectedUsername());

  const account = await bizAccount(t.access_token!, t.open_id);
  const rows: MetricRow[] = [
    { metric: "followers", value: account.followers_count ?? 0 },
    { metric: "following", value: account.following_count ?? 0 },
    { metric: "likes_total", value: account.total_likes ?? 0 },
    { metric: "videos", value: account.videos_count ?? 0 },
    { metric: "source_note", dimension: "TikTok API for Business", value: 1 },
  ];
  const refreshEnds = t.refresh_token_expires_in
    ? Date.now() + t.refresh_token_expires_in * 1000
    : data.refresh_expires_at
      ? new Date(data.refresh_expires_at).getTime()
      : null;
  if (refreshEnds) rows.push({ metric: "token_days_left", value: Math.max(0, Math.floor((refreshEnds - Date.now()) / 86_400_000)) });

  let videos: BizVideo[];
  try {
    videos = await bizVideos(t.access_token!, t.open_id, [...BASE_FIELDS, ...INSIGHT_FIELDS]);
  } catch (err) {
    // Without the video.insights scope TikTok refuses the whole call, so fall back to the basic figures.
    rows.push({ metric: "source_note", dimension: `watch time not available: ${err instanceof Error ? err.message : err}`, value: 1 });
    videos = await bizVideos(t.access_token!, t.open_id, BASE_FIELDS);
  }

  const totals = { views: 0, reach: 0, newFollowers: 0, profileViews: 0 };
  for (const v of videos) {
    const id = v.item_id!;
    const add = (metric: string, value: number | undefined) => {
      if (typeof value === "number" && Number.isFinite(value)) rows.push({ metric, dimension: id, value });
    };
    add("post_views", v.video_views ?? 0);
    add("post_likes", v.likes ?? 0);
    add("post_comments", v.comments ?? 0);
    add("post_shares", v.shares ?? 0);
    add("post_saves", v.favorites);
    add("post_reach", v.reach);
    add("post_duration", v.video_duration);
    add("post_avg_watch", v.average_time_watched);
    add("post_full_watch_rate", v.full_video_watched_rate);
    add("post_new_followers", v.new_followers);
    add("post_profile_views", v.profile_views);
    add("post_website_clicks", v.website_clicks);
    totals.views += v.video_views ?? 0;
    totals.reach += v.reach ?? 0;
    totals.newFollowers += v.new_followers ?? 0;
    totals.profileViews += v.profile_views ?? 0;
  }
  rows.push({ metric: "total_video_views", value: totals.views });
  rows.push({ metric: "total_reach", value: totals.reach });
  if (videos.some((v) => typeof v.new_followers === "number")) rows.push({ metric: "total_new_followers", value: totals.newFollowers });
  if (videos.some((v) => typeof v.profile_views === "number")) rows.push({ metric: "total_profile_views", value: totals.profileViews });

  try {
    await saveVideoDetails(
      videos.map(
        (v): TikTokVideo => ({
          id: v.item_id,
          title: v.caption,
          create_time: v.create_time === undefined ? undefined : Number(v.create_time),
          share_url: v.share_url,
          cover_image_url: v.thumbnail_url,
        })
      )
    );
  } catch (err) {
    rows.push({ metric: "source_note", dimension: `video details not saved: ${err instanceof Error ? err.message : err}`, value: 1 });
  }
  return rows;
}

/** A working access token and account id for posting: reuses the saved one while it has an hour left, else refreshes. */
export async function bizLiveToken(): Promise<{ token: string; openId: string }> {
  const db = serviceClient();
  const { data, error } = await db
    .from("admin_tokens")
    .select("token, account_id, expires_at, refresh_token, account_name")
    .eq("provider", BIZ_PROVIDER)
    .maybeSingle();
  if (error) throw new Error(`loading TikTok Business token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("TikTok Business is not connected yet (open /api/tiktok/business/connect)");
  const left = data.expires_at ? new Date(data.expires_at).getTime() - Date.now() : 0;
  if (data.token && data.account_id && left > 3600_000) return { token: data.token, openId: data.account_id };
  const t = await bizRefresh(data.refresh_token);
  if (!t.open_id || !t.access_token) throw new Error("TikTok Business refresh: no token or account id returned");
  await saveBizTokens(t, data.account_name ?? ttExpectedUsername());
  return { token: t.access_token, openId: t.open_id };
}

/** POST with the access token header (publishing endpoints). Returns the raw envelope data. */
export async function bizPostAuth<T>(path: string, token: string, body: Record<string, unknown>): Promise<T> {
  const res = await fetch(`${API}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "Access-Token": token },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as Envelope<T>;
  if (json.code !== 0 || !json.data) throw new Error(`TikTok Business ${path}: ${json.message || `HTTP ${res.status}`} (code ${json.code ?? "?"})`);
  return json.data;
}

/** Where scheduled videos are served from. TikTok only fetches a video from an address the app has proved it owns. */
const MEDIA_PREFIX = "https://media.mezcalomano.com/social/";

export type UrlProperty = { property_type?: number; url?: string; property_status?: number; signature?: string; file_name?: string };

/**
 * Ownership of MEDIA_PREFIX at TikTok. "add" returns a signature and file name: publish that file (its only content the
 * signature) straight under the prefix, then "verify". property_status 1 = verified, 2 = failed, try again.
 */
export async function bizUrlProperty(step: "list" | "add" | "verify"): Promise<UrlProperty[]> {
  const { id, secret } = appKeys();
  if (step === "list") {
    const url = new URL(`${API}/business/property/list/`);
    url.searchParams.set("app_id", id);
    url.searchParams.set("secret", secret);
    const res = await fetch(url, { cache: "no-store" });
    const json = (await res.json().catch(() => ({}))) as Envelope<{ url_property_info_list?: UrlProperty[] }>;
    if (json.code !== 0) throw new Error(`TikTok Business property list: ${json.message || `HTTP ${res.status}`} (code ${json.code ?? "?"})`);
    return json.data?.url_property_info_list ?? [];
  }
  const res = await fetch(`${API}/business/property/${step}/`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app_id: id, secret, url_property_meta: { property_type: 2, url: MEDIA_PREFIX } }),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as Envelope<{ url_property_info?: UrlProperty }>;
  if (json.code !== 0) throw new Error(`TikTok Business property ${step}: ${json.message || `HTTP ${res.status}`} (code ${json.code ?? "?"})`);
  return json.data?.url_property_info ? [json.data.url_property_info] : [];
}

export { bizGet };
