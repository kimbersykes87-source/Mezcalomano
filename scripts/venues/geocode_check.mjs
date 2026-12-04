// Stage 3: geocode check. Compares each source point with the address geocode.
// More than 100 m apart goes to review (closed_signals gets a pin_mismatch entry).
// Nominatim is used only here and for submissions: 1 request per second, identifying user agent.
//
//   node scripts/venues/geocode_check.mjs [--limit 20] [--tier website_only] [--status published] [--dry-run]

import { pinCheck } from "./lib/geo.mjs";
import { geocodeAddress } from "./lib/address.mjs";
import { USER_AGENT } from "./lib/robots.mjs";
import { throttle } from "./lib/http.mjs";
import { runStage } from "./lib/stage.mjs";

async function nominatim(address) {
  await throttle("nominatim.openstreetmap.org");
  const res = await fetch(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=${encodeURIComponent(address)}`, {
    headers: { "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) return null;
  const rows = await res.json();
  return rows[0] ? { lat: Number(rows[0].lat), lng: Number(rows[0].lon) } : null;
}

runStage("geocode_check", async (ctx) => {
  const { db, args } = ctx;
  if (!db) return "no database env: nothing to do (dry run)";
  const limit = Number(args.limit || 20);
  let q = db.from("venues").select("id,address,lat,lng,closed_signals").is("pin_verified_at", null).not("address", "is", null).not("lat", "is", null);
  if (args.tier) q = q.eq("verification_tier", args.tier);
  if (args.status) q = q.eq("status", args.status);
  const { data: venues } = await q.order("id").limit(limit);
  for (const v of venues || []) {
    let point = await nominatim(v.address).catch(() => null);
    const cleaned = geocodeAddress(v.address);
    if (!point && cleaned !== v.address) {
      point = await nominatim(cleaned).catch(() => null);
      if (point) ctx.count("geocoded_after_cleanup");
    }
    if (!point) { ctx.count("no_geocode"); continue; }
    const { meters, ok } = pinCheck(v, point);
    if (ok) {
      await db.from("venues").update({ pin_verified_at: new Date().toISOString() }).eq("id", v.id);
      ctx.count("pin_ok");
    } else {
      const signals = [...(v.closed_signals || []), { type: "pin_mismatch", meters: Math.round(meters), at: new Date().toISOString(), resolved: false }];
      await db.from("venues").update({ closed_signals: signals }).eq("id", v.id);
      ctx.count("pin_mismatch_for_review");
    }
  }
});
