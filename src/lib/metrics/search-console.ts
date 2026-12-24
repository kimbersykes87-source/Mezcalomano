import { ga4AccessToken } from "./ga4-oauth";

/**
 * Google Search Console: how often our pages showed in AI Overviews and AI Mode, and the clicks (scope
 * "generativeAi", in the API since December 2026, data from 2026-05-18). Google gives pages, not the questions.
 *
 * Uses the same hola@ sign-in as GA4 (ga4-oauth.ts). Setup, once:
 *   1. Search Console API enabled in Google Cloud project mezcalomano-admin.
 *   2. Open /api/ga4/connect again, so the saved sign-in also covers Search Console (read only).
 */

const SITE_URL = "sc-domain:mezcalomano.com"; // the whole domain, shop included

export type SearchConsoleAi =
  | { status: "ok"; impressions: number; clicks: number; pages: { url: string; impressions: number; clicks: number }[] }
  | { status: "not connected" } // no sign-in, or one from before Search Console was added
  | { status: "api off" } // step 1 above is missing
  | { status: "error"; message: string };

type Row = { keys?: string[]; clicks?: number; impressions?: number };
type Reply = { rows?: Row[]; error?: { message?: string; details?: { reason?: string }[] } } | null;

/** Turns a failed reply into what the person has to do about it. */
export function searchConsoleFailure(httpStatus: number, body: Reply): SearchConsoleAi {
  const reasons = (body?.error?.details ?? []).map((d) => d.reason);
  const message = body?.error?.message ?? "";
  if (reasons.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || /insufficient (authentication scopes|permission)/i.test(message)) return { status: "not connected" };
  if (reasons.includes("SERVICE_DISABLED") || /has not been used in project|is disabled/i.test(message)) return { status: "api off" };
  return { status: "error", message: `HTTP ${httpStatus}${message ? `: ${message.slice(0, 200)}` : ""}` };
}

export async function searchConsoleAi(from: string, to: string): Promise<SearchConsoleAi> {
  try {
    const token = await ga4AccessToken();
    if (!token) return { status: "not connected" };
    const query = async (extra: Record<string, unknown>) => {
      const res = await fetch(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(SITE_URL)}/searchAnalytics/query`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
        body: JSON.stringify({ startDate: from, endDate: to, type: "web", scope: "generativeAi", ...extra }),
        cache: "no-store",
      });
      return { ok: res.ok, status: res.status, body: (await res.json().catch(() => null)) as Reply };
    };
    const [total, pages] = await Promise.all([query({}), query({ dimensions: ["page"], rowLimit: 10 })]);
    const bad = [total, pages].find((r) => !r.ok || !r.body);
    if (bad) return searchConsoleFailure(bad.status, bad.body);
    return {
      status: "ok",
      impressions: total.body?.rows?.[0]?.impressions ?? 0,
      clicks: total.body?.rows?.[0]?.clicks ?? 0,
      pages: (pages.body?.rows ?? []).map((r) => ({ url: r.keys?.[0] ?? "", impressions: r.impressions ?? 0, clicks: r.clicks ?? 0 })),
    };
  } catch (err) {
    return { status: "error", message: err instanceof Error ? err.message : "could not be read" };
  }
}
