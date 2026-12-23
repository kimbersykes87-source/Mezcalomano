import { timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { isLoggedIn } from "@/lib/admin/auth";
import { isWebAddressName } from "@/lib/venue-name";

/**
 * Venues automation (handoff 4 Dec 2026): data for the review page and the two Drive sheets, and the
 * one write path for review decisions. Server only, service key. Never used by the public site.
 *
 * Auth: the admin login cookie (review page) or `Authorization: Bearer <VENUES_SHEET_TOKEN>` (the Apps Script in
 * the sheets, which keeps its copy in Script Properties). The token must be 24 characters or more.
 *
 * Phase 2 rule: Approve puts the place live (or keeps it live); Reject hides it (status hidden, never deleted, so the
 * same place does not come back unchecked). Edit pin corrects the pin. All three are a person acting, so they apply at once.
 * Weekly audit rows (venue_audits) use the same two actions: approve = the machine was right, reject = it was wrong (hidden).
 */

export const REVIEWER = "kimber";
const PAGE = 1000;

export type Caller = { via: "session" | "sheet" };

export async function authorise(request: Request): Promise<Caller | null> {
  const secret = process.env.VENUES_SHEET_TOKEN?.trim();
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
  if (secret && secret.length >= 24 && given) {
    const a = Buffer.from(given);
    const b = Buffer.from(secret);
    if (a.length === b.length && timingSafeEqual(a, b)) return { via: "sheet" };
  }
  if (await isLoggedIn()) return { via: "session" };
  return null;
}

export function venuesDb(): SupabaseClient | null {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return null;
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Row = Record<string, any>;

async function readAll(build: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: { message: string } | null }>): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    out.push(...(data ?? []));
    if (!data || data.length < PAGE) return out;
  }
}

export const zipFrom = (address: string | null): string | null => address?.match(/\b(\d{5})(?:-\d{4})?\s*$/)?.[1] ?? null;

const adminLink = (slug: string) => `https://admin.mezcalomano.com/venues/review?venue=${encodeURIComponent(slug)}`;

/** Open review items: what a person should look at. Queue rows, and published places the rule would hide. */
export async function reviewQueue(db: SupabaseClient) {
  const rows = await readAll((from, to) =>
    db.from("venue_decisions")
      .select("id,decision,reasons,score,agaves,evidence,evidence_url,decided_at,dry_run,venue:venues(id,slug,name,address,city,region,status,venue_type,chain_status,website,verification_tier,licence_state,licence_number,first_seen_at,lat,lng,closed_signals)")
      .eq("review_state", "open")
      .in("decision", ["queue", "hide"])
      .order("decided_at", { ascending: false })
      .range(from, to));
  return [...rows.map((r) => queueItem(r, r.venue ?? {})), ...(await auditItems(db))];
}

/** Open weekly audit picks, shown with the place's latest evidence. Empty until the venue_audits table exists. */
async function auditItems(db: SupabaseClient) {
  const { data: audits, error } = await db.from("venue_audits")
    .select("id,picked_at,venue:venues(id,slug,name,address,city,region,status,venue_type,chain_status,website,verification_tier,licence_state,licence_number,first_seen_at,lat,lng,closed_signals,auto_published_at)")
    .is("outcome", null).order("picked_at", { ascending: true }).limit(200);
  if (error || !audits?.length) return [];
  const ids = audits.map((a) => (Array.isArray(a.venue) ? a.venue[0] : a.venue)?.id).filter(Boolean);
  const { data: latest } = await db.from("venue_decisions").select("venue_id,score,agaves,evidence,evidence_url,decided_at")
    .in("venue_id", ids).in("review_state", ["open", "approved"]).order("decided_at", { ascending: false });
  const by = new Map<string, Row>();
  for (const d of latest ?? []) if (!by.has(d.venue_id)) by.set(d.venue_id, d);
  return audits.map((a) => {
    const v = ((Array.isArray(a.venue) ? a.venue[0] : a.venue) ?? {}) as Row;
    const d = by.get(v.id) ?? {};
    return queueItem({ ...d, id: a.id, decision: "audit", reasons: ["audit"], decided_at: a.picked_at, dry_run: false }, v);
  });
}

function queueItem(r: Row, v: Row) {
  {
    const mismatch = (Array.isArray(v.closed_signals) ? v.closed_signals : []).find((s: Row) => s?.type === "pin_mismatch" && !s.resolved);
    return {
      decision_id: r.id,
      decision: r.decision,
      reasons: r.reasons ?? [],
      score: r.score,
      agaves: r.agaves ?? [],
      evidence: (r.evidence ?? []).slice(0, 8),
      evidence_url: r.evidence_url,
      decided_at: r.decided_at,
      dry_run: r.dry_run,
      slug: v.slug,
      name: v.name,
      address: v.address,
      city: v.city,
      state: v.region,
      status: v.status,
      type: v.venue_type,
      chain: v.chain_status,
      website: v.website,
      tier: v.verification_tier,
      licence: v.licence_number ? `${v.licence_state ?? ""} ${v.licence_number}`.trim() : null,
      first_seen: v.first_seen_at,
      lat: v.lat,
      lng: v.lng,
      pin_off_by_m: mismatch?.meters ?? null,
      admin_link: v.slug ? adminLink(v.slug) : null,
    };
  }
}

/** Every place with the internal details, for the "all places" sheet. Supabase stays the source of truth. */
export async function allPlaces(db: SupabaseClient) {
  const venues = await readAll((from, to) =>
    db.from("venues")
      .select("id,slug,name,venue_type,chain_status,address,city,region,lat,lng,website,status,verification_tier,licence_state,licence_number,first_seen_at,last_checked_at,auto_published_at,owner_confirmed_at,contact_email,contact_email_source,contact_email_page,contact_opt_out_at,confidence_score,queue_reason")
      .neq("status", "closed")
      .order("slug")
      .range(from, to));
  const claims = await readAll((from, to) =>
    db.from("venue_claims").select("venue_id,species_slug,species_group,state").neq("state", "rejected").range(from, to));
  const snaps = await readAll((from, to) =>
    db.from("venue_menu_snapshots").select("venue_id,url,fetched_at,status").eq("status", "ok").range(from, to));

  const agaves = new Map<string, Set<string>>();
  for (const c of claims) {
    const key = c.species_slug || c.species_group;
    if (!key || key === "espadin") continue;
    if (!agaves.has(c.venue_id)) agaves.set(c.venue_id, new Set());
    agaves.get(c.venue_id)!.add(key);
  }
  const menu = new Map<string, Row>();
  for (const s of snaps) {
    const prev = menu.get(s.venue_id);
    if (!prev || s.fetched_at > prev.fetched_at) menu.set(s.venue_id, s);
  }

  return venues.map((v) => {
    const list = [...(agaves.get(v.id) ?? [])].sort();
    // Only an address the place publishes on its own website, with the page it came from.
    const email = v.contact_email && v.contact_email_source === "website" && !v.contact_opt_out_at ? v.contact_email : null;
    return {
      name: v.name, slug: v.slug, type: v.venue_type, chain: v.chain_status, address: v.address, city: v.city, state: v.region,
      zip: zipFrom(v.address), lat: v.lat, lng: v.lng, website: v.website, menu_url: menu.get(v.id)?.url ?? null,
      public_email: email, email_page: email ? v.contact_email_page : null,
      agave_count: list.length, agaves: list.join(", "),
      tier: v.verification_tier, licence_state: v.licence_state, licence_number: v.licence_number, status: v.status,
      score: v.confidence_score, queue_reason: v.queue_reason,
      first_seen: v.first_seen_at, last_checked: v.last_checked_at,
      published_by: v.auto_published_at ? "import or auto" : v.status === "published" ? "human" : null,
      owner_confirmed: Boolean(v.owner_confirmed_at), opted_out: Boolean(v.contact_opt_out_at),
    };
  });
}

export type DecideItem = {
  decision_id?: string;
  action?: "approve" | "reject" | "edit_pin";
  reason?: string;
  lat?: number;
  lng?: number;
};

const BASE32 = "0123456789bcdefghjkmnpqrstuvwxyz";
export function geohash7(lat: number, lng: number): string {
  const latR = [-90, 90], lngR = [-180, 180];
  let hash = "", bits = 0, ch = 0, even = true;
  while (hash.length < 7) {
    const r = even ? lngR : latR;
    const val = even ? lng : lat;
    const mid = (r[0] + r[1]) / 2;
    if (val >= mid) { ch = (ch << 1) | 1; r[0] = mid; } else { ch <<= 1; r[1] = mid; }
    even = !even;
    if (++bits === 5) { hash += BASE32[ch]; bits = 0; ch = 0; }
  }
  return hash;
}

const validPin = (lat: unknown, lng: unknown) =>
  typeof lat === "number" && typeof lng === "number" && Number.isFinite(lat) && Number.isFinite(lng) &&
  lat >= 18 && lat <= 72 && lng >= -180 && lng <= -60; // the US, Alaska and Hawaii included

/** Status a review sets: approve puts a place live, reject hides it. A closed place stays closed. */
export function statusAfterReview(action: "approve" | "reject", current: string | null): string | null {
  if (current === "closed") return null;
  const next = action === "approve" ? "published" : "hidden";
  return current === next ? null : next;
}

const DECISION_COLS = "id,venue_id,review_state,venue:venues(id,status,closed_signals)";

/** Apply one review action. Approve and reject change the place's status at once; edit_pin moves the pin. */
export async function decide(db: SupabaseClient, item: DecideItem, caller: Caller): Promise<{ ok: boolean; error?: string; applied?: boolean }> {
  const id = typeof item.decision_id === "string" ? item.decision_id.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "decision_id missing" };
  const first = await db.from("venue_decisions").select(DECISION_COLS).eq("id", id).single();
  let row = first.data;
  if (first.error || !row) return decideAudit(db, id, item, caller);
  // A sheet row can be a day old: if the nightly run replaced it, act on the place's current open row.
  if (row.review_state === "superseded") {
    const { data: current } = await db.from("venue_decisions").select(DECISION_COLS).eq("venue_id", row.venue_id).eq("review_state", "open").maybeSingle();
    if (current) row = current;
  }
  const venue = (Array.isArray(row.venue) ? row.venue[0] : row.venue) as Row | null;
  const reviewedBy = caller.via === "sheet" ? `${REVIEWER} (sheet)` : REVIEWER;
  const now = new Date().toISOString();

  if (item.action === "approve" || item.action === "reject") {
    if (row.review_state !== "open") return { ok: false, error: `already ${row.review_state}` };
    const reason = item.action === "reject" ? String(item.reason ?? "").trim().slice(0, 300) : null;
    if (item.action === "reject" && !reason) return { ok: false, error: "a reject needs a reason" };
    const { error: upd } = await db.from("venue_decisions")
      .update({ review_state: item.action === "approve" ? "approved" : "rejected", reviewed_by: reviewedBy, reviewed_at: now, reject_reason: reason })
      .eq("id", row.id).eq("review_state", "open");
    if (upd) return { ok: false, error: upd.message };
    const next = statusAfterReview(item.action, venue?.status ?? null);
    if (!next) return { ok: true, applied: false };
    const { error: vErr } = await db.from("venues").update({ status: next }).eq("id", row.venue_id);
    if (vErr) return { ok: false, error: `review saved, status not changed: ${vErr.message}` };
    return { ok: true, applied: true };
  }

  if (item.action === "edit_pin") {
    if (!validPin(item.lat, item.lng)) return { ok: false, error: "lat and lng must be numbers inside the US" };
    const lat = Math.round(item.lat! * 1e6) / 1e6;
    const lng = Math.round(item.lng! * 1e6) / 1e6;
    const signals = (Array.isArray(venue?.closed_signals) ? venue!.closed_signals : []).map((s: Row) =>
      s?.type === "pin_mismatch" && !s.resolved ? { ...s, resolved: true, resolved_by: reviewedBy, resolved_at: now } : s);
    const { error: upd } = await db.from("venues").update({
      lat, lng, geom: `SRID=4326;POINT(${lng} ${lat})`, geohash7: geohash7(lat, lng), pin_verified_at: now, closed_signals: signals,
    }).eq("id", row.venue_id);
    if (upd) return { ok: false, error: upd.message };
    return { ok: true, applied: true };
  }

  return { ok: false, error: "action must be approve, reject or edit_pin" };
}

/**
 * Answer a weekly audit pick. Approve records that the machine was right (and approves the place's open publish row, so
 * the nightly run leaves it alone). Reject records that it was wrong, hides the place and rejects its open row.
 */
async function decideAudit(db: SupabaseClient, id: string, item: DecideItem, caller: Caller): Promise<{ ok: boolean; error?: string; applied?: boolean }> {
  const { data: audit, error } = await db.from("venue_audits").select("id,venue_id,outcome,venue:venues(id,status)").eq("id", id).maybeSingle();
  if (error || !audit) return { ok: false, error: "decision not found" };
  if (audit.outcome) return { ok: false, error: `audit already marked ${audit.outcome}` };
  if (item.action !== "approve" && item.action !== "reject") return { ok: false, error: "an audit row takes approve or reject" };
  const reason = item.action === "reject" ? String(item.reason ?? "").trim().slice(0, 300) : null;
  if (item.action === "reject" && !reason) return { ok: false, error: "a reject needs a reason" };
  const reviewedBy = caller.via === "sheet" ? `${REVIEWER} (sheet)` : REVIEWER;
  const now = new Date().toISOString();
  const { error: upd } = await db.from("venue_audits")
    .update({ outcome: item.action === "approve" ? "correct" : "wrong", reviewed_by: reviewedBy, reviewed_at: now, note: reason })
    .eq("id", audit.id).is("outcome", null);
  if (upd) return { ok: false, error: upd.message };
  const review = { review_state: item.action === "approve" ? "approved" : "rejected", reviewed_by: reviewedBy, reviewed_at: now, reject_reason: reason };
  let open = db.from("venue_decisions").update(review).eq("venue_id", audit.venue_id).eq("review_state", "open");
  if (item.action === "approve") open = open.eq("decision", "publish");
  const { error: dErr } = await open;
  if (dErr) return { ok: false, error: `audit saved, review row not updated: ${dErr.message}` };
  if (item.action === "approve") return { ok: true, applied: false };
  const venue = (Array.isArray(audit.venue) ? audit.venue[0] : audit.venue) as Row | null;
  const next = statusAfterReview("reject", venue?.status ?? null);
  if (!next) return { ok: true, applied: false };
  const { error: vErr } = await db.from("venues").update({ status: next }).eq("id", audit.venue_id);
  if (vErr) return { ok: false, error: `audit saved, status not changed: ${vErr.message}` };
  return { ok: true, applied: true };
}

/** Weekly digest numbers for the email the review sheet sends to hola@ (no venue rows, counts only plus a short list). */
export async function digest(db: SupabaseClient, now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * 86400000).toISOString();
  const { data: runs, error: runErr } = await db.from("pipeline_runs").select("stage,ok,started_at,finished_at,counts").gte("started_at", weekAgo).order("started_at", { ascending: false });
  if (runErr) throw new Error(runErr.message);
  const open = await readAll((from, to) => db.from("venue_decisions").select("decision,reasons").eq("review_state", "open").range(from, to));
  const reviewed = await readAll((from, to) => db.from("venue_decisions").select("review_state").in("review_state", ["approved", "rejected"]).gte("reviewed_at", weekAgo).range(from, to));
  const { count: published } = await db.from("venues").select("id", { count: "exact", head: true }).eq("status", "published");
  const { data: fresh } = await db.from("venues").select("name,city,region,status").gte("first_seen_at", weekAgo).order("first_seen_at", { ascending: false }).limit(25);
  // What the nightly publish step did this week (rows it applied), so Kimber can put a hidden place back.
  const { data: appliedRows } = await db.from("venue_decisions").select("decision,reasons,venue:venues(name,city,region)")
    .gte("applied_at", weekAgo).order("applied_at", { ascending: false }).limit(200);
  const label = (r: Row) => { const v = (Array.isArray(r.venue) ? r.venue[0] : r.venue) as Row | null; return v ? `${v.name}, ${[v.city, v.region].filter(Boolean).join(", ")}` : "?"; };
  const { data: auditRows } = await db.from("venue_audits").select("picked_at,outcome,reviewed_at,note,venue:venues(name,city,region)").order("picked_at", { ascending: false }).limit(5000);
  const audits = auditRows ?? [];
  const accuracy = (list: Row[]) => {
    const correct = list.filter((a) => a.outcome === "correct").length, wrong = list.filter((a) => a.outcome === "wrong").length;
    return { correct, wrong, accuracy: correct + wrong ? Math.round((100 * correct) / (correct + wrong)) : null };
  };
  const reviewedWeek = audits.filter((a) => a.reviewed_at && a.reviewed_at >= weekAgo);
  const sumApplied = (k: string) => (runs ?? []).reduce((n, r) => n + Number((r.counts as Row | null)?.applied?.[k] ?? 0), 0);

  const byDecision: Record<string, number> = {};
  const reasons: Record<string, number> = {};
  for (const d of open) {
    byDecision[d.decision] = (byDecision[d.decision] ?? 0) + 1;
    if (d.decision === "queue" || d.decision === "hide") for (const r of d.reasons ?? []) reasons[r] = (reasons[r] ?? 0) + 1;
  }
  const nightly = (runs ?? []).filter((r) => r.stage === "nightly");
  const failedInARow = (() => { let n = 0; for (const r of nightly) { if (r.ok === false) n++; else break; } return n; })();
  return {
    since: weekAgo,
    published: published ?? null,
    would: { publish: byDecision.publish ?? 0, queue: byDecision.queue ?? 0, hold: byDecision.hold ?? 0, hide: byDecision.hide ?? 0 },
    waiting_for_review: (byDecision.queue ?? 0) + (byDecision.hide ?? 0),
    queue_reasons: reasons,
    reviewed_this_week: { approved: reviewed.filter((r) => r.review_state === "approved").length, rejected: reviewed.filter((r) => r.review_state === "rejected").length },
    nightly_runs: { total: nightly.length, failed: nightly.filter((r) => r.ok === false).length, failed_in_a_row: failedInARow, last: nightly[0]?.finished_at ?? nightly[0]?.started_at ?? null },
    new_places: (fresh ?? []).map((v) => ({ name: v.name, city: v.city, state: v.region, status: v.status })),
    auto: {
      published: sumApplied("publish"), put_back: sumApplied("put_back"), hidden: sumApplied("hide"),
      went_live: (appliedRows ?? []).filter((r) => r.decision === "publish").slice(0, 25).map(label),
      hidden_places: (appliedRows ?? []).filter((r) => r.decision === "hide").slice(0, 25).map((r) => `${label(r)} (${(r.reasons ?? []).join(", ")})`),
    },
    audit: {
      picked_this_week: audits.filter((a) => a.picked_at >= weekAgo).length,
      waiting: audits.filter((a) => !a.outcome).length,
      this_week: accuracy(reviewedWeek),
      all_time: accuracy(audits),
      wrong_this_week: reviewedWeek.filter((a) => a.outcome === "wrong").slice(0, 25).map((a) => `${label(a)}${a.note ? ` (${a.note})` : ""}`),
    },
  };
}

/* ---------------- Community adds (DECISIONS 2026-12-08) ---------------- */

const SUBMISSION_BUCKET = "venue-submissions";

export type SubmissionItem = {
  id: string;
  kind: "drinker" | "venue" | "lead";
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  type: string | null;
  agaves: string[];
  website: string | null;
  menu_url: string | null;
  photo_url: string | null;
  email: string | null;
  role: string | null;
  message: string | null;
  lat: number | null;
  lng: number | null;
  geocode_note: string | null;
  created_at: string;
  /** The listed place it updates, when sent from a place's own link. */
  updates: { slug: string; name: string } | null;
  /** Listed places in the same state with a similar name: probably the same place. */
  maybe_same: { slug: string; name: string; city: string | null }[];
};

const normName = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/&/g, " and ")
  .replace(/[^a-z0-9]+/g, " ").replace(/\b(the|bar|restaurant|cantina|mezcaleria)\b/g, " ").replace(/\s+/g, " ").trim();

/** Open community adds, oldest first, each with a one-hour link to its photo. */
export async function submissionsQueue(db: SupabaseClient): Promise<SubmissionItem[]> {
  const { data, error } = await db.from("venue_submissions")
    .select("id,kind,name,address,city,region,venue_type,agaves,website,menu_url,photo_path,email,role,message,lat,lng,geocode_note,created_at,venue:venues(slug,name)")
    .eq("review_state", "open").order("created_at", { ascending: true }).limit(200);
  if (error) {
    // Before the 2026-12-08 migration the columns do not exist yet: show no adds rather than break the page.
    if (/column .* does not exist/i.test(error.message)) return [];
    throw new Error(error.message);
  }
  const rows = data ?? [];
  const paths = rows.map((r) => r.photo_path).filter((p): p is string => !!p);
  const signed = new Map<string, string>();
  if (paths.length) {
    const { data: urls } = await db.storage.from(SUBMISSION_BUCKET).createSignedUrls(paths, 3600);
    for (const u of urls ?? []) if (u.path && u.signedUrl) signed.set(u.path, u.signedUrl);
  }
  const regions = [...new Set(rows.map((r) => r.region).filter(Boolean))] as string[];
  const nearby = regions.length
    ? await readAll((from, to) => db.from("venues").select("slug,name,city,region").in("region", regions).neq("status", "closed").range(from, to))
    : [];
  return rows.map((r) => {
    const venue = (Array.isArray(r.venue) ? r.venue[0] : r.venue) as Row | null;
    const key = normName(r.name);
    const maybe = key ? nearby.filter((v) => v.region === r.region && (normName(v.name) === key ||
      (key.length >= 5 && (normName(v.name).includes(key) || key.includes(normName(v.name)))))) : [];
    return {
      id: r.id, kind: r.kind === "venue" || r.kind === "lead" ? r.kind : "drinker", name: r.name, address: r.address, city: r.city, state: r.region,
      type: r.venue_type, agaves: r.agaves ?? [], website: r.website, menu_url: r.menu_url,
      photo_url: r.photo_path ? signed.get(r.photo_path) ?? null : null, email: r.email, role: r.role, message: r.message,
      lat: r.lat, lng: r.lng, geocode_note: r.geocode_note, created_at: r.created_at,
      updates: venue?.slug ? { slug: venue.slug, name: venue.name } : null,
      maybe_same: venue?.slug ? [] : maybe.slice(0, 5).map((v) => ({ slug: v.slug, name: v.name, city: v.city })),
    };
  });
}

const slugPart = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ")
  .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

async function freeSlug(db: SupabaseClient, base: string): Promise<string> {
  for (let i = 1; i < 50; i++) {
    const slug = i === 1 ? base : `${base}-${i}`;
    const { data } = await db.from("venues").select("id").eq("slug", slug).maybeSingle();
    if (!data) return slug;
  }
  return `${base}-${Date.now().toString(36)}`;
}

export type SubmissionDecision = {
  submission_id?: string;
  action?: "approve" | "reject";
  reason?: string;
  /** Optional corrections from the review card. */
  lat?: number;
  lng?: number;
  name?: string;
  address?: string;
  city?: string;
  state?: string;
  /** Approve into this listed place instead of making a new one (a likely duplicate). */
  merge_into?: string;
};

/**
 * One tap on a community add. Approve makes the place live with tier "submitted" ("Submitted on [date]", no expiry),
 * or adds its agaves to the listed place it updates. Reject keeps the row on file with the reason. Either way the
 * photo stays private. A "lead" (our own lead check found the agaves on the place's website) is approved as a
 * website_only place, so the nightly run re-reads its site like any other.
 */
export async function decideSubmission(db: SupabaseClient, item: SubmissionDecision, caller: Caller): Promise<{ ok: boolean; error?: string; applied?: boolean; slug?: string }> {
  const id = typeof item.submission_id === "string" ? item.submission_id.trim() : "";
  if (!/^[0-9a-f-]{36}$/i.test(id)) return { ok: false, error: "submission_id missing" };
  const { data: sub, error } = await db.from("venue_submissions").select("*").eq("id", id).maybeSingle();
  if (error || !sub) return { ok: false, error: "submission not found" };
  if (sub.review_state !== "open") return { ok: false, error: `already ${sub.review_state}` };
  const reviewedBy = caller.via === "sheet" ? `${REVIEWER} (sheet)` : REVIEWER;
  const now = new Date().toISOString();

  if (item.action === "reject") {
    const reason = String(item.reason ?? "").trim().slice(0, 300);
    if (!reason) return { ok: false, error: "a reject needs a reason" };
    const { error: upd } = await db.from("venue_submissions")
      .update({ review_state: "rejected", reviewed_by: reviewedBy, reviewed_at: now, reject_reason: reason }).eq("id", id).eq("review_state", "open");
    return upd ? { ok: false, error: upd.message } : { ok: true, applied: false };
  }
  if (item.action !== "approve") return { ok: false, error: "action must be approve or reject" };

  const agaves: string[] = (sub.agaves ?? []).filter((a: string) => a && a !== "espadin");
  if (agaves.length < 2) return { ok: false, error: "needs at least two agaves" };
  const isLead = sub.kind === "lead";
  const claimKind = sub.kind === "venue" ? "owner_confirmed" : isLead ? "species_listed" : "community";
  const sourceKind = sub.kind === "venue" ? "owner" : isLead ? (sub.venue_type === "store" ? "catalog_product" : "menu_line") : "community";

  let venueId: string | null = sub.venue_id ?? null;
  let slug: string | undefined;
  if (!venueId && item.merge_into) {
    const { data: target } = await db.from("venues").select("id,slug").eq("slug", item.merge_into).maybeSingle();
    if (!target) return { ok: false, error: "the place to merge into was not found" };
    venueId = target.id;
  }

  if (venueId) {
    // An update to a listed place: its own tier and dates stay; the agaves are added (any already there stay too).
    const { data: target } = await db.from("venues").select("id,slug,status").eq("id", venueId).maybeSingle();
    if (!target) return { ok: false, error: "the listed place no longer exists" };
    slug = target.slug;
    if (target.status === "hidden" || target.status === "candidate" || target.status === "in_review") {
      const { error: sErr } = await db.from("venues").update({ status: "published" }).eq("id", venueId);
      if (sErr) return { ok: false, error: sErr.message };
    }
    if (sub.kind === "venue") await db.from("venues").update({ owner_confirmed_at: now }).eq("id", venueId);
  } else {
    const lat = typeof item.lat === "number" ? item.lat : sub.lat;
    const lng = typeof item.lng === "number" ? item.lng : sub.lng;
    if (!validPin(lat, lng)) return { ok: false, error: "no pin yet: paste the latitude and longitude, then approve" };
    const region = (item.state ?? sub.region ?? "").toString().trim().toUpperCase().slice(0, 2) || null;
    const city = (item.city ?? sub.city ?? "").toString().trim() || null;
    if (!region || !city) return { ok: false, error: "add the city and state, then approve" };
    const name = String(item.name ?? sub.name ?? "").trim().slice(0, 200);
    const address = String(item.address ?? sub.address ?? "").trim().slice(0, 300) || null;
    if (!name || isWebAddressName(name)) return { ok: false, error: "the name is still a web address: type the place's real name, then approve" };
    if (isLead && !address) return { ok: false, error: "add the street address, then approve" };
    slug = await freeSlug(db, [slugPart(name), slugPart(city), region.toLowerCase()].filter(Boolean).join("-"));
    let domain: string | null = null;
    try { domain = sub.website ? new URL(sub.website).hostname.replace(/^www\./, "").toLowerCase() : null; } catch { domain = null; }
    const pLat = Math.round(lat * 1e6) / 1e6, pLng = Math.round(lng * 1e6) / 1e6;
    const { data: made, error: vErr } = await db.from("venues").insert({
      slug, name, name_normalized: slugPart(name).replace(/-/g, " ") || name.toLowerCase(), address, city, region,
      country_code: "US", lat: pLat, lng: pLng, geom: `SRID=4326;POINT(${pLng} ${pLat})`, geohash7: geohash7(pLat, pLng),
      website: sub.website, website_domain: domain, status: "published", venue_type: sub.venue_type ?? "bar",
      chain_status: "unknown", verification_tier: isLead ? "website_only" : "submitted", first_seen_at: sub.created_at, last_checked_at: sub.created_at,
      pin_verified_at: now, owner_confirmed_at: sub.kind === "venue" ? now : null,
      notes: `${isLead ? "Lead" : "Community add"} ${sub.id} (${sub.kind}), approved by ${reviewedBy} ${now.slice(0, 10)}`,
    }).select("id").single();
    if (vErr || !made) return { ok: false, error: vErr?.message ?? "could not make the place" };
    venueId = made.id;
    const overtureId = isLead ? String(sub.geocode_note ?? "").match(/^Overture (\S+)/)?.[1] : undefined;
    await db.from("venue_sources").insert(overtureId
      ? { venue_id: venueId, source: "overture", source_id: overtureId, licence: "CDLA-Permissive-2.0", raw: { kind: sub.kind, submission: sub.id } }
      : { venue_id: venueId, source: "submission", source_id: sub.id, raw: { kind: sub.kind, menu_url: sub.menu_url } });
  }

  const { data: have } = await db.from("venue_claims").select("species_slug").eq("venue_id", venueId).eq("state", "approved");
  const already = new Set((have ?? []).map((c) => c.species_slug));
  const claims = agaves.filter((a) => !already.has(a)).map((a) => ({
    venue_id: venueId, kind: claimKind, source_kind: sourceKind, species_slug: a, state: "approved", confidence: "normal",
    reviewed_by: reviewedBy, reviewed_at: now, created_at: sub.created_at,
    line_text: `${sub.kind === "venue" ? "Sent by the venue" : isLead ? "Listed on their website" : "Spotted by a drinker"} on ${String(sub.created_at).slice(0, 10)}`,
  }));
  if (claims.length) {
    const { error: cErr } = await db.from("venue_claims").insert(claims);
    if (cErr) return { ok: false, error: `place saved, agaves not saved: ${cErr.message}` };
  }
  const { error: upd } = await db.from("venue_submissions")
    .update({ review_state: "approved", reviewed_by: reviewedBy, reviewed_at: now, venue_id: venueId }).eq("id", id);
  if (upd) return { ok: false, error: upd.message };
  return { ok: true, applied: true, slug };
}
