import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { createHash, randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { speciesDirectorySlug } from "@/lib/slug";

/**
 * POST /api/venues/submit: community adds for Find it near you (DECISIONS 2026-12-08).
 *
 * Two forms send here as multipart form data:
 *   - kind "drinker" (/find/add): a visitor spotted a place. Email optional.
 *   - kind "venue" (/find/list-your-place): someone from the place. Email and consent required.
 * Both need the place, its type and at least two agaves other than espadín, plus a menu link or a photo for venues.
 * Turnstile check, rate limits, one Nominatim lookup (US only), an optional photo into the private
 * venue-submissions bucket, a row in venue_submissions (review_state open), then a notice to hola@.
 *
 * Nothing publishes from here. Each add waits on /admin/venues/review for one tap. Two rules from the plan:
 *   - A matching email domain is NOT verification. Nothing here marks a submitter as the owner.
 *   - No email is sent to the submitter. The notice goes to hola@ only.
 */

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const NOMINATIM_USER_AGENT = "MezcalomanoBot (hola@mezcalomano.com)";

const MAX_PER_IP_PER_HOUR = 5;
const MAX_PER_EMAIL_PER_DAY = 3;
const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const PHOTO_TYPES: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp" };
const TYPES = ["bar", "restaurant", "store"] as const;
const BUCKET = "venue-submissions";

function jsonError(error: string, status: number) {
  return NextResponse.json({ ok: false, error }, { status });
}

function envValue(name: string): string | null {
  const value = process.env[name];
  if (typeof value !== "string" || value.trim() === "") return null;
  return value.trim();
}

function missingServerEnv(): string | null {
  if (!envValue("TURNSTILE_SECRET")) return "TURNSTILE_SECRET";
  if (!envValue("APPS_SCRIPT_URL")) return "APPS_SCRIPT_URL";
  if (!envValue("APPS_SCRIPT_TOKEN")) return "APPS_SCRIPT_TOKEN";
  if (!envValue("SUPABASE_SERVICE_ROLE_KEY")) return "SUPABASE_SERVICE_ROLE_KEY";
  if (!envValue("SUPABASE_URL") && !envValue("NEXT_PUBLIC_SUPABASE_URL")) {
    return "SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL)";
  }
  return null;
}

async function verifyTurnstile(secret: string, token: string): Promise<{ ok: boolean; errorCodes: string[] }> {
  // No remoteip: a mismatched IP behind Vercel proxies makes siteverify fail (same as /api/contact).
  const body = new URLSearchParams();
  body.set("secret", secret);
  body.set("response", token);
  const res = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body,
  });
  const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
  return { ok: data.success === true, errorCodes: Array.isArray(data["error-codes"]) ? data["error-codes"] : [] };
}

/** Salted hash so the table never stores a raw IP address. */
function hashIp(request: Request): string | null {
  const forwarded = request.headers.get("x-forwarded-for") || "";
  const ip = forwarded.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "";
  if (!ip) return null;
  const salt = envValue("VENUES_IP_SALT") || envValue("TURNSTILE_SECRET") || "";
  return createHash("sha256").update(`${salt}|${ip}`).digest("hex");
}

function cleanUrl(raw: string): string | null {
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  try {
    const u = new URL(withScheme);
    if (!["http:", "https:"].includes(u.protocol) || !u.hostname.includes(".")) return null;
    return u.toString();
  } catch {
    return null;
  }
}

type Geo = { lat: number; lng: number; city: string | null; region: string | null; note: string } | { lat: null; lng: null; city: null; region: null; note: string };

/** One Nominatim lookup, US only, with the city and two-letter state for the review card and the place's URL. */
async function geocodeOnce(address: string): Promise<Geo> {
  const none = (note: string): Geo => ({ lat: null, lng: null, city: null, region: null, note });
  try {
    const url = `${NOMINATIM_URL}?format=jsonv2&limit=1&addressdetails=1&countrycodes=us&q=${encodeURIComponent(address)}`;
    const res = await fetch(url, {
      headers: { "User-Agent": NOMINATIM_USER_AGENT, Accept: "application/json" },
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) return none(`nominatim_http_${res.status}`);
    const rows = (await res.json()) as Array<{ lat?: string; lon?: string; address?: Record<string, string> }>;
    const first = rows[0];
    const lat = first?.lat ? Number(first.lat) : NaN;
    const lng = first?.lon ? Number(first.lon) : NaN;
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) return none("nominatim_no_result");
    const a = first.address ?? {};
    const iso = a["ISO3166-2-lvl4"] ?? "";
    const region = /^US-[A-Z]{2}$/.test(iso) ? iso.slice(3) : null;
    const city = a.city ?? a.town ?? a.village ?? a.hamlet ?? a.suburb ?? null;
    return { lat, lng, city, region, note: "nominatim_ok" };
  } catch {
    return none("nominatim_error");
  }
}

/** Agave keys a form may send: the deck's species slugs, espadín never counts. */
async function deckSlugs(supabase: SupabaseClient): Promise<Set<string>> {
  const { data } = await supabase.from("species").select("slug, common_name");
  const out = new Set<string>();
  for (const row of data ?? []) {
    const s = speciesDirectorySlug(row as { slug: string | null; common_name: string });
    if (s && s !== "espadin") out.add(s);
  }
  return out;
}

const text = (form: FormData, key: string) => {
  const v = form.get(key);
  return typeof v === "string" ? v.trim() : "";
};

export async function POST(request: Request) {
  try {
    const missing = missingServerEnv();
    if (missing) {
      console.error(`[venues/submit] Missing required env var: ${missing}`);
      return jsonError(`Server configuration error: missing ${missing}`, 500);
    }
    const turnstileSecret = envValue("TURNSTILE_SECRET")!;
    const appsScriptUrl = envValue("APPS_SCRIPT_URL")!;
    const appsScriptToken = envValue("APPS_SCRIPT_TOKEN")!;
    const supabaseUrl = (envValue("SUPABASE_URL") || envValue("NEXT_PUBLIC_SUPABASE_URL"))!;
    const serviceKey = envValue("SUPABASE_SERVICE_ROLE_KEY")!;

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return jsonError("The form could not be read. Please try again.", 400);
    }

    // Honeypot: pretend success so bots learn nothing.
    if (text(form, "company")) return NextResponse.json({ ok: true });

    const token = text(form, "token");
    if (!token) return jsonError("Verification failed. Please try again.", 400);
    const turnstile = await verifyTurnstile(turnstileSecret, token);
    if (!turnstile.ok) {
      console.error("[venues/submit] Turnstile siteverify failed:", turnstile.errorCodes);
      if (turnstile.errorCodes.includes("timeout-or-duplicate")) {
        return jsonError("Verification expired. Please complete the check again.", 400);
      }
      return jsonError("Verification failed. Please try again.", 400);
    }

    const kind = text(form, "kind") === "venue" ? "venue" : "drinker";
    const name = text(form, "name");
    const address = text(form, "address");
    const email = text(form, "email").toLowerCase();
    const message = text(form, "message");
    const role = text(form, "role");
    const venueSlug = text(form, "venue");
    const type = text(form, "type");
    const websiteRaw = text(form, "website");
    const menuRaw = text(form, "menu_url");
    const agaves = [...new Set(form.getAll("agaves").filter((v): v is string => typeof v === "string").map((v) => v.trim()))];
    const photo = form.get("photo");
    const hasPhoto = photo instanceof File && photo.size > 0;

    if (!name || !address) return jsonError("Please add the place's name and address", 400);
    if (!TYPES.includes(type as (typeof TYPES)[number])) return jsonError("Please pick bar, restaurant or shop", 400);
    if (kind === "venue" && !email) return jsonError("Please add an email so we can confirm the listing with you", 400);
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return jsonError("Invalid email address", 400);
    if ((kind === "venue" || email) && form.get("consent") !== "yes") {
      return jsonError("Please tick the box so we can contact you about this place", 400);
    }
    if (name.length > 200 || address.length > 300 || email.length > 200 || message.length > 2000 || websiteRaw.length > 300 ||
      menuRaw.length > 500 || role.length > 100 || venueSlug.length > 200 || agaves.length > 60) {
      return jsonError("One or more fields are too long", 400);
    }
    const website = cleanUrl(websiteRaw);
    if (website === null) return jsonError("That website address does not look right", 400);
    const menuUrl = cleanUrl(menuRaw);
    if (menuUrl === null) return jsonError("That menu link does not look right", 400);
    if (kind === "venue" && !menuUrl && !hasPhoto) return jsonError("Please add a link to your menu or shop, or a photo of it", 400);
    if (hasPhoto) {
      if (!PHOTO_TYPES[photo.type]) return jsonError("The photo must be a JPEG, PNG or WebP image", 400);
      if (photo.size > MAX_PHOTO_BYTES) return jsonError("The photo is too large (5 MB at most)", 400);
    }

    const supabase = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const allowed = await deckSlugs(supabase);
    const picked = agaves.filter((a) => allowed.has(a));
    if (picked.length < 2) return jsonError("Please tick at least two agaves other than espadín", 400);

    // Rate limits, counted from the table itself (no extra service needed).
    const ipHash = hashIp(request);
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const dayAgo = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    if (ipHash) {
      const { count } = await supabase
        .from("venue_submissions")
        .select("id", { count: "exact", head: true })
        .eq("ip_hash", ipHash)
        .gte("created_at", hourAgo);
      if ((count ?? 0) >= MAX_PER_IP_PER_HOUR) {
        return jsonError("Too many submissions from your connection. Please try again later.", 429);
      }
    }
    if (email) {
      const { count: emailCount } = await supabase
        .from("venue_submissions")
        .select("id", { count: "exact", head: true })
        .eq("email", email)
        .gte("created_at", dayAgo);
      if ((emailCount ?? 0) >= MAX_PER_EMAIL_PER_DAY) {
        return jsonError("Too many submissions from this email today. Please try again tomorrow.", 429);
      }
    }

    // An update to a place already listed (from its "Own this place?" or "Add agaves" link).
    let venueId: string | null = null;
    if (venueSlug) {
      const { data: existing } = await supabase.from("venues").select("id").eq("slug", venueSlug).maybeSingle();
      venueId = existing?.id ?? null;
    }

    const geo = await geocodeOnce(address);

    let photoPath: string | null = null;
    if (hasPhoto) {
      const path = `${new Date().toISOString().slice(0, 10)}/${randomUUID()}.${PHOTO_TYPES[photo.type]}`;
      const { error: upErr } = await supabase.storage.from(BUCKET).upload(path, photo, { contentType: photo.type, upsert: false });
      if (upErr) {
        console.error("[venues/submit] photo upload failed:", upErr.message);
        return jsonError("The photo could not be saved. Please try again, or send it without the photo.", 500);
      }
      photoPath = path;
    }

    const { data: row, error: insertError } = await supabase
      .from("venue_submissions")
      .insert({
        kind,
        name,
        address,
        website: website || null,
        menu_url: menuUrl || null,
        email: email || null,
        role: role || null,
        message: message || null,
        venue_type: type,
        agaves: picked,
        photo_path: photoPath,
        venue_id: venueId,
        lat: geo.lat,
        lng: geo.lng,
        city: geo.city,
        region: geo.region,
        geocode_note: geo.note,
        verification_state: "unverified",
        consent_at: new Date().toISOString(),
        ip_hash: ipHash,
      })
      .select("id")
      .single();

    if (insertError || !row?.id) {
      console.error("[venues/submit] Supabase insert failed:", insertError);
      return jsonError("Could not save your submission. Please try again.", 500);
    }

    // Notify hola@ only. Reply-to is the submitter (when given), so a human reply from hola@ is the verification step.
    try {
      const mailRes = await fetch(appsScriptUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: `${kind === "venue" ? "Venue" : "Drinker"} add: ${name}`,
          email: email || "hola@mezcalomano.com",
          message: [
            `Waiting for one tap: https://admin.mezcalomano.com/venues/review#submissions`,
            kind === "venue" ? "From the place itself (unverified: an email domain match is not verification)." : "Spotted by a drinker.",
            "",
            `Place: ${name} (${type})`,
            `Address: ${address}`,
            `Agaves: ${picked.join(", ")}`,
            `Website: ${website || "(none given)"}`,
            `Menu: ${menuUrl || "(none given)"}`,
            `Photo: ${photoPath ? "yes" : "no"}`,
            role ? `Role: ${role}` : "",
            venueId ? `Updates the listed place: ${venueSlug}` : "",
            `Geocode: ${geo.note}${geo.lat !== null ? ` (${geo.lat}, ${geo.lng})` : ""}`,
            `Submission id: ${row.id}`,
            "",
            message || "(no message)",
          ].filter((l, i, all) => l !== "" || all[i - 1] !== "").join("\n"),
          secret: appsScriptToken,
        }),
        redirect: "follow",
      });
      if (!mailRes.ok) console.error("[venues/submit] Apps Script mailer failed:", mailRes.status);
    } catch (err) {
      console.error("[venues/submit] Apps Script mailer error:", err);
    }

    return NextResponse.json({ ok: true });
  } catch (err) {
    console.error("[venues/submit] Unexpected error:", err);
    return jsonError("Internal server error", 500);
  }
}
