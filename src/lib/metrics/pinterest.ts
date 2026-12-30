import { saveMetrics, serviceClient, type MetricRow } from "./store";

/**
 * Pinterest figures for pinterest.com/mezcalomano via the Pinterest API v5 (Trial access is enough:
 * we only read our own business account). Env: PINTEREST_APP_ID (not secret), PINTEREST_APP_SECRET
 * (secret). Optional PINTEREST_EXPECTED_USERNAME (defaults to mezcalomano).
 *
 * Access tokens last 30 days. The refresh token is a "continuous" one: it lasts 60 days, and every
 * refresh hands back a NEW refresh token (the old one is spent). The nightly job refreshes and saves
 * the new pair each time, so the link stays alive as long as the job runs at least every 60 days.
 * `token_days_left` is saved so the dashboard can warn if it ever gets close.
 *
 * What is saved:
 * - source `pinterest` (dated the day collected): followers, following, pins, boards, monthly_views,
 *   token_days_left, and per Pin figures for the last 90 days keyed by Pin id (post_views = impressions,
 *   post_likes = saves, post_comments = Pin clicks, post_shares = outbound clicks) so the Pin tiles can
 *   reuse the Instagram and TikTok tile code.
 * - source `pinterest_daily` (one set per UTC day Pinterest reports): impressions, saves, pin_clicks,
 *   outbound_clicks, engagements. Pinterest settles its figures a day or two late, so the last
 *   DAILY_WINDOW days are re-read every night and replaced.
 */

// Create Pin needs all four of boards:read, boards:write, pins:read and pins:write (Pinterest API reference, checked
// 2026-12-30). A reconnect at /api/pinterest/connect is needed after this list changes; boards:write was added 2026-12-30.
export const PIN_SCOPES = process.env.PINTEREST_SCOPES?.trim() || "user_accounts:read,pins:read,pins:write,boards:read,boards:write";
export const PIN_REDIRECT_PATH = "/api/pinterest/callback";
export const pinExpectedUsername = () => (process.env.PINTEREST_EXPECTED_USERNAME?.trim() || "mezcalomano").toLowerCase();

const API = "https://api.pinterest.com/v5";
/**
 * Pinterest's sandbox: same API, separate tokens, and its pins are visible only to us. While the app has Trial access
 * this is the only place it may create pins. Used by /admin/pinterest-test, never by the scheduler. No video pins.
 */
export const PIN_SANDBOX_API = "https://api-sandbox.pinterest.com/v5";
export const PIN_SANDBOX_PROVIDER = "pinterest_sandbox";
const DAILY_WINDOW = 30;
const MAX_PINS = 60;

type TokenResponse = {
  access_token?: string;
  expires_in?: number;
  refresh_token?: string;
  refresh_token_expires_in?: number;
  refresh_token_expires_at?: number;
  code?: number;
  message?: string;
};

export async function pinterestToken(params: Record<string, string>, api = API): Promise<TokenResponse> {
  const id = process.env.PINTEREST_APP_ID?.trim();
  const secret = process.env.PINTEREST_APP_SECRET?.trim();
  if (!id || !secret) throw new Error("PINTEREST_APP_ID or PINTEREST_APP_SECRET is not set");
  const res = await fetch(`${api}/oauth/token`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params),
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as TokenResponse;
  if (!json.access_token) throw new Error(`Pinterest token: ${json.message || `HTTP ${res.status}`}`);
  return json;
}

/** Seconds until the refresh token expires, from whichever field Pinterest sent. */
function refreshSecondsLeft(t: TokenResponse): number | null {
  if (t.refresh_token_expires_at) return t.refresh_token_expires_at - Math.floor(Date.now() / 1000);
  if (t.refresh_token_expires_in) return t.refresh_token_expires_in;
  return null;
}

export async function savePinterestTokens(t: TokenResponse, username: string, accountId: string | null, provider = "pinterest") {
  const left = refreshSecondsLeft(t);
  const { error } = await serviceClient()
    .from("admin_tokens")
    .upsert({
      provider,
      account_id: accountId,
      account_name: username,
      token: t.access_token,
      expires_at: new Date(Date.now() + (t.expires_in ?? 2592000) * 1000).toISOString(),
      refresh_token: t.refresh_token ?? null,
      refresh_expires_at: left !== null ? new Date(Date.now() + left * 1000).toISOString() : null,
      refreshed_at: new Date().toISOString(),
    });
  if (error) throw new Error(`saving Pinterest token: ${error.message}`);
}

async function get<T>(accessToken: string, path: string, query: Record<string, string> = {}, api = API): Promise<T> {
  const url = new URL(`${api}${path}`);
  for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` }, cache: "no-store" });
  const json = (await res.json().catch(() => ({}))) as T & { code?: number; message?: string };
  if (!res.ok) throw new Error(`Pinterest ${path}: ${json.message || `HTTP ${res.status}`}`);
  return json;
}

export type PinterestAccount = {
  id?: string;
  username?: string;
  account_type?: string;
  follower_count?: number;
  following_count?: number;
  pin_count?: number;
  board_count?: number;
  monthly_views?: number;
};

export const pinterestAccount = (accessToken: string, api = API) => get<PinterestAccount>(accessToken, "/user_account", {}, api);

type Analytics = Record<
  string,
  {
    daily_metrics?: { date?: string; data_status?: string; metrics?: Record<string, number> }[];
    summary_metrics?: Record<string, number>;
  }
>;

const utcDay = (offset = 0) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);

const DAILY_METRICS: [string, string][] = [
  ["IMPRESSION", "impressions"],
  ["SAVE", "saves"],
  ["PIN_CLICK", "pin_clicks"],
  ["OUTBOUND_CLICK", "outbound_clicks"],
  ["ENGAGEMENT", "engagements"],
];

/** Account totals per day for the last DAILY_WINDOW days, saved under `pinterest_daily`. Returns days saved. */
async function saveDaily(accessToken: string): Promise<number> {
  const json = await get<Analytics>(accessToken, "/user_account/analytics", {
    start_date: utcDay(-DAILY_WINDOW),
    end_date: utcDay(-1),
    metric_types: DAILY_METRICS.map(([k]) => k).join(","),
  });
  let saved = 0;
  for (const d of json.all?.daily_metrics ?? []) {
    // Only days Pinterest calls final or estimated; days before the account existed stay empty.
    if (!d.date || !d.metrics || !/^(READY|ESTIMATE)$/.test(d.data_status ?? "")) continue;
    const rows: MetricRow[] = DAILY_METRICS.filter(([k]) => d.metrics![k] !== undefined).map(([k, name]) => ({
      metric: name,
      value: Number(d.metrics![k]),
    }));
    if (!rows.length) continue;
    await saveMetrics(d.date, "pinterest_daily", rows);
    saved++;
  }
  return saved;
}

type ImageDetails = { url?: string; width?: number; height?: number };
type Pin = {
  id?: string;
  title?: string | null;
  description?: string | null;
  link?: string | null;
  created_at?: string;
  media?: { media_type?: string; cover_image_url?: string; images?: Record<string, ImageDetails> };
};

/** Up to MAX_PINS of our own Pins, newest first (Pinterest pages 100 at a time). */
async function ownPins(accessToken: string): Promise<Pin[]> {
  const out: Pin[] = [];
  let bookmark: string | undefined;
  for (let page = 0; page < 3 && out.length < MAX_PINS; page++) {
    const json = await get<{ items?: Pin[]; bookmark?: string | null }>(accessToken, "/pins", {
      page_size: "100",
      ...(bookmark ? { bookmark } : {}),
    });
    for (const p of json.items ?? []) if (p.id) out.push(p);
    if (!json.bookmark) break;
    bookmark = json.bookmark;
  }
  return out.slice(0, MAX_PINS);
}

const PIN_METRICS: [string, string][] = [
  ["IMPRESSION", "post_views"],
  ["SAVE", "post_likes"],
  ["PIN_CLICK", "post_comments"],
  ["OUTBOUND_CLICK", "post_shares"],
];

/** Each Pin's totals for the last 90 days (the longest Pinterest allows). */
async function pinFigures(accessToken: string, id: string): Promise<MetricRow[]> {
  const json = await get<Record<string, { summary_metrics?: Record<string, number> }>>(accessToken, `/pins/${id}/analytics`, {
    start_date: utcDay(-89),
    end_date: utcDay(0),
    metric_types: PIN_METRICS.map(([k]) => k).join(","),
  });
  const sum = json.all?.summary_metrics ?? {};
  return PIN_METRICS.map(([k, name]) => ({ metric: name, dimension: id, value: Number(sum[k] ?? 0) }));
}

const shortTitle = (p: Pin) => {
  const t = (p.title || p.description || "").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79).trimEnd()}…` : t;
};

const pinThumb = (p: Pin) => {
  const imgs = p.media?.images ?? {};
  return imgs["600x"]?.url || imgs["1200x"]?.url || imgs["400x300"]?.url || p.media?.cover_image_url || null;
};

/** Title, date, link and image for each Pin. Pinterest image links do not expire, so no copy is kept. */
async function savePinDetails(pins: Pin[]): Promise<void> {
  if (!pins.length) return;
  const rows = pins.map((p) => ({
    id: p.id,
    title: shortTitle(p) || null,
    posted_on: p.created_at ? new Date(p.created_at).toLocaleDateString("en-CA", { timeZone: "Europe/London" }) : null,
    link: p.link ?? null,
    media_type: p.media?.media_type ?? null,
    thumb: pinThumb(p),
    updated_at: new Date().toISOString(),
  }));
  const { error } = await serviceClient().from("pinterest_pins").upsert(rows, { onConflict: "id" });
  if (error) throw new Error(`saving Pinterest pins: ${error.message}`);
}

export async function collectPinterest(): Promise<MetricRow[]> {
  const { data, error } = await serviceClient()
    .from("admin_tokens")
    .select("refresh_token, account_name, account_id")
    .eq("provider", "pinterest")
    .maybeSingle();
  if (error) throw new Error(`loading Pinterest token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("Pinterest is not connected yet (open /api/pinterest/connect)");

  // The refresh token rotates: save the new pair straight away, before anything else can fail.
  const t = await pinterestToken({ grant_type: "refresh_token", refresh_token: data.refresh_token });
  await savePinterestTokens({ ...t, refresh_token: t.refresh_token ?? data.refresh_token }, data.account_name ?? "", data.account_id ?? null);
  const token = t.access_token!;

  const acct = await pinterestAccount(token);
  const rows: MetricRow[] = [
    { metric: "followers", value: acct.follower_count ?? 0 },
    { metric: "following", value: acct.following_count ?? 0 },
    { metric: "pins", value: acct.pin_count ?? 0 },
    { metric: "boards", value: acct.board_count ?? 0 },
    { metric: "monthly_views", value: acct.monthly_views ?? 0 },
  ];
  const left = refreshSecondsLeft(t);
  if (left !== null) rows.push({ metric: "token_days_left", value: Math.floor(left / 86400) });

  try {
    const days = await saveDaily(token);
    rows.push({ metric: "daily_days_saved", value: days });
  } catch (err) {
    rows.push({ metric: "source_note", dimension: `daily figures not available: ${err instanceof Error ? err.message : err}`, value: 1 });
  }

  try {
    const pins = await ownPins(token);
    for (const p of pins) {
      try {
        rows.push(...(await pinFigures(token, p.id!)));
      } catch (err) {
        rows.push({ metric: "source_note", dimension: `pin ${p.id}: ${err instanceof Error ? err.message : err}`, value: 1 });
      }
    }
    try {
      await savePinDetails(pins);
    } catch (err) {
      rows.push({ metric: "source_note", dimension: `pin details not saved: ${err instanceof Error ? err.message : err}`, value: 1 });
    }
  } catch (err) {
    rows.push({ metric: "source_note", dimension: `pins not available: ${err instanceof Error ? err.message : err}`, value: 1 });
  }
  return rows;
}

/** A fresh access token for posting (the refresh token rotates, so the new pair is saved first). */
export async function pinterestLiveToken(): Promise<string> {
  const { data, error } = await serviceClient()
    .from("admin_tokens")
    .select("token, expires_at, refresh_token, account_name, account_id")
    .eq("provider", "pinterest")
    .maybeSingle();
  if (error) throw new Error(`loading Pinterest token: ${error.message}`);
  if (!data?.refresh_token) throw new Error("Pinterest is not connected yet (open /api/pinterest/connect)");
  const left = data.expires_at ? new Date(data.expires_at).getTime() - Date.now() : 0;
  if (data.token && left > 86400_000) return data.token;
  const t = await pinterestToken({ grant_type: "refresh_token", refresh_token: data.refresh_token });
  await savePinterestTokens({ ...t, refresh_token: t.refresh_token ?? data.refresh_token }, data.account_name ?? "", data.account_id ?? null);
  return t.access_token!;
}

/** Authenticated JSON call to the Pinterest API (used for creating pins). */
export async function pinterestCall<T>(token: string, method: "GET" | "POST", path: string, body?: unknown, api = API): Promise<T> {
  const res = await fetch(`${api}${path}`, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const json = (await res.json().catch(() => ({}))) as T & { code?: number; message?: string };
  if (!res.ok) throw new Error(`Pinterest ${path}: ${json.message || `HTTP ${res.status}`}`);
  return json;
}
