// No network, no keys. Checks the scorer and the dry run.
import assert from "node:assert/strict";
import fs from "node:fs";
import { execFileSync } from "node:child_process";
import { score } from "./score.mjs";
const facts = JSON.parse(fs.readFileSync(new URL("./facts.json", import.meta.url), "utf8"));
let s = score({ text: "The Mezcalómano Discovery Deck costs $29.99 and has 40 agave species. Ships Nov 30, US addresses only. Similar: TUYO.", links: [{ url: "https://shop.mezcalomano.com/x" }] }, facts);
assert.ok(s.mentioned && s.domainLinked);
assert.deepEqual(s.factsHit.sort(), ["price", "species", "ships", "usonly"].sort());
assert.deepEqual(s.competitors, ["TUYO"]);
s = score({ text: "Mezcalomano deck is $39.99 and weighs 150g", links: [] }, facts);
assert.deepEqual(s.wrong.sort(), ["price_39", "weight_150"]);
// A bottle price or a brand elsewhere in a shopping answer is not a wrong fact about us.
s = score({ text: "Del Maguey Tobala costs $139.99 at Zachys. Gente de Mezcal Tobala is also listed. The Mezcalómano Discovery Deck is $29.99.", links: [] }, facts);
assert.deepEqual(s.wrong, []);
assert.ok(s.factsHit.includes("price"));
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
// 10 targeted questions: 1 run each, 3 on the focus questions (Google 2).
const full = (process.env.TMPDIR || "/tmp") + "/ai-check-full-" + process.pid;
execFileSync("node", [runPath, "--dry-run", "--only", "openai,google", "--out", full, "--date", "2000-01-01", "--no-email"]);
const sum = JSON.parse(fs.readFileSync(full + "/2000-01-01/summary.json", "utf8"));
assert.equal(sum.questions.length, 10);
assert.equal(sum.sources.find((x) => x.source === "openai").answers, 7 + 3 * 3);
assert.equal(sum.sources.find((x) => x.source === "google").answers, 7 + 3 * 2);
assert.ok(sum.answers.every((a) => a.excerpt.length <= 700));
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
