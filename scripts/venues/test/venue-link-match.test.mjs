import test from "node:test";
import assert from "node:assert/strict";
import { classifyShipping, pageAvailability, selectProposals, tierOf, runVenueMatch } from "../../lib/venue-match.mjs";

const pk = (n) => String(n).toLowerCase().replace(/[^a-z0-9]/g, "");
const cleanUrl = (u) => u.replace(/\/$/, "");
const common = { isUs: (u) => /shop\.test/.test(u), cleanUrl, producerKey: pk };

test("shipping: nationwide, restricted and unknown", () => {
  assert.deepEqual(classifyShipping("We ship to all 50 states via UPS."), { verdict: "ships", wide: true });
  assert.equal(classifyShipping("Flat rate shipping on every order.").verdict, "ships");
  assert.equal(classifyShipping("Local pickup only. We do not ship.").verdict, "local_only");
  assert.equal(classifyShipping("We only ship within California.").verdict, "local_only");
  assert.equal(classifyShipping("Spirits to California residents only? Shipping within New York only.").verdict, "local_only");
  assert.equal(classifyShipping("Visit our store on Main Street.").verdict, "unknown");
  assert.equal(classifyShipping("").verdict, "unknown");
});

test("page availability reads JSON-LD, then words", () => {
  assert.equal(pageAvailability('{"availability":"https://schema.org/InStock"}'), true);
  assert.equal(pageAvailability('{"availability":"https://schema.org/OutOfStock"}'), false);
  assert.equal(pageAvailability("<p>Sold out</p>"), false);
  assert.equal(pageAvailability("<button>Add to cart</button>"), true);
  assert.equal(pageAvailability("<p>hello</p>"), null);
});

test("tier: own shop, independent nationwide, other", () => {
  assert.equal(tierOf({ host: "tosbamezcal.com", producer: "Tosba", chain: "independent", wide: true }, pk), 1);
  assert.equal(tierOf({ host: "smallshop.com", producer: "Tosba", chain: "independent", wide: true }, pk), 2);
  assert.equal(tierOf({ host: "bigchain.com", producer: "Tosba", chain: "chain", wide: true }, pk), 3);
});

const sp = (slug, pairs) => ({ slug, pairs });
const cand = (o) => ({ slug: "warash", producer: "Tosba", url: "https://a.com/p/1", host: "a.com", tier: 3, price: 100, title: "t", shop: "A", ...o });

test("adds a backup link for a producer already listed, up to 3", () => {
  const species = [sp("warash", [{ producer: "Tosba", url: "https://shop.test/x" }])];
  const out = selectProposals({ species, candidates: [cand({ url: "https://a.com/p/1" }), cand({ url: "https://b.com/p/2", tier: 2 }), cand({ url: "https://c.com/p/3" })], ...common });
  assert.equal(out.length, 2); // 1 existing + 2 new = 3
  assert.equal(out[0].url, "https://b.com/p/2"); // better tier first
});

test("never repeats a listed URL; ignores other species", () => {
  const species = [sp("warash", [{ producer: "Tosba", url: "https://a.com/p/1/" }])];
  const out = selectProposals({ species, candidates: [cand({ url: "https://a.com/p/1" }), cand({ slug: "montana", url: "https://z.com/p" })], ...common });
  assert.equal(out.length, 0);
});

test("a failing link of the same producer is swapped first", () => {
  const species = [sp("warash", [{ producer: "Tosba", url: "https://shop.test/dead" }])];
  const out = selectProposals({ species, candidates: [cand({ url: "https://a.com/p/9" })], failingUrls: new Set(["warash|https://shop.test/dead"]), ...common });
  assert.equal(out[0].action, "swap");
  assert.equal(out[0].from, "https://shop.test/dead");
});

test("a new producer is only added while the species has room", () => {
  const full = sp("warash", Array.from({ length: 5 }, (_, i) => ({ producer: "P" + i, url: `https://shop.test/${i}` })));
  assert.equal(selectProposals({ species: [full], candidates: [cand({ producer: "New" })], ...common, maxUs: 5 }).length, 0);
  const room = sp("warash", [{ producer: "P0", url: "https://shop.test/0" }]);
  assert.equal(selectProposals({ species: [room], candidates: [cand({ producer: "New" })], ...common, maxUs: 5 }).length, 1);
});

test("runVenueMatch proposes only shops that ship, and flags the rest", async () => {
  const pages = {
    "https://good.com/products.json?limit=250&page=1": JSON.stringify({ products: [{ title: "Tosba Warash Mezcal 750ml", handle: "tosba-warash", product_type: "Mezcal", tags: [], variants: [{ available: true, price: "159.99" }] }] }),
    "https://good.com/products/tosba-warash": '<title>Tosba Warash Mezcal</title><button>Add to cart</button>',
    "https://good.com/policies/shipping-policy": "We ship to all 50 states.",
    "https://local.com/products.json?limit=250&page=1": JSON.stringify({ products: [{ title: "Tosba Warash Mezcal 750ml", handle: "w", product_type: "Mezcal", tags: [], variants: [{ available: true, price: "150" }] }] }),
    "https://local.com/policies/shipping-policy": "Local pickup only.",
  };
  const fetchImpl = async (url) => (url in pages ? { status: 200, text: async () => pages[url] } : { status: 404, text: async () => "" });
  const speciesOf = (t) => (/warash/i.test(t) ? "warash" : null);
  const matchProducer = (t) => (/tosba/i.test(t) ? "Tosba" : "");
  const shops = [
    { name: "Good", host: "good.com", state: "NY", chain: "independent", lines: ["Tosba Warash"], claims: [] },
    { name: "Local", host: "local.com", state: "CA", chain: "independent", lines: ["Tosba Warash"], claims: [] },
  ];
  const dir = { species: [sp("warash", [])] };
  const r = await runVenueMatch({ dir, shops, deps: { speciesOf, matchProducer, canonicalProducer: (x) => x, producerKey: pk, catalogHosts: new Set(), usHosts: new Set(), UA: "t", fetchImpl } });
  assert.equal(r.candidates.length, 1);
  assert.equal(r.candidates[0].host, "good.com");
  assert.equal(r.candidates[0].newHost, true);
  assert.ok(r.flagged.some((f) => f.host === "local.com" && /not proposed/.test(f.reason)));
});
