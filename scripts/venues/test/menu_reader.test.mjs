import test from "node:test";
import assert from "node:assert/strict";
import { detectPlatforms, looksLikeJsShell, menuLinks, popmenuText, readVenueMenus } from "../lib/menu_reader.mjs";

test("menu links: drinks, bar and pdf menus, same site or menu platforms only", () => {
  const html = '<a href="/menus/drinks">Drinks</a><a href="/files/bar-menu.pdf">Bar</a><a href="https://other.com/menu">x</a>' +
    '<a href="https://www.toasttab.com/venue/v3">Order</a><a href="/careers">Jobs</a><a href="/about">About</a>';
  assert.deepEqual(menuLinks(html, "https://venue.com"), ["https://venue.com/menus/drinks", "https://venue.com/files/bar-menu.pdf"]);
});

test("platform detection and js shell", () => {
  assert.deepEqual(detectPlatforms('<script src="https://cdn.getbento.com/x.js"></script>'), ["bentobox"]);
  assert.equal(looksLikeJsShell("x".repeat(30000), "Loading"), true);
  assert.equal(looksLikeJsShell("<p>menu</p>", "Tobala mezcal $18"), false);
});

test("popmenu embedded state becomes text lines", () => {
  const state = { a: { __typename: "MenuSection", name: "Mezcal" }, b: { __typename: "Dish", name: "Tobalá", description: "1 oz" } };
  const html = `<script>window.POPMENU_APOLLO_STATE = ${JSON.stringify(state)};</script>`;
  assert.equal(popmenuText(html), "## Mezcal\nTobalá 1 oz");
});

test("reads home, follows a drinks page, classifies a text pdf and an image", async () => {
  const pages = {
    "https://v.com": { ok: true, text: '<a href="/drinks">Drinks</a>' },
    "https://v.com/drinks": { ok: true, text: '<p>Mezcal</p><a href="/m.pdf">Spirits list</a><a href="/menu.jpg">Bar menu</a>', contentType: "text/html" },
    "https://v.com/m.pdf": { ok: true, contentType: "application/pdf", body: Buffer.from("not a pdf") },
    "https://v.com/menu.jpg": { ok: true, contentType: "image/jpeg", body: Buffer.from("x") },
  };
  const r = await readVenueMenus("https://v.com", { get: async (u) => pages[u] ?? { ok: false, reason: "parse_error" } });
  assert.equal(r.ok, true);
  assert.equal(r.kinds.html_text, 2);
  assert.equal(r.kinds.pdf_image, 1);
  assert.equal(r.kinds.image, 1);
});
