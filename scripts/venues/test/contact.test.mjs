import test from "node:test";
import assert from "node:assert/strict";
import { contactLinks, extractEmails, findContactEmail, pickBestEmail } from "../lib/contact.mjs";

test("extracts mailto links and plain text, drops junk", () => {
  const html = '<a href="mailto:Info@CornerWine.com?subject=Hi">Email</a> orders [at] cornerwine.com <img src="logo@2x.png"> noreply@x.com user@sentry.io';
  assert.deepEqual(extractEmails(html).sort(), ["info@cornerwine.com", "orders@cornerwine.com"]);
});

test("prefers same domain role addresses over personal or third party", () => {
  const best = pickBestEmail(["jane.doe@cornerwine.com", "info@cornerwine.com", "hello@agency.com"], "https://www.cornerwine.com");
  assert.equal(best, "info@cornerwine.com");
});

test("finds a contact page link and falls back to Overture", async () => {
  assert.deepEqual(contactLinks('<a href="/pages/contact-us">Contact</a><a href="/shop">Shop</a>', "https://a.com"), ["https://a.com/pages/contact-us"]);
  const pages = {
    "https://a.com": { ok: true, text: '<a href="/contact">Contact</a>' },
    "https://a.com/contact": { ok: true, text: "Write to hello@a.com" },
  };
  const r = await findContactEmail("https://a.com", async (u) => pages[u] ?? { ok: false });
  assert.deepEqual(r, { email: "hello@a.com", source: "website", page: "https://a.com/contact" });
  const o = await findContactEmail("https://b.com", async () => ({ ok: false }), "Owner@B.com");
  assert.equal(o.email, "owner@b.com");
  assert.equal(o.source, "overture");
});

test("a malformed web address never throws (Venues Google leads run 19 Dec 2026 died on 'URI malformed')", async () => {
  const { safeDecode } = await import("../lib/text.mjs");
  assert.equal(safeDecode("caf%C3%A9"), "café");
  assert.equal(safeDecode("100%-agave"), "100%-agave");
  assert.equal(safeDecode("%E9"), "%E9");
  assert.doesNotThrow(() => extractEmails('<a href="mailto:info%ZZ@bar.com">x</a>'));
  const { menuLinks } = await import("../lib/menu_reader.mjs");
  assert.doesNotThrow(() => menuLinks('<a href="/menus/100%-agave-menu">Menu</a><a href="/drinks%E9">Drinks</a>', "https://bar.com/"));
  const { rangeLinks } = await import("../lib/shop_range.mjs");
  assert.doesNotThrow(() => rangeLinks('<a href="/mezcal/100%-agave">Mezcal</a>', "https://shop.com/"));
});
