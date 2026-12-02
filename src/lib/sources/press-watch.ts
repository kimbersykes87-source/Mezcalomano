import { pressDb } from "@/lib/press-links";

/**
 * Press Link Watch results for the Acquisition / Press page. The script in the launch tracker
 * sheet checks each contact's page for a link to mezcalomano.com and sends the "Link Watch" tab
 * to /api/press-watch after every run; this reads what it last sent.
 */

export type WatchRow = {
  key: string;
  name: string | null;
  outlet: string | null;
  result: string;
  linkTarget: string | null;
  followed: string | null;
  pageWithLink: string | null;
  firstSeen: string | null;
  lastChecked: string | null;
  note: string | null;
};

export type WatchData = {
  rows: WatchRow[];
  linked: WatchRow[];
  /** Pages that could not be checked automatically: no URL, blocked by the site, or an error. */
  byHand: WatchRow[];
  notYet: number;
  lastChecked: string | null;
};

const BY_HAND = new Set(["no url", "blocked", "error"]);

export async function livePressWatch(): Promise<WatchData> {
  const db = pressDb();
  if (!db) throw new Error("Supabase service role is not configured");
  const { data, error } = await db
    .from("press_watch")
    .select("key, name, outlet, result, link_target, followed, page_with_link, first_seen, last_checked, note")
    .limit(1000);
  if (error) throw new Error(`Link watch: ${error.message}`);

  const rows: WatchRow[] = (data ?? []).map((r) => ({
    key: r.key,
    name: r.name,
    outlet: r.outlet,
    result: r.result,
    linkTarget: r.link_target,
    followed: r.followed,
    pageWithLink: r.page_with_link,
    firstSeen: r.first_seen,
    lastChecked: r.last_checked,
    note: r.note,
  }));
  const lc = (s: string) => s.trim().toLowerCase();
  const linked = rows.filter((r) => lc(r.result) === "linked").sort((a, b) => (a.firstSeen ?? "").localeCompare(b.firstSeen ?? ""));
  const byHand = rows.filter((r) => BY_HAND.has(lc(r.result)));
  const notYet = rows.filter((r) => lc(r.result) === "not yet").length;
  const lastChecked = rows.reduce<string | null>((a, r) => (r.lastChecked && (!a || r.lastChecked > a) ? r.lastChecked : a), null);
  return { rows, linked, byHand, notYet, lastChecked };
}
