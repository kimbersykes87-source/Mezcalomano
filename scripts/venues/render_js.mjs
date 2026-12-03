#!/usr/bin/env node
// Render JavaScript-only menu pages (Wix, Toast, Square Online and similar) in headless Chromium and add the
// visible text to the saved menu text as kind "js_rendered", so bar_reanalyze can read it. Only pages the
// polite reader already fetched (robots.txt allowed, not noindex) are rendered, one at a time per host.
// Usage: node scripts/venues/render_js.mjs <run.json> [limit] [concurrency=4]

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { execSync } from "node:child_process";
import { USER_AGENT } from "./lib/robots.mjs";

const [file, limitArg, concArg] = process.argv.slice(2);
const limit = Number(limitArg || 100000), conc = Number(concArg || 4);
const TEXT_DIR = path.resolve(".cache/venues/menu_text");
const runs = JSON.parse(fs.readFileSync(file, "utf8")).filter((r) => r.text_id && r.kinds?.js_shell && !r.qualifies);
const jobs = [];
for (const r of runs.slice(0, limit)) {
  const src = JSON.parse(fs.readFileSync(path.join(TEXT_DIR, `${r.text_id}.json`), "utf8"));
  if (src.some((s) => s.kind === "js_rendered")) continue;
  const urls = src.filter((s) => s.kind === "js_shell").map((s) => s.url).slice(0, 3);
  if (urls.length) jobs.push({ r, urls, src });
}
console.log(`${jobs.length} venues to render`);
// Playwright is not a repo dependency; use a project install if present, else the machine's global one.
let chromium;
try { ({ chromium } = await import("playwright")); }
catch { ({ chromium } = createRequire(`${execSync("npm root -g").toString().trim()}/`)("playwright")); }
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined;
const browser = await chromium.launch({ proxy });
const ctx = await browser.newContext({ userAgent: USER_AGENT, ignoreHTTPSErrors: false });
await ctx.route("**/*", (route) => (["image", "media", "font"].includes(route.request().resourceType()) ? route.abort() : route.continue()));
let done = 0, gained = 0;
let i = 0;
await Promise.all(Array.from({ length: conc }, async () => {
  const page = await ctx.newPage();
  while (i < jobs.length) {
    const j = jobs[i++];
    const add = [];
    for (const u of j.urls) {
      try {
        await page.goto(u, { waitUntil: "networkidle", timeout: 20000 });
        await page.waitForTimeout(1500);
        const text = await page.evaluate(() => document.body?.innerText ?? "");
        if (text.replace(/\s+/g, " ").length > 300) add.push({ url: u, kind: "js_rendered", text });
      } catch { /* timeout or blocked */ }
      await new Promise((r) => setTimeout(r, 1000));
    }
    if (add.length) {
      fs.writeFileSync(path.join(TEXT_DIR, `${j.r.text_id}.json`), JSON.stringify([...j.src, ...add]));
      if (add.some((a) => /mezcal/i.test(a.text))) gained++;
    }
    done++;
    if (done % 25 === 0) console.log(`${done}/${jobs.length}, ${gained} now show mezcal`);
  }
}));
await browser.close();
console.log(`rendered ${done}, ${gained} newly show mezcal`);
