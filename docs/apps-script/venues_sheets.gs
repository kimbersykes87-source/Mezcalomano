/**
 * Mezcalómano venues sheets (automation handoff 4 Dec 2026, Phase 2). Bound to the "Venues review" sheet in
 * Shared Drive 05_WEBSITE/VENUES; also writes the "Venues all places" sheet by its ID. Runs as hola@.
 *
 * Supabase stays the source of truth. The sheets pull from protected routes on admin.mezcalomano.com:
 *   GET  /api/admin/venues/review-queue   GET /api/admin/venues/all-places   GET /api/admin/venues/digest
 *   POST /api/admin/venues/decide
 *
 * Script Properties (Project Settings > Script properties). Never put the token in this file:
 *   VENUES_SHEET_TOKEN     the same value as Vercel's VENUES_SHEET_TOKEN
 *   ALL_PLACES_SHEET_ID    optional, ID of the "Venues all places" spreadsheet (built in below)
 *   VENUES_API_BASE        optional, defaults to https://admin.mezcalomano.com
 *   DIGEST_TO              optional, defaults to hola@mezcalomano.com
 *
 * "Publish approved" puts approved places live; "Remove rejected" hides rejected ones (kept on file, never deleted).
 * Rows marked "Audit" are the weekly audit of places the machine put live: approve = right, reject = wrong (hidden).
 * Triggers (installVenuesTriggers): all places nightly about 05:00 London, review sheet rebuild and digest email
 * Mondays about 06:00 London.
 * Source of truth for this code: repo docs/apps-script/venues_sheets.gs.
 * Installed 2026-12-04 as project "Venues sheets" (script 1iO3EoY7mCwdDRfAxKf1c-ExIJEurIAueLBKLe7yzcb8vtOI2ybnzTxkq),
 * bound to "Venues review" (1Jdr1pKD78afiu2b_5kbTVqD5zd_NL6f9p2T-fF2BpPk).
 */

var REVIEW_TAB = "Needs verifying";
var PLACES_TAB = "All places";
var OUTREACH_TAB = "Outreach";
var REVIEW_HEADERS = [
  "Action", "Reject reason", "Would", "Name", "City", "State", "Type", "Tier", "Score", "Why it is here", "Agaves counted",
  "Evidence (first lines)", "Evidence page", "Website", "Licence", "Pin off by (m)", "Found", "Review page", "decision_id",
];
var PLACES_HEADERS = [
  "name", "slug", "type", "chain", "address", "city", "state", "zip", "lat", "lng", "website", "menu_url", "public_email",
  "email_page", "agave_count", "agaves", "tier", "licence_state", "licence_number", "status", "score", "queue_reason",
  "first_seen", "last_checked", "published_by", "owner_confirmed", "opted_out",
];
var OUTREACH_HEADERS = ["slug", "name", "city", "state", "outreach status", "outreach notes", "contact name (from their site)", "last contacted"];

var REASONS = {
  audit: "Weekly audit: put live by the machine, is it right?",
  pin_mismatch: "Pin far from the address",
  pin_not_within_100m: "Pin not confirmed within 100 m",
  single_product_only: "One bottle or flight only",
  one_agave: "One agave only",
  weak_or_cocktail_lines: "Cocktail or prose mentions only",
  ocr_only: "Scanned image only",
  shared_website: "Website shared across states",
  grey_zone_score: "Score below 60",
  jump_hold: "Too many new places in one run",
  licence_not_active: "Licence not active",
  licence_expired: "Licence expired",
  closure_signal: "Closure signal",
  open_report: "Open problem report",
  species_gone_twice: "Agaves missing twice",
  evidence_expired: "Evidence too old",
};

// ---------- menu ----------

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu("Venues")
    .addItem("Publish approved", "publishApproved")
    .addItem("Remove rejected", "removeRejected")
    .addSeparator()
    .addItem("Rebuild this sheet now", "rebuildReview")
    .addItem("Refresh all places now", "refreshAllPlaces")
    .addItem("Send the weekly digest now", "sendDigest")
    .addSeparator()
    .addItem("Install weekly and nightly triggers", "installVenuesTriggers")
    .addItem("Remove triggers", "removeVenuesTriggers")
    .addToUi();
}

// ---------- API ----------

function props_() {
  var p = PropertiesService.getScriptProperties();
  var token = (p.getProperty("VENUES_SHEET_TOKEN") || "").trim();
  if (token.length < 24) throw new Error("Script property VENUES_SHEET_TOKEN is missing or too short.");
  return {
    token: token,
    base: (p.getProperty("VENUES_API_BASE") || "https://admin.mezcalomano.com").replace(/\/+$/, ""),
    // "Venues all places" in 05_WEBSITE/VENUES (created 2026-12-04). A Script property overrides it.
    placesId: (p.getProperty("ALL_PLACES_SHEET_ID") || "1aI3rO1acpnUe7O84t0C5jqsIbIpVaOyCYnxF7HFZYKQ").trim(),
    digestTo: (p.getProperty("DIGEST_TO") || "hola@mezcalomano.com").trim(),
  };
}

function api_(path, payload) {
  var p = props_();
  var opts = { method: payload ? "post" : "get", headers: { Authorization: "Bearer " + p.token }, muteHttpExceptions: true };
  if (payload) {
    opts.contentType = "application/json";
    opts.payload = JSON.stringify(payload);
  }
  var res = UrlFetchApp.fetch(p.base + path, opts);
  var code = res.getResponseCode();
  var body = {};
  try {
    body = JSON.parse(res.getContentText());
  } catch (e) {
    throw new Error(path + " answered " + code + " with no JSON");
  }
  if (code >= 400) throw new Error(path + " answered " + code + ": " + (body.error || "error"));
  return body;
}

// ---------- review sheet ----------

function reviewSheet_() {
  var ss = SpreadsheetApp.getActive();
  return ss.getSheetByName(REVIEW_TAB) || ss.insertSheet(REVIEW_TAB, 0);
}

/** Rebuilds the review tab from the open queue. Actions you typed but did not send are kept. */
function rebuildReview() {
  var sh = reviewSheet_();
  var pending = {};
  readRows_(sh).forEach(function (r) {
    if (r.action || r.reason) pending[r.id] = { action: r.action, reason: r.reason };
  });

  var data = api_("/api/admin/venues/review-queue");
  var rows = data.items.map(function (it) {
    var keep = pending[it.decision_id] || {};
    var lines = (it.evidence || []).slice(0, 3).map(function (e) { return (e.heading ? e.heading + ": " : "") + (e.line || ""); }).join("\n");
    return [
      keep.action || "", keep.reason || "",
      it.decision === "hide" ? "Hide" : it.decision === "audit" ? "Audit" : "Needs a look",
      it.name, it.city || "", it.state || "", it.type || "", it.tier === "licence" ? "licence" : "website only", it.score,
      (it.reasons || []).map(function (r) { return REASONS[r] || r; }).join(", "),
      (it.agaves || []).join(", "), lines, it.evidence_url || "", it.website || "", it.licence || "",
      it.pin_off_by_m == null ? "" : it.pin_off_by_m, (it.decided_at || "").slice(0, 10), it.admin_link || "", it.decision_id,
    ];
  });

  sh.clear();
  sh.getRange(1, 1, 1, REVIEW_HEADERS.length).setValues([REVIEW_HEADERS]).setFontWeight("bold");
  sh.setFrozenRows(1);
  if (rows.length) {
    sh.getRange(2, 1, rows.length, REVIEW_HEADERS.length).setValues(rows);
    var rule = SpreadsheetApp.newDataValidation().requireValueInList(["approve", "reject"], true).setAllowInvalid(false).build();
    sh.getRange(2, 1, rows.length, 1).setDataValidation(rule);
    sh.getRange(2, 12, rows.length, 1).setWrap(true);
  }
  sh.hideColumns(REVIEW_HEADERS.length);
  sh.setColumnWidth(12, 380);
  sh.getRange(1, 1, 1, REVIEW_HEADERS.length).setNote(null);
  sh.getRange("A1").setNote("Choose approve or reject, give a reason for each reject, then use the Venues menu. Publish approved puts places live; Remove rejected hides them. Audit rows: approve if the machine was right, reject (with a reason) if not.");
  PropertiesService.getScriptProperties().setProperty("REVIEW_REBUILT_AT", new Date().toISOString());
  return rows.length;
}

function readRows_(sh) {
  var last = sh.getLastRow();
  if (last < 2) return [];
  var vals = sh.getRange(2, 1, last - 1, REVIEW_HEADERS.length).getValues();
  return vals.map(function (v, i) {
    return { row: i + 2, action: String(v[0] || "").trim().toLowerCase(), reason: String(v[1] || "").trim(), name: v[3], id: String(v[REVIEW_HEADERS.length - 1] || "") };
  }).filter(function (r) { return r.id; });
}

function sendActions_(action) {
  var sh = reviewSheet_();
  var rows = readRows_(sh).filter(function (r) { return r.action === action; });
  if (!rows.length) return { sent: 0, failed: [] };
  var missing = rows.filter(function (r) { return action === "reject" && !r.reason; });
  rows = rows.filter(function (r) { return !(action === "reject" && !r.reason); });
  var items = rows.map(function (r) { return { decision_id: r.id, action: action, reason: r.reason || undefined }; });
  var done = {};
  var failed = missing.map(function (r) { return r.name + ": needs a reject reason"; });
  for (var i = 0; i < items.length; i += 200) {
    var res = api_("/api/admin/venues/decide", { items: items.slice(i, i + 200) });
    (res.results || []).forEach(function (r) {
      if (r.ok) done[r.decision_id] = true;
      else failed.push(nameFor_(rows, r.decision_id) + ": " + r.error);
    });
  }
  // Delete sent rows from the bottom up so row numbers stay right.
  rows.filter(function (r) { return done[r.id]; }).sort(function (a, b) { return b.row - a.row; }).forEach(function (r) { sh.deleteRow(r.row); });
  return { sent: Object.keys(done).length, failed: failed };
}

function nameFor_(rows, id) {
  for (var i = 0; i < rows.length; i++) if (rows[i].id === id) return rows[i].name;
  return id;
}

function publishApproved() {
  var r = sendActions_("approve");
  report_("Approved: " + r.sent + ". They are live on the site (or stay live) and will not come back unless something changes.", r.failed);
}

function removeRejected() {
  var r = sendActions_("reject");
  report_("Rejected: " + r.sent + ". They are off the site and kept on file, so the same place does not come back unchecked.", r.failed);
}

function report_(msg, failed) {
  var text = msg + (failed.length ? "\n\nNot sent (" + failed.length + "):\n" + failed.slice(0, 15).join("\n") : "");
  try {
    SpreadsheetApp.getUi().alert(text);
  } catch (e) {
    Logger.log(text);
  }
}

// ---------- all places sheet ----------

function refreshAllPlaces() {
  var p = props_();
  if (!p.placesId) throw new Error("Script property ALL_PLACES_SHEET_ID is missing.");
  var ss = SpreadsheetApp.openById(p.placesId);
  var data = api_("/api/admin/venues/all-places");
  var rows = data.places.map(function (pl) {
    return PLACES_HEADERS.map(function (h) {
      var v = pl[h];
      return v === null || v === undefined ? "" : v;
    });
  });

  var sh = ss.getSheetByName(PLACES_TAB) || ss.insertSheet(PLACES_TAB, 0);
  sh.clear();
  sh.getRange(1, 1, 1, PLACES_HEADERS.length).setValues([PLACES_HEADERS]).setFontWeight("bold");
  sh.setFrozenRows(1);
  if (rows.length) sh.getRange(2, 1, rows.length, PLACES_HEADERS.length).setValues(rows);
  sh.getRange("A1").setNote("Mirror of the database, rewritten every night: edits here are lost. Write notes on the Outreach tab. Updated " + data.updated);

  // The Outreach tab is yours: never cleared. New places are appended with empty outreach columns.
  var out = ss.getSheetByName(OUTREACH_TAB) || ss.insertSheet(OUTREACH_TAB);
  if (out.getLastRow() === 0) out.getRange(1, 1, 1, OUTREACH_HEADERS.length).setValues([OUTREACH_HEADERS]).setFontWeight("bold");
  out.setFrozenRows(1);
  var have = {};
  if (out.getLastRow() > 1) out.getRange(2, 1, out.getLastRow() - 1, 1).getValues().forEach(function (v) { have[String(v[0])] = true; });
  var add = data.places.filter(function (pl) { return !have[pl.slug]; }).map(function (pl) {
    return [pl.slug, pl.name, pl.city || "", pl.state || "", "", "", "", ""];
  });
  if (add.length) out.getRange(out.getLastRow() + 1, 1, add.length, OUTREACH_HEADERS.length).setValues(add);
  return rows.length;
}

// ---------- weekly digest ----------

function sendDigest() {
  var p = props_();
  var d = api_("/api/admin/venues/digest");
  var reasonLines = Object.keys(d.queue_reasons || {}).sort(function (a, b) { return d.queue_reasons[b] - d.queue_reasons[a]; })
    .map(function (r) { return "  " + (REASONS[r] || r) + ": " + d.queue_reasons[r]; });
  var fresh = (d.new_places || []).map(function (v) { return "  " + v.name + ", " + [v.city, v.state].filter(function (x) { return x; }).join(", ") + " (" + v.status + ")"; });
  var runs = d.nightly_runs || {};
  var a = d.auto || { published: 0, put_back: 0, hidden: 0, went_live: [], hidden_places: [] };
  var autoLines = "Nightly publish step this week: " + a.published + " published, " + a.put_back + " put back, " + a.hidden + " hidden\n" +
    (a.went_live.length ? "Went live:\n  " + a.went_live.join("\n  ") + "\n" : "") +
    (a.hidden_places.length ? "Hidden (approve on the review page to put one back):\n  " + a.hidden_places.join("\n  ") + "\n" : "") + "\n";
  var au = d.audit || { picked_this_week: 0, waiting: 0, this_week: { correct: 0, wrong: 0, accuracy: null }, all_time: { correct: 0, wrong: 0, accuracy: null }, wrong_this_week: [] };
  var pct = function (x) { return x.accuracy == null ? "nothing reviewed yet" : x.accuracy + "% right (" + x.correct + " right, " + x.wrong + " wrong)"; };
  var auditLines = "Audit of machine-published places: " + au.picked_this_week + " picked this week, " + au.waiting + " waiting on the sheet\n" +
    "  This week: " + pct(au.this_week) + "\n  All time: " + pct(au.all_time) + "\n" +
    (au.wrong_this_week.length ? "  Wrong this week (now hidden):\n    " + au.wrong_this_week.join("\n    ") + "\n" : "") + "\n";
  var alarm = runs.failed_in_a_row >= 2 ? "ATTENTION: the nightly run failed " + runs.failed_in_a_row + " times in a row.\n\n" : "";
  var text = alarm +
    "Venues, week to " + new Date().toISOString().slice(0, 10) + "\n\n" +
    "Published now: " + d.published + "\n" +
    "Nightly check would publish " + d.would.publish + ", queue " + d.would.queue + ", hold " + d.would.hold + ", hide " + d.would.hide + "\n" +
    "Waiting for your review: " + d.waiting_for_review + "\n" + (reasonLines.length ? reasonLines.join("\n") + "\n" : "") +
    autoLines + auditLines +
    "Reviewed this week: " + d.reviewed_this_week.approved + " approved, " + d.reviewed_this_week.rejected + " rejected\n" +
    "Nightly runs this week: " + runs.total + " (" + runs.failed + " failed), last " + (runs.last || "none") + "\n\n" +
    "New places this week: " + (fresh.length ? "\n" + fresh.join("\n") : "none") + "\n\n" +
    "Review sheet: " + SpreadsheetApp.getActive().getUrl() + "\n" +
    "Review page: https://admin.mezcalomano.com/venues/review\n";
  var subject = (alarm ? "[Action] " : "") + "Venues weekly: " + d.waiting_for_review + " to review";
  MailApp.sendEmail(p.digestTo, subject, text, { name: "Mezcalómano venues" });
}

/** Weekly trigger: rebuild the review sheet first, then email the digest. */
function weeklyVenues() {
  rebuildReview();
  sendDigest();
}

// ---------- triggers ----------

function installVenuesTriggers() {
  removeVenuesTriggers();
  ScriptApp.newTrigger("refreshAllPlaces").timeBased().everyDays(1).atHour(5).inTimezone("Europe/London").create();
  ScriptApp.newTrigger("weeklyVenues").timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(6).inTimezone("Europe/London").create();
  report_("Installed: all places every night about 05:00, review rebuild and digest Mondays about 06:00 (London).", []);
}

function removeVenuesTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    var f = t.getHandlerFunction();
    if (f === "refreshAllPlaces" || f === "weeklyVenues") ScriptApp.deleteTrigger(t);
  });
}
