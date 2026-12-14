import { NextResponse } from "next/server";
import { isLoggedIn } from "@/lib/admin/auth";
import { serviceClient } from "@/lib/metrics/store";

/** CSV of every TikTok video's figures, one row per video per nightly pull. Logged-in admin only. */
export const dynamic = "force-dynamic";

const COLUMNS: [string, string][] = [
  ["post_views", "views"],
  ["post_reach", "reached"],
  ["post_likes", "likes"],
  ["post_comments", "comments"],
  ["post_shares", "shares"],
  ["post_saves", "saves"],
  ["post_avg_watch", "avg_watch_seconds"],
  ["post_full_watch_rate", "watched_to_end"],
  ["post_duration", "duration_seconds"],
  ["post_new_followers", "new_followers"],
  ["post_profile_views", "profile_visits"],
  ["post_website_clicks", "website_clicks"],
];

const cell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export async function GET(request: Request) {
  if (!(await isLoggedIn())) return NextResponse.redirect(new URL("/admin/login?next=/api/admin/tiktok/export", request.url));
  const db = serviceClient();
  const [{ data: videos }, { data: rows, error }] = await Promise.all([
    db.from("tiktok_videos").select("id, title, posted_on, share_url"),
    db
      .from("metrics_daily")
      .select("day, metric, dimension, value")
      .eq("source", "tiktok")
      .in("metric", COLUMNS.map(([m]) => m))
      .order("day", { ascending: true })
      .limit(50000),
  ]);
  if (error) return new NextResponse(`Could not read TikTok figures: ${error.message}`, { status: 500 });

  const meta = new Map((videos ?? []).map((v) => [v.id as string, v]));
  const byKey = new Map<string, Record<string, number>>();
  for (const r of rows ?? []) {
    const key = `${r.day}|${r.dimension}`;
    const rec = byKey.get(key) ?? {};
    rec[r.metric as string] = Number(r.value);
    byKey.set(key, rec);
  }

  const header = ["figures_for_day", "video_id", "posted_on", "title", "link", ...COLUMNS.map(([, label]) => label)];
  const lines = [header.join(",")];
  for (const [key, rec] of [...byKey.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const [day, id] = key.split("|");
    const v = meta.get(id);
    lines.push(
      [day, id, v?.posted_on ?? "", v?.title ?? "", v?.share_url ?? `https://www.tiktok.com/@mezcalomano/video/${id}`, ...COLUMNS.map(([m]) => rec[m])]
        .map(cell)
        .join(",")
    );
  }

  const today = new Date().toISOString().slice(0, 10);
  return new NextResponse("﻿" + lines.join("\n") + "\n", {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="mezcalomano-tiktok-videos-${today}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
