#!/usr/bin/env node
// Monthly AI answer check. Usage:
//   node scripts/ai-check/run.mjs [--dry-run] [--only openai,gemini] [--out ai-check-results] [--runs 1]
//        [--questions 2 | --questions Q1,Q2,Q14] [--previous summary.json] [--deadline-min 50] [--date 2026-12-14] [--no-report] [--report-only] [--no-email]
// --dry-run uses built in mock answers, no keys, no network. Exit code 1 if any source failed badly.
// Every answer is appended to <out>/<date>/answers-<source>.jsonl as soon as it arrives, so a run that is
// cut off still keeps what it paid for. --no-report only collects (one GitHub job per source);
// --report-only builds raw.json, results.csv and report.md from the answers files (the final GitHub job).
// Each question is asked once. If an AI starts or stops naming us compared with the previous run, it is asked
// reaskRuns (config.json) more times and the majority counts. The previous run is the newest earlier summary.json
// on the bot-reports branch, or the file given with --previous. --runs N forces N asks and no re-asks.
// --deadline-min stops starting new calls after that many minutes, so the job ends cleanly before its time limit.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ADAPTERS } from "./adapters.mjs";
import { score } from "./score.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const readJson = (f) => JSON.parse(fs.readFileSync(path.join(here, f), "utf8"));
const args = process.argv.slice(2);
const flag = (n) => args.includes(`--${n}`);
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i >= 0 ? args[i + 1] : d; };

const cfg = readJson("config.json");
const facts = readJson("facts.json");
// The monthly run asks the 10 targeted questions (core: true); --all-questions asks all 20.
const allQuestions = readJson("questions.json").questions.filter((q) => flag("all-questions") || q.core);
// --questions takes a number (the first N) or a comma list of ids.
const pick = opt("questions", "0");
const questions = /^\d+$/.test(pick)
  ? (Number(pick) > 0 ? allQuestions.slice(0, Number(pick)) : allQuestions)
  : allQuestions.filter((q) => pick.split(",").map((s) => s.trim()).includes(q.id));
if (!questions.length) { console.error(`No questions match: ${pick}`); process.exit(1); }
const isAccuracy = (q) => q.group === "accuracy"; // names us in the question, so it never counts as visibility
const dry = flag("dry-run");
const sources = (opt("only", "openai,anthropic,gemini,google")).split(",").map((s) => s.trim()).filter(Boolean);
const forcedRuns = opt("runs") ? Number(opt("runs")) : null;
const deadline = opt("deadline-min") ? Date.now() + Number(opt("deadline-min")) * 60000 : Infinity;
const stamp = opt("date") || new Date().toISOString().slice(0, 10);
const outDir = path.resolve(opt("out", "ai-check-results"), stamp);
fs.mkdirSync(outDir, { recursive: true });
for (const src of sources) if (!ADAPTERS[src]) { console.error(`Unknown source: ${src}`); process.exit(1); }

const mock = async (q, _c, src) => ({
  text: src === "google" ? "" : `Mock answer for ${src}. Mezcalómano Discovery Deck, 40 agave species, $29.99, in stock, US addresses only. Also TUYO. ${q}`,
  links: src === "anthropic" ? [] : [{ url: "https://mezcalomano.com/directory", title: "Directory" }],
  model: `mock-${src}`,
  searched: src !== "anthropic",
  raw: { mock: true },
});
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const answersFile = (src) => path.join(outDir, `answers-${src}.jsonl`);
const statusFile = (src) => path.join(outDir, `status-${src}.json`);

// Named by more than half of the answers. The same rule reads last month's result and this month's.
const majority = (n, d) => n * 2 > d;

// The previous run's cells, to spot a change worth asking about again. No previous run is fine: no re-asks.
async function loadPrevious() {
  const file = opt("previous");
  try {
    if (file) return JSON.parse(fs.readFileSync(file, "utf8")).cells;
    if (dry) return [];
    const base = "https://raw.githubusercontent.com/kimbersykes87-source/Mezcalomano/bot-reports/ai-check";
    const get = async (p) => { const r = await fetch(`${base}/${p}`, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`HTTP ${r.status}`); return r.json(); };
    const date = ((await get("index.json")).runs ?? []).filter((d) => d < stamp).sort().pop();
    return date ? (await get(`${date}/summary.json`)).cells : [];
  } catch (e) { console.error(`Previous run not loaded, so no re-asks: ${String(e.message ?? e).slice(0, 120)}`); return []; }
}

// Collect: one source after another (in GitHub each source runs in its own job, so this loop has one source).
if (!flag("report-only")) {
  const previous = forcedRuns ? [] : await loadPrevious();
  for (const src of sources) {
    const baseRuns = forcedRuns ?? cfg.runsPerQuestion[src] ?? 1;
    let planned = questions.length * baseRuns;
    fs.writeFileSync(answersFile(src), "");
    let done = 0, stoppedEarly = false;
    const started = new Date().toISOString();
    outer: for (const q of questions) {
      let runs = baseRuns;
      for (let run = 1; run <= runs; run++) {
        if (Date.now() > deadline) { stoppedEarly = true; break outer; }
        const at = new Date().toISOString();
        let r, error = "";
        try { r = await (dry ? mock : ADAPTERS[src])(q.text, cfg, src); }
        catch (e) { error = String(e.message ?? e).slice(0, 500); r = { text: "", links: [], model: "", raw: null }; }
        const s = score(r, facts);
        const row = { at, source: src, model: r.model, qid: q.id, qv: 2, run, error, ...s, searched: r.searched ?? null, links: r.links.map((l) => l.url).join(" "), text: r.text };
        const raw = { at, source: src, qid: q.id, run, model: r.model, error, text: r.text, links: r.links, raw: r.raw };
        fs.appendFileSync(answersFile(src), JSON.stringify({ row, raw }) + "\n");
        done++;
        console.log(`${src} ${q.id} run ${run}: ${error ? "ERROR " + error.slice(0, 120) : (s.empty ? "no answer shown" : s.mentioned ? "named us" : r.searched === false ? "not named, from memory" : "not named")}${isAccuracy(q) && !error ? ` [facts: ${s.factsHit.join(", ") || "none"}${s.wrong.length ? `; wrong: ${s.wrong.join(", ")}` : ""}]` : ""} (${done}/${planned})`);
        if (!dry) await sleep(cfg.delayMs);
        // A change since the previous run (we appeared or vanished): ask again, so one odd answer is not news.
        if (run === baseRuns && !forcedRuns && !error && !isAccuracy(q)) {
          const was = previous.find((c) => c.qid === q.id && c.source === src);
          if (was?.answers && majority(was.mentioned, was.answers) !== s.mentioned) {
            runs += cfg.reaskRuns ?? 0;
            planned += cfg.reaskRuns ?? 0;
            console.log(`${src} ${q.id}: changed since the previous run, asking ${cfg.reaskRuns ?? 0} more times`);
          }
        }
      }
    }
    fs.writeFileSync(statusFile(src), JSON.stringify({ source: src, planned, done, stoppedEarly, started, finished: new Date().toISOString() }, null, 2));
    if (stoppedEarly) console.error(`${src}: stopped at the time limit after ${done} of ${planned} answers (saved).`);
  }
  if (flag("no-report")) process.exit(0);
}

// Load every saved answer for the requested sources.
const rows = [];
const raws = [];
const status = {};
for (const src of sources) {
  if (fs.existsSync(answersFile(src))) {
    for (const line of fs.readFileSync(answersFile(src), "utf8").split("\n")) {
      if (!line.trim()) continue;
      let rec;
      try { rec = JSON.parse(line); } catch { continue; /* a half written last line from a killed job */ }
      // Answers saved before the 2026-12-14 renumbering (no qv) carry the old ids, kept in questions.json as "was".
      if (!rec.row.qv) {
        const q = questions.find((x) => x.was === rec.row.qid);
        if (!q) continue;
        rec.row.qid = q.id;
        rec.raw.qid = q.id;
      }
      if (!questions.some((q) => q.id === rec.row.qid)) continue; // report only the question set asked for
      // Re-score from the saved text, so a scoring fix also applies to answers already collected.
      if (!rec.row.error) Object.assign(rec.row, score({ text: rec.raw.text, links: rec.raw.links ?? [] }, facts));
      rows.push(rec.row); raws.push(rec.raw);
    }
  }
  status[src] = fs.existsSync(statusFile(src)) ? JSON.parse(fs.readFileSync(statusFile(src), "utf8")) : null;
}

// Store: raw answers (JSON) plus one CSV row per answer.
fs.writeFileSync(path.join(outDir, "raw.json"), JSON.stringify(raws, null, 2));
const cols = ["at", "source", "model", "qid", "run", "error", "empty", "mentioned", "domainLinked", "domainInText", "searched", "factsHit", "wrong", "competitors", "links"];
const cell = (v) => `"${(Array.isArray(v) ? v.join("|") : String(v ?? "")).replace(/"/g, '""').replace(/\n/g, " ")}"`;
fs.writeFileSync(path.join(outDir, "results.csv"), [cols.join(","), ...rows.map((r) => cols.map((c) => cell(r[c])).join(","))].join("\n") + "\n");

// Report. Shares are of successful runs only; errors are counted separately.
const pct = (n, d) => (d ? `${n}/${d}` : "n/a");
const lines = [];
const placeholder = questions.some((q) => /^PLACEHOLDER/.test(q.text));
lines.push(`# AI answer check ${stamp}${dry ? " (DRY RUN, mock answers)" : ""}`, "");
if (placeholder) lines.push("**Placeholder questions in use. These numbers are not a baseline.**", "");
lines.push("Each question is asked once per AI, and again only when the result changed since the previous run (then the majority counts). Totals count questions and leave out the accuracy question, which names us. \"Searched\" means the AI looked at the web; an answer from memory rarely knows a new brand. Keyword scoring is crude: read the flagged items before acting (REVIEW_RULES.md).", "");
const failed = [];
lines.push("## By source", "", "| Source | Models seen | Named us | Linked us | Searched the web | Wrong fact flags | Errors |", "| --- | --- | --- | --- | --- | --- | --- |");
const tallies = {};
for (const src of sources) {
  const all = rows.filter((r) => r.source === src);
  const ok = all.filter((r) => !r.error);
  const st = status[src];
  if (!all.length) failed.push(`${src}: no answers saved (its job failed or was cut off before the first answer)`);
  else if (!st) failed.push(`${src}: ${all.length} answers saved, but the job was cut off before it finished`);
  else if (st.stoppedEarly) failed.push(`${src}: stopped at the time limit after ${st.done} of ${st.planned} answers`);
  const errs = all.length - ok.length;
  if (all.length && errs / all.length > cfg.failRateAlert) failed.push(`${src}: ${errs} of ${all.length} calls failed (${all.find((r) => r.error)?.error.slice(0, 160)})`);
  // Google AI Overview is legitimately empty when no overview is shown, so only the other sources are checked.
  const blanks = ok.filter((r) => r.empty).length;
  if (src !== "google" && ok.length && blanks / ok.length > cfg.failRateAlert) failed.push(`${src}: ${blanks} of ${ok.length} answers had no text (the answer format may have changed, check the adapter)`);
  const models = [...new Set(ok.map((r) => r.model).filter(Boolean))].join(", ") || "none";
  // Per question, majority of its answers, accuracy question left out.
  const asked = questions.filter((q) => !isAccuracy(q)).map((q) => ok.filter((r) => r.qid === q.id)).filter((x) => x.length);
  const count = (key) => asked.filter((x) => majority(x.filter((r) => r[key]).length, x.length)).length;
  const t = tallies[src] = { asked: asked.length, named: count("mentioned"), linked: count("domainLinked"), searched: count("searched") };
  lines.push(`| ${src} | ${models} | ${pct(t.named, t.asked)} | ${pct(t.linked, t.asked)} | ${pct(t.searched, t.asked)} | ${ok.filter((r) => r.wrong.length).length} | ${errs} |`);
}
lines.push("", "## By question", "", "| Question | " + sources.map((s) => `${s} mentioned`).join(" | ") + " |", "| --- | " + sources.map(() => "---").join(" | ") + " |");
for (const q of questions) {
  lines.push(`| ${q.id} ${q.text.slice(0, 70)} | ` + sources.map((s) => { const ok = rows.filter((r) => r.source === s && r.qid === q.id && !r.error); return pct(ok.filter((r) => r.mentioned).length, ok.length); }).join(" | ") + " |");
}
const wrongRows = rows.filter((r) => r.wrong.length);
lines.push("", "## For Siona: possible wrong facts", "");
lines.push(wrongRows.length ? wrongRows.map((r) => `- ${r.source} ${r.qid} run ${r.run}: ${r.wrong.join(", ")}`).join("\n") : "None flagged.");
const comp = {};
for (const r of rows) for (const c of r.competitors) comp[c] = (comp[c] ?? 0) + 1;
lines.push("", "## Competitors named (answers)", "", Object.entries(comp).sort((a, b) => b[1] - a[1]).map(([c, n]) => `- ${c}: ${n}`).join("\n") || "None.");
if (failed.length) lines.push("", "## FAILURES", "", ...failed.map((f) => `- ${f}`));
const report = lines.join("\n") + "\n";
fs.writeFileSync(path.join(outDir, "report.md"), report);

// summary.json: what the admin page (admin.mezcalomano.com/ai-answers) reads. Small, so it loads fast.
const brandRe = new RegExp(facts.brandPattern, "i");
const excerpt = (t, after = 400) => {
  const s = String(t ?? "").replace(/\s+/g, " ").trim();
  const m = s.search(brandRe);
  if (m < 0) return s.slice(0, after);
  const a = Math.max(0, m - 200);
  return (a > 0 ? "…" : "") + s.slice(a, m + after) + (m + after < s.length ? "…" : "");
};
const summary = {
  date: stamp,
  dry,
  questions: questions.map((q) => ({ id: q.id, group: q.group, text: q.text, accuracy: isAccuracy(q) })),
  sources: sources.map((src) => {
    const all = rows.filter((r) => r.source === src);
    const ok = all.filter((r) => !r.error);
    return {
      source: src,
      models: [...new Set(ok.map((r) => r.model).filter(Boolean))],
      answers: ok.length,
      errors: all.length - ok.length,
      mentioned: ok.filter((r) => r.mentioned).length,
      linked: ok.filter((r) => r.domainLinked).length,
      questions: tallies[src],
      status: status[src],
    };
  }),
  cells: questions.flatMap((q) => sources.map((src) => {
    const ok = rows.filter((r) => r.source === src && r.qid === q.id && !r.error);
    return { qid: q.id, source: src, answers: ok.length, mentioned: ok.filter((r) => r.mentioned).length, linked: ok.filter((r) => r.domainLinked).length,
      // null when the run did not record it (before 2026-12-24).
      searched: ok.some((r) => typeof r.searched === "boolean") ? ok.filter((r) => r.searched).length : null, empty: ok.filter((r) => r.empty).length };
  })),
  facts: facts.facts.map((f) => ({ id: f.id, label: f.label })),
  answers: rows.filter((r) => !r.error).map((r) => ({
    source: r.source, qid: r.qid, run: r.run, mentioned: r.mentioned, linked: r.domainLinked, searched: r.searched ?? null,
    factsHit: r.factsHit, wrong: r.wrong, competitors: r.competitors,
    ourLinks: String(r.links).split(" ").filter((u) => /mezcalomano\.com/i.test(u)).slice(0, 3),
    excerpt: excerpt(r.text, questions.some((q) => q.id === r.qid && isAccuracy(q)) ? 1200 : 400), // the accuracy answer is read in full
  })),
  competitors: Object.entries(comp).sort((a, b) => b[1] - a[1]).map(([name, count]) => ({ name, count })),
  // Everything that makes this run incomplete, including a few failed calls that do not fail the job.
  failures: [...failed, ...sources.flatMap((src) => {
    const all = rows.filter((r) => r.source === src);
    const errs = all.filter((r) => r.error);
    if (!errs.length || failed.some((f) => f.startsWith(`${src}:`))) return [];
    return [`${src}: ${errs.length} of ${all.length} calls failed (${errs[0].error.slice(0, 120)})`];
  })],
};
fs.writeFileSync(path.join(outDir, "summary.json"), JSON.stringify(summary));
console.log(report);

// Optional five line email to hola@ through the existing Apps Script mailer, if its secrets are present.
if (!dry && !flag("no-email") && process.env.WEEKLY_EMAIL_URL && process.env.WEEKLY_EMAIL_TOKEN) {
  const five = [`AI answer check ${stamp}.`, ...sources.map((s) => { const t = tallies[s]; return `${s}: named us on ${pct(t.named, t.asked)} questions, linked us on ${pct(t.linked, t.asked)}, searched the web on ${pct(t.searched, t.asked)}.`; })];
  if (wrongRows.length) five.push(`${wrongRows.length} answers flagged for possible wrong facts: Siona to review.`);
  try {
    await fetch(process.env.WEEKLY_EMAIL_URL, { method: "POST", headers: { "Content-Type": "application/json" }, redirect: "follow",
      body: JSON.stringify({ token: process.env.WEEKLY_EMAIL_TOKEN, to: "hola@mezcalomano.com", subject: `AI answer check ${stamp}${failed.length ? " (FAILED)" : ""}`, text: five.join("\n"), html: `<pre>${five.join("\n")}</pre>` }) });
  } catch (e) { console.error("email not sent:", String(e.message).slice(0, 120)); }
}
if (failed.length) { console.error("FAILED:\n" + failed.join("\n")); process.exit(1); }
