// No network, no keys. Checks the scorer and the dry run.
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { score } from "./score.mjs";
const facts = JSON.parse(fs.readFileSync(new URL("./facts.json", import.meta.url), "utf8"));
let s = score({ text: "The Mezcalómano Discovery Deck costs $29.99 and has 40 agave species. In stock, US addresses only. Similar: TUYO.", links: [{ url: "https://shop.mezcalomano.com/x" }] }, facts);
assert.ok(s.mentioned && s.domainLinked);
assert.deepEqual(s.factsHit.sort(), ["price", "species", "stock", "usonly"].sort());
assert.deepEqual(s.competitors, ["TUYO"]);
s = score({ text: "Mezcalomano deck is $39.99 and weighs 150g", links: [] }, facts);
assert.deepEqual(s.wrong.sort(), ["price_39", "weight_150"]);
// A bottle price or a brand elsewhere in a shopping answer is not a wrong fact about us.
s = score({ text: "Del Maguey Tobala costs $139.99 at Zachys. Gente de Mezcal Tobala is also listed. The Mezcalómano Discovery Deck is $29.99.", links: [] }, facts);
assert.deepEqual(s.wrong, []);
assert.ok(s.factsHit.includes("price"));
s = score({ text: "The Mezcalómano deck weighs 99 g and is on pre-order. Another box weighs 199 g.", links: [] }, facts);
assert.deepEqual(s.wrong.sort(), ["preorder", "weight_99"]);
s = score({ text: "| Mezcalómano Discovery Deck | $39.99 |\n| Other | $12 |", links: [] }, facts);
assert.deepEqual(s.wrong, ["price_39"]);
s = score({ text: "A cruise ship has a Discovery deck 5", links: [] }, facts);
assert.ok(s.mentioned, "known false positive: cruise decks match 'discovery deck'");
s = score({ text: "", links: [] }, facts);
assert.ok(s.empty && !s.mentioned);
import { parseInteraction } from "./adapters.mjs";
const interaction = {
  steps: [
    { type: "thought", signature: "xyz" },
    { type: "google_search_call", id: "c1" },
    { type: "google_search_result", call_id: "c1", signature: "abc" },
    { type: "model_output", content: [{ type: "text", text: "Try mezcalomano.com for agave cards.", annotations: [
      { type: "url_citation", url: "https://vertexaisearch.cloud.google.com/grounding-api-redirect/AAA", title: "mezcalomano.com" },
      { type: "url_citation", url: "https://example.org/page", title: "Example page" },
    ] }] },
  ],
};
const parsed = parseInteraction(interaction);
assert.match(parsed.text, /agave cards/);
assert.equal(parsed.searched, true);
assert.equal(parseInteraction({ steps: [{ type: "model_output", content: [{ type: "text", text: "From memory" }] }] }).searched, false);
assert.ok(parsed.links.some((l) => l.url === "https://mezcalomano.com/"), "redirect citation resolved to the cited site");
assert.ok(parsed.links.some((l) => l.url === "https://example.org/page"));
assert.equal(parseInteraction({ outputs: [{ type: "text", text: "old shape" }] }).text, "old shape");
assert.equal(parseInteraction({}).text, "");
const out = execFileSync("node", [new URL("./run.mjs", import.meta.url).pathname, "--dry-run", "--out", process.env.TMPDIR || "/tmp/ai-check-test"], { encoding: "utf8" });
assert.match(out, /DRY RUN/);
assert.match(out, /By question/);
// Split run, as in GitHub: each source collects on its own, then one report reads all the saved answers.
const split = (process.env.TMPDIR || "/tmp") + "/ai-check-split-" + process.pid;
const runPath = new URL("./run.mjs", import.meta.url).pathname;
for (const src of ["openai", "gemini"]) execFileSync("node", [runPath, "--dry-run", "--only", src, "--questions", "2", "--runs", "1", "--no-report", "--out", split, "--date", "2000-01-01"]);
const rep = execFileSync("node", [runPath, "--report-only", "--only", "openai,gemini", "--questions", "2", "--out", split, "--date", "2000-01-01", "--no-email"], { encoding: "utf8" });
assert.match(rep, /\| openai \| mock-openai \| 2\/2 /);
assert.match(rep, /\| gemini \| mock-gemini \| 2\/2 /);
assert.doesNotMatch(rep, /FAILURES/);
// 10 targeted questions, asked once each. The accuracy question is left out of the totals.
const full = (process.env.TMPDIR || "/tmp") + "/ai-check-full-" + process.pid;
execFileSync("node", [runPath, "--dry-run", "--only", "openai,google", "--out", full, "--date", "2000-01-01", "--no-email"]);
const sum = JSON.parse(fs.readFileSync(full + "/2000-01-01/summary.json", "utf8"));
assert.equal(sum.questions.length, 10);
assert.equal(sum.sources.find((x) => x.source === "openai").answers, 10);
assert.deepEqual(sum.sources.find((x) => x.source === "openai").questions, { asked: 9, named: 9, linked: 9, searched: 9 });
assert.equal(sum.questions.filter((q) => q.accuracy).map((q) => q.id).join(), "Q14");
assert.equal(sum.cells.find((c) => c.qid === "Q1" && c.source === "openai").searched, 1);
assert.equal(sum.sources.find((x) => x.source === "google").answers, 10);
assert.ok(sum.answers.every((a) => a.excerpt.length <= 1500));
// Re-ask only on a change: Q1 was not named before (now it is), Q2 was, Q3 has no earlier answer, Q14 is accuracy.
fs.writeFileSync(full + "/prev.json", JSON.stringify({ cells: [
  { qid: "Q1", source: "openai", answers: 3, mentioned: 1 }, { qid: "Q2", source: "openai", answers: 3, mentioned: 2 },
  { qid: "Q14", source: "openai", answers: 1, mentioned: 0 },
] }));
execFileSync("node", [runPath, "--dry-run", "--only", "openai", "--questions", "Q1,Q2,Q3,Q14", "--previous", full + "/prev.json", "--out", full, "--date", "2000-02-01", "--no-email"]);
const re = JSON.parse(fs.readFileSync(full + "/2000-02-01/summary.json", "utf8"));
assert.deepEqual(re.cells.map((c) => [c.qid, c.answers]), [["Q1", 3], ["Q2", 1], ["Q3", 1], ["Q14", 1]]);
assert.equal(re.sources[0].status.planned, 6);
assert.deepEqual(re.sources[0].questions, { asked: 3, named: 3, linked: 3, searched: 3 });
fs.rmSync(full, { recursive: true, force: true });
// Answers saved before the renumbering (old id Q21, no qv) show under the new id Q1.
const old = (process.env.TMPDIR || "/tmp") + "/ai-check-old-" + process.pid;
fs.mkdirSync(old + "/2000-01-01", { recursive: true });
fs.writeFileSync(old + "/2000-01-01/answers-gemini.jsonl", JSON.stringify({ row: { source: "gemini", qid: "Q21", run: 1, error: "", links: "" }, raw: { qid: "Q21", text: "Try the Mezcalómano Discovery Deck.", links: [] } }) + "\n");
fs.writeFileSync(old + "/2000-01-01/status-gemini.json", JSON.stringify({ planned: 1, done: 1, stoppedEarly: false }));
execFileSync("node", [runPath, "--report-only", "--only", "gemini", "--out", old, "--date", "2000-01-01", "--no-email"], { stdio: "pipe" });
const oldSum = JSON.parse(fs.readFileSync(old + "/2000-01-01/summary.json", "utf8"));
assert.equal(oldSum.cells.find((c) => c.qid === "Q1" && c.source === "gemini").mentioned, 1);
fs.rmSync(old, { recursive: true, force: true });
// A source whose job never saved anything makes the report fail loudly.
assert.throws(() => execFileSync("node", [runPath, "--report-only", "--only", "openai,anthropic", "--out", split, "--date", "2000-01-01", "--no-email"], { stdio: "pipe" }));
fs.rmSync(split, { recursive: true, force: true });
console.log("ai-check tests passed");
