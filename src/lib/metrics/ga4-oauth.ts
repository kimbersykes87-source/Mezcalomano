import { pressDb } from "@/lib/press-links";
import { adminEmail } from "@/lib/admin/auth";

/**
 * GA4 Data API through a one-time Google sign-in as hola@ (OAuth), not a
 * service account key (the Workspace org policy blocks key creation).
 *
 * Setup (Google Cloud project mezcalomano-admin, signed in as hola@):
 *   Google Analytics Data API and Search Console API enabled; Google Auth Platform audience Internal;
 *   Web client with redirect https://admin.mezcalomano.com/api/ga4/callback.
 * Vercel env: GA4_OAUTH_CLIENT_ID, GA4_OAUTH_CLIENT_SECRET, GA4_PROPERTY_ID (561249993).
 * Connect once at /api/ga4/connect. The refresh token is kept in admin_tokens
 * (provider "ga4") and never shown or logged. Internal apps' tokens do not
 * expire after 7 days; reconnect only if hola@ revokes access or changes password.
 */

export const GA4_PROVIDER = "ga4";
export const GA4_REDIRECT_PATH = "/api/ga4/callback";
// Search Console (read only) added 2026-12-24 for the AI answers page. A sign-in from before then still works for GA4.
const SCOPES = "openid email https://www.googleapis.com/auth/analytics.readonly https://www.googleapis.com/auth/webmasters.readonly";

const env = (name: string) => process.env[name]?.trim() || null;

export function ga4OauthClient(): { id: string; secret: string } | null {
  const id = env("GA4_OAUTH_CLIENT_ID");
  const secret = env("GA4_OAUTH_CLIENT_SECRET");
  return id && secret ? { id, secret } : null;
}

export const ga4PropertyId = () => env("GA4_PROPERTY_ID") ?? "561249993";

export function ga4AuthUrl(redirectUri: string, state: string): string | null {
  const client = ga4OauthClient();
  if (!client) return null;
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", client.id);
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", SCOPES);
  url.searchParams.set("access_type", "offline");
  url.searchParams.set("prompt", "consent"); // always return a refresh token
  url.searchParams.set("login_hint", adminEmail());
  url.searchParams.set("state", state);
  return url.toString();
}

type GoogleToken = { access_token?: string; expires_in?: number; refresh_token?: string; id_token?: string; error?: string };

async function tokenRequest(params: Record<string, string>): Promise<GoogleToken> {
  const client = ga4OauthClient();
  if (!client) throw new Error("GA4 sign-in is not configured (GA4_OAUTH_CLIENT_ID / SECRET missing)");
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client.id, client_secret: client.secret, ...params }),
  });
  const body = (await res.json().catch(() => ({}))) as GoogleToken;
  if (!res.ok || !body.access_token) throw new Error(`Google token endpoint returned HTTP ${res.status}${body.error ? ` (${body.error})` : ""}`);
  return body;
}

/** The signed-in email, read from the id token Google just returned over TLS. */
export function emailFromIdToken(idToken: string | undefined): string | null {
  if (!idToken) return null;
  try {
    const payload = JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString("utf8")) as { email?: string; email_verified?: boolean };
    return payload.email_verified === false ? null : payload.email?.toLowerCase() ?? null;
  } catch {
    return null;
  }
}

export async function ga4TokenFromCode(code: string, redirectUri: string): Promise<GoogleToken> {
  return tokenRequest({ grant_type: "authorization_code", code, redirect_uri: redirectUri });
}

export async function saveGa4Tokens(t: GoogleToken, email: string) {
  const db = pressDb();
  if (!db) throw new Error("Supabase is not configured");
  if (!t.refresh_token) throw new Error("Google returned no refresh token");
  const { error } = await db.from("admin_tokens").upsert({
    provider: GA4_PROVIDER,
    account_id: ga4PropertyId(),
    account_name: email,
    token: t.access_token,
    expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
    refresh_token: t.refresh_token,
    refresh_expires_at: null,
    refreshed_at: new Date().toISOString(),
  });
  if (error) throw new Error(`saving GA4 token: ${error.message}`);
}

/** A live access token, refreshed when the stored one has under 2 minutes left. Null when GA4 is not connected. */
export async function ga4AccessToken(): Promise<string | null> {
  const db = pressDb();
  if (!db || !ga4OauthClient()) return null;
  const { data, error } = await db
    .from("admin_tokens")
    .select("token, expires_at, refresh_token")
    .eq("provider", GA4_PROVIDER)
    .maybeSingle();
  if (error) throw new Error(`loading GA4 token: ${error.message}`);
  if (!data?.refresh_token) return null;
  if (data.token && data.expires_at && new Date(data.expires_at).getTime() - Date.now() > 120_000) return data.token as string;

  const t = await tokenRequest({ grant_type: "refresh_token", refresh_token: data.refresh_token as string });
  await db
    .from("admin_tokens")
    .update({
      token: t.access_token,
      expires_at: new Date(Date.now() + (t.expires_in ?? 3600) * 1000).toISOString(),
      refreshed_at: new Date().toISOString(),
    })
    .eq("provider", GA4_PROVIDER);
  return t.access_token!;
}

export type Ga4Row = { dims: string[]; metrics: number[] };

/** Runs one GA4 Data API report. Throws with GA4's own message on failure. */
export async function ga4Report(token: string, body: Record<string, unknown>): Promise<Ga4Row[]> {
  const res = await fetch(
    `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(ga4PropertyId())}:runReport`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
      cache: "no-store",
    },
  );
  const json = (await res.json().catch(() => null)) as {
    rows?: { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] }[];
    error?: { message?: string };
  } | null;
  if (!res.ok) throw new Error(`GA4 returned HTTP ${res.status}${json?.error?.message ? `: ${json.error.message}` : ""}`);
  return (json?.rows ?? []).map((r) => ({
    dims: (r.dimensionValues ?? []).map((d) => d.value),
    metrics: (r.metricValues ?? []).map((m) => Number(m.value)),
  }));
}
