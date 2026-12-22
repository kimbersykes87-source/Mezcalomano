/** Types and helpers shared by the schedule page (client) and the server. */

export type Platform = "instagram" | "tiktok" | "pinterest";
export type Format = "reel" | "carousel" | "image" | "video" | "pin_image" | "pin_video";
export type Route = "api" | "browser";
export type Status = "waiting" | "preparing" | "publishing" | "published" | "scheduled_in_app" | "failed" | "cancelled";

export type Post = {
  id: string;
  scheduled_at: string;
  platform: Platform;
  format: Format;
  campaign: string | null;
  title: string;
  caption: string;
  media: string[];
  cover_url: string | null;
  link: string | null;
  board: string | null;
  alt_text: string | null;
  route: Route;
  status: Status;
  siona_ok_at: string | null;
  confirmed_at: string | null;
  container_id: string | null;
  external_id: string | null;
  permalink: string | null;
  published_at: string | null;
  error: string | null;
  attempts: number;
  notes: string | null;
  source_ref: string | null;
};

export const PLATFORM_NAME: Record<Platform, string> = { instagram: "Instagram", tiktok: "TikTok", pinterest: "Pinterest" };
export const FORMAT_NAME: Record<Format, string> = {
  reel: "Reel",
  carousel: "Carousel",
  image: "Image",
  video: "Video",
  pin_image: "Image pin",
  pin_video: "Video pin",
};

/** Where a post is in its life, in words for the page. */
export function stage(p: Post): { label: string; tone: "ok" | "bad" | "wait" | "none" } {
  if (p.status === "published") return { label: "Posted", tone: "ok" };
  if (p.status === "scheduled_in_app") return { label: "Scheduled in the app", tone: "ok" };
  if (p.status === "failed") return { label: "Failed", tone: "bad" };
  if (p.status === "cancelled") return { label: "Cancelled", tone: "none" };
  if (p.status === "preparing" || p.status === "publishing") return { label: "Posting now", tone: "wait" };
  if (!p.siona_ok_at) return { label: "Needs Siona's approval", tone: "wait" };
  if (!p.confirmed_at) return { label: "Needs Kimber's confirm", tone: "wait" };
  return { label: p.route === "api" ? "Confirmed, posts automatically" : "Confirmed, Claude schedules it", tone: "ok" };
}

export const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

/**
 * The small still that sits beside a media file ("x.mp4" has "x_thumb.jpg"), made by scripts/social-schedule/media-to-r2.mjs.
 * Only for our own pages. It is never sent to a platform: that is cover_url.
 */
export const thumbUrl = (u: string) => u.replace(/\.[a-z0-9]+(\?.*)?$/i, "_thumb.jpg");

export const editable = (p: Post) => p.status === "waiting" || p.status === "failed";

/** "Mon 21 Dec, 00:00 UK" and "7:00 PM ET" for a timestamp. */
export function ukTime(iso: string): string {
  return new Date(iso).toLocaleString("en-GB", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}
export function etTime(iso: string): string {
  return new Date(iso).toLocaleString("en-US", { hour: "numeric", minute: "2-digit", weekday: "short", timeZone: "America/New_York" }) + " ET";
}
export function ukDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/London" });
}

/** Minutes London is ahead of UTC at a moment (0 in winter, 60 in summer). */
function londonOffsetMinutes(d: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
      .formatToParts(d)
      .map((p) => [p.type, p.value])
  );
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((asUtc - Math.floor(d.getTime() / 60000) * 60000) / 60000);
}

/** "2026-12-21T00:00" (UK wall clock) to an ISO timestamp. */
export function ukInputToIso(local: string): string {
  const guess = new Date(`${local}:00Z`);
  return new Date(guess.getTime() - londonOffsetMinutes(guess) * 60000).toISOString();
}

/** ISO timestamp to "2026-12-21T00:00" in UK wall clock, for a datetime-local input. */
export function isoToUkInput(iso: string): string {
  const d = new Date(iso);
  return new Date(d.getTime() + londonOffsetMinutes(d) * 60000).toISOString().slice(0, 16);
}
