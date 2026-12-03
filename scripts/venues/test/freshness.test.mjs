import test from "node:test";
import assert from "node:assert/strict";
import { newestYearInText, sourceFreshness } from "../lib/freshness.mjs";

const NOW = new Date("2026-11-29T12:00:00Z");
test("last-modified decides first", () => {
  assert.equal(sourceFreshness({ lastModified: "Tue, 06 Aug 2024 01:13:09 GMT", text: "2026" }, NOW).stale, true);
  assert.equal(sourceFreshness({ lastModified: "Fri, 06 Nov 2026 22:42:30 GMT", text: "2019" }, NOW).stale, false);
});
test("pdf printed year when there is no header; web pages are not judged by year", () => {
  assert.equal(sourceFreshness({ kind: "pdf_text", text: "Spring menu 2022" }, NOW).stale, true);
  assert.equal(sourceFreshness({ kind: "pdf_text", text: "Fall 2025" }, NOW).stale, false);
  assert.equal(sourceFreshness({ kind: "html_text", text: "© 2019" }, NOW).stale, false);
  assert.equal(newestYearInText("no years"), null);
});
