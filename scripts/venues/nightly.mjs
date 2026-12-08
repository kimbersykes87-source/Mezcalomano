// Nightly venues run, Phase 1 (automation handoff 4 Dec 2026). Scores every venue and records what the
// auto-approve rule would do. It NEVER changes venues.status in Phase 1: there is no code path for that here.
//
//   node scripts/venues/nightly.mjs                 read only: prints a summary, saves .tmp/venues/decisions_<date>.json
//   node scripts/venues/nightly.mjs --write         also writes venue_decisions (dry_run = true), venues.confidence_score
//                                                   and venues.queue_reason, and one pipeline_runs row (stage nightly)
//   node scripts/venues/nightly.mjs --stages all    first runs resolve, geocode_check, fetch_menu and extract (they write
//                                                   their own rows: snapshots, proposed claims, merge_review, pins)
//
// Env (from .env.local or GitHub secrets, never printed): NEXT_PUBLIC_SUPABASE_URL or SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY.
// AUTO_PUBLISH is read and reported only. Phase 2 adds the publish path behind AUTO_PUBLISH=1 and VENUES_PUBLISH_WRITES=1.

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createClient } from "@supabase/supabase-js";
import { buildAliasTable } from "./lib/aliases.mjs";
import { parseArgs } from "./lib/stage.mjs";
import { pickRechecks, recheckOutcome, signalsAfterRecheck, RECHECK_LIMIT } from "./lib/recheck.mjs";
import { auditDue, pickWeeklyAudit } from "./lib/audit.mjs";
import { classifyVenue, normalizeClaims, applyJumpHold, sharedDomains, chainDomains, angustifoliaSlugs, settledByReview, planApply, claimsToApprove } from "./lib/decide.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
for (const f of [".env.local", ".env"]) {
  const p = path.join(root, f);
  if (!fs.existsSync(p)) continue;
  for (const line of fs.readFileSync(p, "utf-8").split("\n")) {
    const m = line.match(/^([^#=]+)=(.*)$/);
    if (m && !process.env[m[1].trim()]) process.env[m[1].trim()] = m[2].trim().replace(/^["']|["']$/g, "");
  }
}

const args = parseArgs();
const WRITE = Boolean(args.write);
// The publish step changes the site only with --write and AUTO_PUBLISH=1 (the kill switch in the workflow).
const APPLY = WRITE && process.env.AUTO_PUBLISH === "1";
const PAGE = 1000;
const now = new Date();
let failState = null; // { db, runId } once a run row exists, so a failure can be recorded

async function readAll(db, table, columns, filter = (q) => q) {
  const out = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await filter(db.from(table).select(columns)).range(from, from + PAGE - 1);
    if (error) throw new Error(`${table}: ${error.message}`);
    out.push(...data);
    if (data.length < PAGE) return out;
  }
}

function runEarlierStages(recheckIds = []) {
  const steps = [
    ["resolve.mjs"], ["geocode_check.mjs", "--limit", String(args["geocode-limit"] || 20)],
    ["fetch_menu.mjs", "--limit", String(args["fetch-limit"] || 25)],
    ...(recheckIds.length ? [["fetch_menu.mjs", "--ids", recheckIds.join(",")]] : []),
    ["extract.mjs"],
  ];
  const results = {};
  for (const [file, ...rest] of steps) {
    const r = spawnSync(process.execPath, [path.join(root, "scripts", "venues", file), ...rest], { stdio: "inherit", cwd: root });
    results[file.replace(".mjs", "")] = r.status === 0 ? "ok" : "failed";
  }
  return results;
}

async function main() {
  const url = process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are needed (in .env.local or secrets).");
  const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  let runId = null;
  if (WRITE) {
    const { data, error } = await db.from("pipeline_runs").insert({ stage: "nightly" }).select("id").single();
    if (error) throw new Error(`pipeline_runs: ${error.message}`);
    runId = data.id;
    failState = { db, runId };
  }

  // Re-checks: live places whose newest evidence is due (recheck.mjs), fetched with the new places.
  const runStart = new Date().toISOString();
  const variantSlugsEarly = angustifoliaSlugs(buildAliasTable(fs.readFileSync(path.join(root, "data", "Species_Final - Website.csv"), "utf8")));
  let recheckIds = [];
  if (args.stages === "all") {
    // Community adds (tier "submitted", DECISIONS 2026-12-08) have no website evidence to re-read: never re-checked here.
    const live = await readAll(db, "venues", "id,status,venue_type,website,last_checked_at", (q) => q.eq("status", "published")
      .or("verification_tier.is.null,verification_tier.not.in.(submitted,sales_data)"));
    const evidence = await readAll(db, "venue_claims", "venue_id,state,snapshot:venue_menu_snapshots(fetched_at)", (q) => q.neq("state", "rejected"));
    const newest = new Map();
    for (const c of evidence) {
      const at = (Array.isArray(c.snapshot) ? c.snapshot[0] : c.snapshot)?.fetched_at;
      if (at && (!newest.has(c.venue_id) || at > newest.get(c.venue_id))) newest.set(c.venue_id, at);
    }
    recheckIds = pickRechecks(live, newest, now, Number(args["recheck-limit"] ?? RECHECK_LIMIT));
  }
  const stages = args.stages === "all" ? runEarlierStages(recheckIds) : { earlier_stages: "skipped" };
  const recheck = recheckIds.length && WRITE ? await applyRechecks(db, recheckIds, runStart, variantSlugsEarly) : { picked: recheckIds.length };

  const variantSlugs = variantSlugsEarly;
  // Hidden places are scored only when the nightly run hid them and no person rejected them since,
  // so a hard signal that clears can put them back. Rejected places stay hidden for good.
  const reviewedBy = await latestReviews(db);
  const lastApplied = await lastAppliedDecisions(db);
  const venues = (await readAll(db, "venues",
    "id,slug,name,city,region,status,venue_type,chain_status,website,website_domain,verification_tier,licence_status,licence_expires_on,licence_checked_at,pin_verified_at,closed_signals,auto_published_at",
    // Community adds are settled by a person on the review page, not by the website rule: left out of scoring.
    (q) => q.in("status", ["candidate", "in_review", "published", "hidden"]).or("verification_tier.is.null,verification_tier.not.in.(submitted,sales_data)")))
    .filter((v) => v.status !== "hidden" || (lastApplied.get(v.id) === "hide" && reviewedBy.get(v.id)?.review_state !== "rejected"));
  const claimRows = await readAll(db, "venue_claims",
    "id,venue_id,kind,species_slug,species_group,line_text,heading,confidence,state,reviewed_at,expires_at,snapshot:venue_menu_snapshots(fetched_at,format,url)");
  const reports = await readAll(db, "venue_reports", "venue_id,kind,handled_at", (q) => q.is("handled_at", null));

  const claimsBy = new Map();
  for (const c of claimRows) {
    if (!claimsBy.has(c.venue_id)) claimsBy.set(c.venue_id, []);
    claimsBy.get(c.venue_id).push(c);
  }
  const reportsBy = new Map();
  for (const r of reports) reportsBy.set(r.venue_id, [...(reportsBy.get(r.venue_id) || []), r]);
  const shared = sharedDomains(venues.filter((v) => v.status !== "closed"));
  const chains = chainDomains(venues.filter((v) => v.status !== "closed"));

  const results = venues.map((venue) => ({ venue, claims: normalizeClaims(claimsBy.get(venue.id) || [], variantSlugs) })).map(({ venue, claims }) => ({
    venue,
    claims,
    result: classifyVenue({
      venue,
      claims,
      sharedWebsite: Boolean(venue.website_domain && shared.has(venue.website_domain)),
      chainSite: Boolean(venue.website_domain && chains.has(venue.website_domain)),
      openReports: reportsBy.get(venue.id) || [],
    }, now),
  }));
  const { held } = applyJumpHold(results);

  // Places Kimber already approved or rejected, with nothing material changed since, stay off the review queue.
  const openIds = new Set((await readAll(db, "venue_decisions", "venue_id", (q) => q.eq("review_state", "open"))).map((d) => d.venue_id));
  for (const r of results) r.settled = !openIds.has(r.venue.id) && settledByReview(reviewedBy.get(r.venue.id), r.result);
  const settled = results.filter((r) => r.settled).length;
  const plan = planApply(results, lastApplied);
  // Locations of a chain website get the Chain label (shown on the site), so it waits for AUTO_PUBLISH=1.
  const markChain = results.filter((r) => r.venue.website_domain && chains.has(r.venue.website_domain) && r.venue.chain_status !== "chain").map((r) => r.venue.id);
  const planned = { publish: plan.publish.length, put_back: plan.put_back.length, hide: plan.hide.length, mark_chain: markChain.length };

  // Summary: decision against current status, and the most common reasons.
  const matrix = {}, reasons = {};
  for (const { venue, result } of results) {
    const k = `${venue.status} -> ${result.decision}`;
    matrix[k] = (matrix[k] || 0) + 1;
    for (const r of result.reasons) reasons[`${result.decision}: ${r}`] = (reasons[`${result.decision}: ${r}`] || 0) + 1;
  }
  const scores = results.map((r) => r.result.score).sort((a, b) => a - b);
  const summary = {
    run_id: runId, write: WRITE, auto_publish_env: process.env.AUTO_PUBLISH ?? "unset (off)", publish_step: APPLY ? "on" : "dry run", publish_plan: planned,
    stages, rechecks: recheck, venues: results.length, jump_held: held, settled_by_review: settled, status_to_decision: matrix,
    reasons: Object.fromEntries(Object.entries(reasons).sort((a, b) => b[1] - a[1])),
    score_median: scores[Math.floor(scores.length / 2)] ?? null,
  };

  const outDir = path.join(root, ".tmp", "venues");
  fs.mkdirSync(outDir, { recursive: true });
  const outFile = path.join(outDir, `decisions_${now.toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(outFile, JSON.stringify({
    summary,
    venues: results.map(({ venue, result }) => ({
      slug: venue.slug, name: venue.name, city: venue.city, region: venue.region, status: venue.status, type: venue.venue_type,
      tier: venue.verification_tier, decision: result.decision, reasons: result.reasons, score: result.score, parts: result.parts,
      agaves: result.agaves, evidence_url: result.evidence_url,
    })).map((v, i) => (results[i].settled ? { ...v, settled_by_review: true } : v)),
    publish_plan: Object.fromEntries(Object.entries(plan).map(([k, list]) => [k, list.map((r) => `${r.venue.name} (${r.venue.city}, ${r.venue.region})`)])),
  }, null, 2));

  if (WRITE) await writeDecisions(db, runId, results);
  const applied = APPLY ? await applyPlan(db, plan) : { publish: 0, put_back: 0, hide: 0, claims_approved: 0 };
  if (APPLY && markChain.length) {
    const { error } = await db.from("venues").update({ chain_status: "chain" }).in("id", markChain);
    if (error) throw new Error(`mark chain: ${error.message}`);
    applied.marked_chain = markChain.length;
  }
  const audit = await weeklyAudit(db, runId, results, plan, reviewedBy);
  summary.audit = { due: audit.due, picked: audit.picked, ...(audit.note ? { note: audit.note } : {}) };
  if (audit.names.length) {
    const saved = JSON.parse(fs.readFileSync(outFile, "utf8"));
    fs.writeFileSync(outFile, JSON.stringify({ ...saved, summary, audit: audit.names }, null, 2));
  }

  // A failed earlier stage does not stop scoring, but it marks the night as failed so the digest reports it.
  const failedStages = Object.entries(stages).filter(([, s]) => s === "failed").map(([k]) => k);
  if (WRITE) {
    await db.from("pipeline_runs").update({
      ok: failedStages.length === 0, finished_at: new Date().toISOString(),
      counts: { venues: results.length, ...Object.fromEntries(Object.entries(matrix).map(([k, v]) => [k.replace(" -> ", "_to_"), v])), jump_held: held, settled_by_review: settled, applied, rechecks: recheck, audit: summary.audit },
      notes: `${APPLY ? "Publish step on" : "Publish step dry run (AUTO_PUBLISH not 1)"}: planned ${JSON.stringify(planned)}. Stages: ${JSON.stringify(stages)}`.slice(0, 500),
    }).eq("id", runId);
  }
  console.log(JSON.stringify(summary, null, 2));
  console.log(`Details: ${path.relative(root, outFile)}`);
  if (failedStages.length) { console.error(`[nightly] earlier stages failed: ${failedStages.join(", ")}`); process.exitCode = 1; }
}

/**
 * After tonight's fetch and extract: for each re-checked place with a menu fetched tonight, confirm the agaves found
 * (approve their proposed claims, expire approved claims for agaves no longer listed) or record a miss in
 * closed_signals. Claim changes reach the site, so they wait for AUTO_PUBLISH=1; the miss record is written with --write.
 */
async function applyRechecks(db, ids, since, variantSlugs) {
  const out = { picked: ids.length, fetched: 0, confirmed: 0, missed: 0, claims_approved: 0, claims_expired: 0 };
  const { data: venues, error } = await db.from("venues").select("id,closed_signals").in("id", ids);
  if (error) throw new Error(`recheck venues: ${error.message}`);
  const rows = await readAll(db, "venue_claims",
    "id,venue_id,kind,species_slug,species_group,line_text,heading,confidence,state,reviewed_at,expires_at,snapshot:venue_menu_snapshots(fetched_at,format,url)",
    (q) => q.in("venue_id", ids));
  const { data: snaps } = await db.from("venue_menu_snapshots").select("venue_id").in("venue_id", ids).eq("status", "ok").gte("fetched_at", since);
  const fetched = new Set((snaps ?? []).map((s) => s.venue_id));
  const at = new Date().toISOString();
  for (const v of venues ?? []) {
    if (!fetched.has(v.id)) continue; // no menu tonight (blocked, down): not a miss, evidence just ages
    out.fetched++;
    const mine = rows.filter((r) => r.venue_id === v.id);
    const isTonight = (r) => ((Array.isArray(r.snapshot) ? r.snapshot[0] : r.snapshot)?.fetched_at ?? "") >= since;
    const r = recheckOutcome(normalizeClaims(mine.filter(isTonight), variantSlugs), normalizeClaims(mine.filter((x) => !isTonight(x)), variantSlugs));
    out[r.outcome === "miss" ? "missed" : "confirmed"]++;
    const { error: sErr } = await db.from("venues").update({ closed_signals: signalsAfterRecheck(v.closed_signals, r.outcome, at) }).eq("id", v.id);
    if (sErr) throw new Error(`recheck signals: ${sErr.message}`);
    if (!APPLY) continue;
    if (r.approve.length) {
      const { error: e } = await db.from("venue_claims").update({ state: "approved", reviewed_by: "recheck", reviewed_at: at }).in("id", r.approve).eq("state", "proposed");
      if (e) throw new Error(`recheck approve: ${e.message}`);
      out.claims_approved += r.approve.length;
    }
    if (r.expire.length) {
      const { error: e } = await db.from("venue_claims").update({ expires_at: at }).in("id", r.expire);
      if (e) throw new Error(`recheck expire: ${e.message}`);
      out.claims_expired += r.expire.length;
    }
  }
  return out;
}

/**
 * Weekly audit (lib/audit.mjs): about once a week pick 10 machine-published live places nobody approved, for the review
 * sheet. The picks are written with --write; a read-only run reports what it would pick.
 */
async function weeklyAudit(db, runId, results, plan, reviewedBy) {
  const { data, error } = await db.from("venue_audits").select("venue_id,picked_at,outcome").order("picked_at", { ascending: false }).limit(5000);
  if (error && WRITE) throw new Error(`venue_audits: ${error.message}`);
  const audits = data ?? [];
  const note = error ? "venue_audits table not there yet: preview only" : null;
  const lastPickedAt = audits[0]?.picked_at ?? null;
  if (!auditDue(lastPickedAt, now)) return { due: false, picked: 0, names: [] };
  const at = now.toISOString();
  const after = new Map([...plan.publish.map((r) => [r.venue.id, "published"]), ...plan.put_back.map((r) => [r.venue.id, "published"]), ...plan.hide.map((r) => [r.venue.id, "hidden"])]);
  const venues = results.map(({ venue }) => ({
    ...venue,
    status: after.get(venue.id) ?? venue.status,
    auto_published_at: plan.publish.some((r) => r.venue.id === venue.id) ? at : venue.auto_published_at,
  }));
  const approved = new Set([...reviewedBy.values()].filter((r) => r.review_state === "approved").map((r) => r.venue_id));
  const ids = pickWeeklyAudit({ venues, approved, audits, lastPickedAt, now });
  const byId = new Map(venues.map((v) => [v.id, v]));
  const names = ids.map((id) => { const v = byId.get(id); return `${v.name} (${v.city}, ${v.region}, ${v.venue_type})`; });
  if (WRITE && ids.length) {
    const { error: e } = await db.from("venue_audits").insert(ids.map((venue_id) => ({ venue_id, run_id: runId })));
    if (e) throw new Error(`venue_audits insert: ${e.message}`);
  }
  return { due: true, picked: ids.length, names, note };
}

/** Decision of the last row the publish step applied, per venue (put back needs to know the run hid it). */
async function lastAppliedDecisions(db) {
  const rows = await readAll(db, "venue_decisions", "venue_id,decision,applied_at",
    (q) => q.not("applied_at", "is", null).order("applied_at", { ascending: false }));
  const by = new Map();
  for (const r of rows) if (!by.has(r.venue_id)) by.set(r.venue_id, r.decision);
  return by;
}

/** Apply tonight's plan: status changes, counted claims approved, and the decision rows marked applied. */
async function applyPlan(db, plan) {
  const at = new Date().toISOString();
  const ids = (list) => list.map((r) => r.venue.id);
  const chunks = (a) => Array.from({ length: Math.ceil(a.length / 200) }, (_, i) => a.slice(i * 200, i * 200 + 200));
  const update = async (table, values, list, label) => {
    for (const part of chunks(list)) {
      const { error } = await db.from(table).update(values).in(table === "venues" ? "id" : "venue_id", part);
      if (error) throw new Error(`${label}: ${error.message}`);
    }
  };
  const live = [...plan.publish, ...plan.put_back];
  const claimIds = live.flatMap((r) => claimsToApprove(r.claims));
  for (const part of chunks(claimIds)) {
    const { error } = await db.from("venue_claims").update({ state: "approved", reviewed_by: "nightly", reviewed_at: at }).in("id", part).eq("state", "proposed");
    if (error) throw new Error(`approve claims: ${error.message}`);
  }
  await update("venues", { status: "published", auto_published_at: at }, ids(plan.publish), "publish");
  await update("venues", { status: "published" }, ids(plan.put_back), "put back");
  await update("venues", { status: "hidden" }, ids(plan.hide), "hide");
  for (const part of chunks(ids([...live, ...plan.hide]))) {
    const { error } = await db.from("venue_decisions").update({ dry_run: false, applied_at: at }).in("venue_id", part).eq("review_state", "open");
    if (error) throw new Error(`mark applied: ${error.message}`);
  }
  return { publish: plan.publish.length, put_back: plan.put_back.length, hide: plan.hide.length, claims_approved: claimIds.length };
}

/** Latest approved or rejected review per venue. */
async function latestReviews(db) {
  const rows = await readAll(db, "venue_decisions", "venue_id,decision,reasons,agaves,review_state,reviewed_at",
    (q) => q.in("review_state", ["approved", "rejected"]).order("reviewed_at", { ascending: false }));
  const by = new Map();
  for (const r of rows) if (!by.has(r.venue_id)) by.set(r.venue_id, r);
  return by;
}

/** One open row per venue: refresh it when the decision is unchanged, otherwise supersede it and add a new one.
 *  A place with no open row that Kimber already reviewed gets no new row unless something material changed. */
async function writeDecisions(db, runId, results) {
  const open = await readAll(db, "venue_decisions", "id,venue_id,decision,reasons", (q) => q.eq("review_state", "open"));
  const openBy = new Map(open.map((d) => [d.venue_id, d]));
  const inserts = [], supersede = [];
  for (const { venue, result, settled } of results) {
    if (settled) {
      const { error } = await db.from("venues").update({ confidence_score: result.score, queue_reason: null }).eq("id", venue.id);
      if (error) throw new Error(`venues score: ${error.message}`);
      continue;
    }
    const row = {
      run_id: runId, venue_id: venue.id, decided_at: now.toISOString(), decision: result.decision, reasons: result.reasons,
      score: result.score, agaves: result.agaves, evidence: result.evidence, evidence_url: result.evidence_url, dry_run: true,
    };
    const prev = openBy.get(venue.id);
    if (prev && prev.decision === result.decision && JSON.stringify(prev.reasons) === JSON.stringify(result.reasons)) {
      const { error } = await db.from("venue_decisions").update(row).eq("id", prev.id);
      if (error) throw new Error(`venue_decisions update: ${error.message}`);
    } else {
      if (prev) supersede.push(prev.id);
      inserts.push(row);
    }
    const { error } = await db.from("venues").update({ confidence_score: result.score, queue_reason: result.queue_reason }).eq("id", venue.id);
    if (error) throw new Error(`venues score: ${error.message}`);
  }
  for (let i = 0; i < supersede.length; i += 200) {
    const { error } = await db.from("venue_decisions").update({ review_state: "superseded" }).in("id", supersede.slice(i, i + 200));
    if (error) throw new Error(`venue_decisions supersede: ${error.message}`);
  }
  for (let i = 0; i < inserts.length; i += 200) {
    const { error } = await db.from("venue_decisions").insert(inserts.slice(i, i + 200));
    if (error) throw new Error(`venue_decisions insert: ${error.message}`);
  }
}

main().catch(async (err) => {
  console.error("[nightly] failed:", String(err?.message || err).slice(0, 500));
  if (failState) await failState.db.from("pipeline_runs").update({ ok: false, finished_at: new Date().toISOString(), notes: String(err?.message || err).slice(0, 500) }).eq("id", failState.runId);
  process.exitCode = 1;
});
