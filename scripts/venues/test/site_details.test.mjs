import test from "node:test";
import assert from "node:assert/strict";
import { siteDetails, stateCode } from "../lib/site_details.mjs";

const ld = (o) => `<script type="application/ld+json">${JSON.stringify(o)}</script>`;
const shop = (street, city, region) => ({ "@type": "LiquorStore", name: "Corner &amp; Co", address: { streetAddress: street, addressLocality: city, addressRegion: region } });

test("name and address from schema.org data, state name made a code", () => {
  assert.deepEqual(siteDetails([ld(shop("1 Main St", "Bellevue", "Kentucky"))]), { name: "Corner & Co", address: "1 Main St", city: "Bellevue", region: "KY" });
});

test("the same address on two pages is one place", () => {
  const h = ld(shop("1 Main St", "Bellevue", "KY"));
  assert.equal(siteDetails([h, h]).address, "1 Main St");
});

test("a chain's site gives its name but no address", () => {
  const html = `<meta property="og:site_name" content="Corner's">${ld([shop("1 Main St", "Bellevue", "KY"), shop("9 Oak Ave", "Omaha", "NE")])}`;
  assert.deepEqual(siteDetails([html]), { name: "Corner's", address: null, city: null, region: null });
});

test("no data gives nulls, and a place abroad gives no address", () => {
  assert.deepEqual(siteDetails(["<p>hi</p>"]), { name: null, address: null, city: null, region: null });
  assert.equal(siteDetails([ld(shop("1 High St", "London", "Greater London"))]).address, null);
  assert.equal(stateCode({}), null);
});
