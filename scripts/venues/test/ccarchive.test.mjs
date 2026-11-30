import test from "node:test";
import assert from "node:assert/strict";
import { splitWarc } from "../lib/ccarchive.mjs";

test("splits a WARC response record", () => {
  const raw = Buffer.from("WARC/1.0\r\nWARC-Type: response\r\nWARC-Date: 2026-11-20T10:00:00Z\r\n\r\nHTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\n\r\n<p>Tobala</p>", "latin1");
  const r = splitWarc(raw);
  assert.equal(r.date, "2026-11-20T10:00:00Z");
  assert.equal(r.contentType, "text/html");
  assert.equal(r.body.toString(), "<p>Tobala</p>");
});
