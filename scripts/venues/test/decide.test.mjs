import test from "node:test";
import assert from "node:assert/strict";
import { scoreVenue, agavePoints, linePoints, freshnessPoints, AUTO_MIN } from "../lib/score.mjs";
import { classifyVenue, normalizeClaims, applyJumpHold, sharedDomains, angustifoliaSlugs, karwinskiiForms, settledByReview, planApply, claimsToApprove, chainDomains } from "../lib/decide.mjs";
import { statusFor } from "../apply_reviews.mjs";
import { table } from "./helpers.mjs";

const NOW = new Date("2026-12-04T12:00:00Z");
const recent = "2026-12-01T00:00:00Z";
const venue = {
  status: "published", venue_type: "bar", chain_status: "independent", website: "https://x.com", website_domain: "x.com",
  verification_tier: "licence", licence_status: "active", licence_expires_on: "2027-06-01", closed_signals: [], region: "NY",
};
const row = (sp, line, extra = {}) => ({
  species_slug: sp, species_group: null, line_text: line, heading: "Mezcal", confidence: "normal", state: "approved",
  snapshot: { fetched_at: recent, format: "html", url: "https://x.com/menu" }, ...extra,
});
const claims = (rows) => normalizeClaims(rows);

test("score parts add up and stay within 0 to 100", () => {
  assert.equal(agavePoints(0), 0);
  assert.equal(agavePoints(2), 30);
  assert.equal(agavePoints(9), 48);
  assert.equal(linePoints(2, true), 18);
  assert.equal(linePoints(0, true), 0);
  assert.equal(freshnessPoints(recent, NOW), 13);
  assert.equal(freshnessPoints("2025-01-01T00:00:00Z", NOW), 0);
  const top = scoreVenue({ claims: ["a", "b", "c", "d", "e"].map((s, i) => ({ species_slug: s, line_text: `l${i}`, confidence: "strong", observed_at: recent })), tier: "licence", pinChecked: true }, NOW);
  assert.equal(top.score, 100);
  const worst = scoreVenue({ claims: [], tier: null, openReports: 1, closureSignal: true, sharedWebsite: true }, NOW);
  assert.equal(worst.score, 0);
});

test("a licence-tier bar with 2 fresh agaves on 2 lines publishes", () => {
  const r = classifyVenue({ venue, claims: claims([row("tobala", "Tobalá 2oz $18"), row("tepextate", "Tepextate 2oz $20")]) }, NOW);
  assert.equal(r.decision, "publish");
  assert.ok(r.score >= AUTO_MIN);
  assert.deepEqual(r.agaves, ["tepextate", "tobala"]);
  assert.equal(r.evidence_url, "https://x.com/menu");
});

test("a website-only place with no checked pin is held, not queued", () => {
  const v = { ...venue, verification_tier: "website_only", pin_verified_at: null };
  const r = classifyVenue({ venue: v, claims: claims([row("tobala", "a"), row("tepextate", "b")]) }, NOW);
  assert.equal(r.decision, "hold");
  assert.ok(r.reasons.includes("pin_not_within_100m"));
});

test("a website-only place with a checked pin but a low score is in the grey zone", () => {
  const v = { ...venue, verification_tier: "website_only", pin_verified_at: recent };
  const old = { fetched_at: "2026-03-01T00:00:00Z", format: "html", url: "u" };
  const r = classifyVenue({ venue: v, claims: claims([row("tobala", "a", { snapshot: old }), row("tepextate", "b", { snapshot: old })]) }, NOW);
  assert.equal(r.decision, "queue");
  assert.ok(r.reasons.includes("grey_zone_score"));
});

test("one agave goes to the review sheet", () => {
  const r = classifyVenue({ venue, claims: claims([row("tobala", "Tobalá $18")]) }, NOW);
  assert.equal(r.decision, "queue");
  assert.match(r.queue_reason, /one_agave/);
});

test("cocktail-only mentions of two agaves go to the review sheet", () => {
  const weak = { confidence: "weak" };
  const r = classifyVenue({ venue, claims: claims([row("tobala", "Tobalá margarita", weak), row("tepextate", "Tepextate sour", weak)]) }, NOW);
  assert.equal(r.decision, "queue");
  assert.ok(r.reasons.includes("weak_or_cocktail_lines"));
});

test("OCR lines never count", () => {
  const ocr = { snapshot: { fetched_at: recent, format: "ocr", url: "u" } };
  const r = classifyVenue({ venue, claims: claims([row("tobala", "a", ocr), row("tepextate", "b", ocr)]) }, NOW);
  assert.equal(r.decision, "queue");
  assert.ok(r.reasons.includes("ocr_only"));
});

test("rejected claims are ignored and a shared website is queued", () => {
  const rows = [row("tobala", "a"), row("tepextate", "b"), row("arroqueno", "c", { state: "rejected" })];
  assert.equal(normalizeClaims(rows).length, 2);
  const r = classifyVenue({ venue, claims: claims(rows), sharedWebsite: true }, NOW);
  assert.equal(r.decision, "queue");
  assert.ok(r.reasons.includes("shared_website"));
});

test("an open report hides", () => {
  const r = classifyVenue({ venue, claims: claims([row("tobala", "a"), row("tepextate", "b")]), openReports: [{}] }, NOW);
  assert.equal(r.decision, "hide");
});

test("a pin mismatch from the geocode check queues for a pin fix instead of hiding", () => {
  const v = { ...venue, verification_tier: "website_only", closed_signals: [{ type: "pin_mismatch", meters: 400, resolved: false }] };
  const r = classifyVenue({ venue: v, claims: claims([row("tobala", "a"), row("tepextate", "b")]) }, NOW);
  assert.equal(r.decision, "queue");
  assert.match(r.queue_reason, /pin_mismatch/);
  const closed = { ...venue, closed_signals: [{ type: "domain_parked", resolved: false }] };
  assert.equal(classifyVenue({ venue: closed, claims: claims([row("tobala", "a"), row("tepextate", "b")]) }, NOW).decision, "hide");
});

test("nothing found is held", () => {
  const r = classifyVenue({ venue: { ...venue, status: "candidate" }, claims: [] }, NOW);
  assert.equal(r.decision, "hold");
});

test("the jump hold queues every new publish over the limit, and leaves published venues alone", () => {
  const mk = (status) => ({ venue: { status }, result: { decision: "publish", reasons: [], queue_reason: null } });
  const small = [mk("candidate"), mk("candidate"), mk("published")];
  assert.equal(applyJumpHold(small, 2).held, 0);
  const big = [mk("candidate"), mk("candidate"), mk("candidate"), mk("published")];
  const out = applyJumpHold(big, 2);
  assert.equal(out.held, 3);
  assert.equal(big[3].result.decision, "publish");
  assert.equal(big[0].result.queue_reason, "jump_hold");
});

test("shared domains are found across states only", () => {
  const s = sharedDomains([
    { website_domain: "a.com", region: "NY" }, { website_domain: "a.com", region: "NY" },
    { website_domain: "b.com", region: "NY" }, { website_domain: "b.com", region: "CA" },
  ]);
  assert.deepEqual([...s], ["b.com"]);
});

test("angustifolia relatives are read from the alias table", () => {
  const slugs = angustifoliaSlugs(table);
  assert.ok(slugs.size > 0);
  assert.ok(!slugs.has("espadin"));
});

test("karwinskii names are read as separate deck agaves", () => {
  assert.deepEqual(karwinskiiForms("Madre Cuixe, Real Minero"), ["madrecuixe"]);
  assert.deepEqual(karwinskiiForms("Ensamble Madrecuishe y Tobasiche"), ["madrecuixe", "tobaziche"]);
  assert.deepEqual(karwinskiiForms("Bicuixe | Barril | Cuishe"), ["bicuixe", "barril", "cuishe"]);
  assert.deepEqual(karwinskiiForms("Agave karwinskii"), []);
});

test("two karwinskii names count as two agaves and can publish", () => {
  const g = (line) => row(null, line, { species_group: "cuishe_group" });
  const r = classifyVenue({ venue, claims: claims([g("Madrecuixe, Del Maguey"), g("Tobaziche, Rey Campero")]) }, NOW);
  assert.deepEqual(r.agaves, ["madrecuixe", "tobaziche"]);
  assert.equal(r.decision, "publish");
});

test("a bare karwinskii line adds no second agave beside a named form", () => {
  const g = (line) => row(null, line, { species_group: "cuishe_group" });
  const r = classifyVenue({ venue, claims: claims([g("Madrecuixe, Del Maguey"), g("Agave karwinskii, joven")]) }, NOW);
  assert.deepEqual(r.agaves, ["madrecuixe"]);
  const alone = classifyVenue({ venue, claims: claims([g("Agave karwinskii, joven"), row("tobala", "Tobala, Real Minero")]) }, NOW);
  assert.deepEqual(alone.agaves, ["tobala"]);   // a bare karwinskii line is never an agave (DECISIONS 2026-12-05)
});

test("a reviewed place stays settled until something material changes", () => {
  const review = { decision: "queue", reasons: ["pin_mismatch", "pin_not_within_100m"], agaves: ["cuishe_group", "tobala"] };
  const same = { decision: "queue", reasons: ["pin_mismatch", "pin_not_within_100m"], agaves: ["madrecuixe", "tobala"] };
  assert.equal(settledByReview(review, same), true);
  assert.equal(settledByReview(review, { ...same, reasons: ["pin_mismatch"] }), true);
  assert.equal(settledByReview(review, { ...same, agaves: ["madrecuixe", "tobala", "tepextate"] }), true);
  assert.equal(settledByReview(review, { ...same, reasons: [...same.reasons, "shared_website"] }), false);
  assert.equal(settledByReview(review, { ...same, agaves: ["tobala"] }), false);
  assert.equal(settledByReview(review, { decision: "hide", reasons: ["closure_signal"], agaves: same.agaves }), false);
  assert.equal(settledByReview(null, same), false);
  assert.equal(settledByReview(review, { decision: "publish", reasons: [], agaves: same.agaves }), false);
});

test("catch-up maps the latest review to the status the review page now sets", () => {
  assert.equal(statusFor("approved", "in_review"), "published");
  assert.equal(statusFor("approved", "published"), null);
  assert.equal(statusFor("rejected", "published"), "hidden");
  assert.equal(statusFor("rejected", "hidden"), null);
  assert.equal(statusFor("rejected", "closed"), null);
});

test("the publish step adds passing places, hides hard signals, puts back only what it hid, and leaves the rest", () => {
  const r = (id, status, decision, extra = {}) => ({ venue: { id, status }, result: { decision }, ...extra });
  const results = [
    r("new", "candidate", "publish"),
    r("review", "in_review", "publish"),
    r("live", "published", "publish"),
    r("liveQueue", "published", "queue"),
    r("liveHold", "published", "hold"),
    r("closing", "published", "hide"),
    r("approvedHide", "published", "hide", { settled: true }),
    r("autoHidden", "hidden", "publish"),
    r("otherHidden", "hidden", "publish"),
    r("candQueue", "candidate", "queue"),
  ];
  const plan = planApply(results, new Map([["autoHidden", "hide"], ["otherHidden", "publish"]]));
  assert.deepEqual(plan.publish.map((x) => x.venue.id), ["new", "review"]);
  assert.deepEqual(plan.put_back.map((x) => x.venue.id), ["autoHidden"]);
  assert.deepEqual(plan.hide.map((x) => x.venue.id), ["closing"]);
});

test("publishing approves only the proposed claims that counted", () => {
  const c = normalizeClaims([
    row("tobala", "Tobala", { id: "a", state: "proposed" }),
    row("tepextate", "Tepextate", { id: "b", state: "approved" }),
    row("jabali", "Jabali", { id: "c", state: "proposed", confidence: "weak" }),
    row("cuishe", "Cuishe", { id: "d", state: "rejected" }),
  ]);
  assert.deepEqual(claimsToApprove(c), ["a"]);
});

test("a website shared across states by 4 or more locations is a chain", () => {
  const v = (d, region) => ({ website_domain: d, region });
  const venues = [
    v("wally.com", "CA"), v("wally.com", "CA"), v("wally.com", "CA"), v("wally.com", "NV"),
    v("twostate.com", "NY"), v("twostate.com", "NJ"),
    v("local.com", "TX"), v("local.com", "TX"), v("local.com", "TX"), v("local.com", "TX"),
  ];
  assert.deepEqual([...chainDomains(venues)], ["wally.com"]);
});

test("a chain location passes on its own pin; a shared website that is not a chain still queues", () => {
  const rows = claims([row("tobala", "Tobala, Real Minero"), row("tepextate", "Tepextate, Rey Campero")]);
  const chain = classifyVenue({ venue, claims: rows, sharedWebsite: true, chainSite: true }, NOW);
  assert.equal(chain.decision, "publish");
  assert.ok(!chain.reasons.includes("shared_website"));
  const notChain = classifyVenue({ venue, claims: rows, sharedWebsite: true }, NOW);
  assert.equal(notChain.decision, "queue");
  assert.ok(notChain.reasons.includes("shared_website"));
  const noPin = classifyVenue({ venue: { ...venue, verification_tier: "website_only", pin_verified_at: null }, claims: rows, sharedWebsite: true, chainSite: true }, NOW);
  assert.equal(noPin.decision, "hold");
  assert.ok(noPin.reasons.includes("pin_not_within_100m"));
});
