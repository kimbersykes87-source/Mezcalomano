/**
 * Venue-data matching for the directory's Order links.
 *
 * The venues database (389 published US shops, read from their own online catalogs) tells us
 * which shops list which bottles, but it keeps only each shop's homepage and product titles,
 * not product page URLs. So this step uses the venue data to decide WHICH shops to look at,
 * then reads each shop's live catalog (Shopify products.json, else the sitemap), and checks every
 * candidate page before proposing it.
 *
 * READ ONLY. It selects from the venues tables and fetches public shop pages. It never writes to
 * the database, the sheet or the CSV: it returns candidates, and directory-weekly turns them into
 * suggestions for the bot/directory-suggestions pull request, which a person merges.
 *
 * Pure functions are exported for tests. Network code takes `fetchImpl` so tests can stub it.
 */

const MAX_PAGES = 8;
const US_STATES = "alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming";

/**
 * Does this shop ship to US customers? Reads the shop's own words, conservatively.
 * "ships" needs a positive statement and no restriction; "local_only" is a stated restriction
 * (pickup only, one state only, no shipping); anything else is "unknown" and is never proposed.
 * `wide` is true when the shop says it ships nationwide.
 */
export function classifyShipping(text) {
  const t = String(text || "").toLowerCase().replace(/\s+/g, " ");
  const localOnly = [
    /\b(local )?(pick-?up|pick up) only\b/,
    /\bin[- ]store (pick-?up|purchase|only)\b.{0,40}\bonly\b/,
    /\bwe (do not|don't|do not currently|don't currently) ship\b/,
    /\bno (shipping|shipments)\b/,
    /\bnot (able to )?ship (alcohol|spirits|liquor|wine)\b/,
    /\bcannot ship (alcohol|spirits|liquor)\b/,
    new RegExp(`\\b(ships?|shipping|deliver(y|ies)?) (only )?(is )?(available )?(only )?(within|in|to) (the state of )?(${US_STATES})( only|\\.|,| residents)`),
    new RegExp(`\\bonly (ship|deliver)s? (within|in|to) (the state of )?(${US_STATES})\\b`),
    /\blocal delivery only\b/,
  ];
  const wide = [
    /\b(ships?|shipping|deliver\w*) (to )?(all |any |most |nearly all |over \d+ )?(of )?(the )?(50|fifty) states\b/,
    /\bnationwide shipping\b|\bship(s|ping)? nationwide\b|\bship(s|ping)? across the (u\.?s\.?|united states|country)\b/,
    /\bship(s|ping)? (to )?(the )?(continental|contiguous) (u\.?s\.?|united states)\b/,
  ];
  const some = [
    /\b(we )?ship (spirits|liquor|alcohol|mezcal) to\b/,
    /\bships? to (the following )?states\b/,
    /\bfree shipping (on|for) orders\b/,
    /\bflat[- ]rate shipping\b/,
    /\b(ups|fedex) ground\b.{0,80}\b(ship|deliver)/,
  ];
  if (localOnly.some((r) => r.test(t))) return { verdict: "local_only", wide: false };
  if (wide.some((r) => r.test(t))) return { verdict: "ships", wide: true };
  if (some.some((r) => r.test(t))) return { verdict: "ships", wide: false };
  return { verdict: "unknown", wide: false };
}

/** Availability of a page from its JSON-LD or visible words. null = cannot tell. */
export function pageAvailability(html) {
  const h = String(html || "");
  const ld = [...h.matchAll(/"availability"\s*:\s*"(?:https?:\/\/schema\.org\/)?([A-Za-z]+)"/g)].map((m) => m[1].toLowerCase());
  if (ld.length) {
    if (ld.some((a) => a === "instock" || a === "limitedavailability" || a === "onlineonly")) return true;
    if (ld.every((a) => /outofstock|soldout|discontinued/.test(a))) return false;
  }
  const t = h.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ").toLowerCase();
  if (/\b(sold out|out of stock|currently unavailable|no longer available|product not found|page not found)\b/.test(t) && !/add to (cart|bag)/.test(t)) return false;
  if (/add to (cart|bag)|in stock/.test(t)) return true;
  return null;
}

/** Tier: 1 the producer's own shop, 2 an independent shop that says it ships nationwide, 3 any other. */
export function tierOf({ host, producer, chain, wide }, producerKey) {
  const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, "");
  const pk = squash(producerKey(producer));
  if (pk.length >= 4 && squash(host).includes(pk)) return 1;
  if (chain === "independent" && wide) return 2;
  return 3;
}

/**
 * Pick which venue candidates to propose, given what the directory already lists.
 * - Never the same URL twice, never a URL already listed on that species.
 * - At most `perProducer` links for one producer on one species (existing ones count).
 * - A producer not yet on the species is only proposed while the species has room (`maxUs`).
 * - If an existing link of that producer is failing, propose a swap for it first.
 * Input candidates carry { slug, producer, url, host, tier, title, shop, price, newHost }.
 */
export function selectProposals({ species, candidates, failingUrls = new Set(), isUs, cleanUrl, producerKey, perProducer = 3, maxUs = 5 }) {
  const out = [];
  for (const sp of species) {
    const mine = candidates.filter((c) => c.slug === sp.slug).sort((a, b) => a.tier - b.tier || a.price - b.price);
    if (!mine.length) continue;
    const listed = new Set(sp.pairs.map((p) => cleanUrl(p.url)));
    let usCount = sp.pairs.filter((p) => isUs(p.url)).length;
    const taken = new Set();
    for (const c of mine) {
      if (listed.has(cleanUrl(c.url)) || taken.has(cleanUrl(c.url))) continue;
      const pk = producerKey(c.producer);
      const same = sp.pairs.filter((p) => producerKey(p.producer) === pk);
      const failing = same.find((p) => failingUrls.has(`${sp.slug}|${p.url}`));
      if (failing) {
        out.push({ ...c, action: "swap", producerName: failing.producer, from: failing.url });
        taken.add(cleanUrl(c.url));
        failingUrls = new Set([...failingUrls].filter((k) => k !== `${sp.slug}|${failing.url}`));
        continue;
      }
      const proposedForProducer = out.filter((o) => o.slug === sp.slug && producerKey(o.producer) === pk && o.action === "add").length;
      if (same.length + proposedForProducer >= perProducer) continue;
      if (same.length === 0 && usCount >= maxUs) continue;
      out.push({ ...c, action: "add", producerName: same[0]?.producer || c.producer });
      taken.add(cleanUrl(c.url));
      if (same.length === 0) usCount++;
    }
  }
  return out;
}

// ---------- network ----------

async function get(fetchImpl, url, UA, accept = "text/html,application/json") {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetchImpl(url, { headers: { "User-Agent": UA, Accept: accept }, signal: AbortSignal.timeout(20000), redirect: "follow" });
      const text = r.status === 200 ? await r.text() : "";
      return { status: r.status, text };
    } catch { /* retry */ }
    await new Promise((res) => setTimeout(res, 1500));
  }
  return { status: 0, text: "" };
}

/** Published store shops with their approved catalog claims and snapshot lines (SELECT only). */
export async function loadVenueShops({ url, key, fetchImpl = fetch }) {
  const q = "select=name,website_domain,region,chain_status,venue_claims(species_slug,source_kind,state),venue_menu_snapshots(mezcal_lines)&venue_type=eq.store&status=eq.published&limit=1000";
  const r = await fetchImpl(`${url.replace(/\/$/, "")}/rest/v1/venues?${q}`, { headers: { apikey: key, Authorization: `Bearer ${key}` } });
  if (!r.ok) throw new Error(`venues query failed: HTTP ${r.status}`);
  const rows = await r.json();
  return rows.filter((v) => v.website_domain).map((v) => ({
    name: v.name, host: String(v.website_domain).replace(/^www\./, "").toLowerCase(), state: v.region || "", chain: v.chain_status || "unknown",
    lines: (v.venue_menu_snapshots || []).flatMap((s) => (Array.isArray(s.mezcal_lines) ? s.mezcal_lines : [])).map(String),
    claims: (v.venue_claims || []).filter((c) => c.source_kind === "catalog_product" && c.state === "approved"),
  }));
}

async function shopProducts(host, { fetchImpl, UA }) {
  const products = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const r = await get(fetchImpl, `https://${host}/products.json?limit=250&page=${page}`, UA, "application/json");
    if (r.status !== 200) break;
    let j; try { j = JSON.parse(r.text); } catch { break; }
    if (!j?.products?.length) break;
    for (const p of j.products) {
      products.push({ title: p.title, url: `https://${host}/products/${p.handle}`, available: (p.variants || []).some((v) => v.available), price: Number(p.variants?.[0]?.price || 0), type: `${p.product_type} ${(p.tags || []).join(" ")}` });
    }
  }
  return products.length ? { platform: "shopify", products } : null;
}

async function sitemapProducts(host, { fetchImpl, UA }) {
  const root = await get(fetchImpl, `https://${host}/sitemap.xml`, UA, "application/xml");
  if (root.status !== 200) return null;
  const locs = (x) => [...x.matchAll(/<loc>\s*([^<\s]+)\s*<\/loc>/gi)].map((m) => m[1].replace(/&amp;/g, "&"));
  let urls = locs(root.text);
  if (/<sitemapindex/i.test(root.text)) {
    const kids = urls.sort((a, b) => Number(/product|shop|store|item/i.test(b)) - Number(/product|shop|store|item/i.test(a))).slice(0, 4);
    urls = [];
    for (const k of kids) { const r = await get(fetchImpl, k, UA, "application/xml"); if (r.status === 200) urls.push(...locs(r.text)); }
  }
  const prods = urls.filter((u) => /mezcal|mescal|agave|maguey|destilado|ancestral/i.test(u)).map((u) => {
    let seg = new URL(u).pathname.split("/").filter(Boolean).pop() || "";
    try { seg = decodeURIComponent(seg); } catch { /* keep the raw segment */ }
    seg = seg.replace(/\.(html?|php)$/i, "");
    return { title: seg.replace(/[-_+]+/g, " "), url: u, available: null, price: 0, type: "" };
  });
  return prods.length ? { platform: "sitemap", products: prods } : null;
}

/**
 * Run the matching. deps carries the directory's own helpers so there is one definition of
 * "species of a title" and "producer of a title": { speciesOf, matchProducer, canonicalProducer,
 * producerKey, cleanUrl, isUs, host, usHosts, catalogHosts, UA, fetchImpl, now }.
 */
export async function runVenueMatch({ dir, shops, deps, budgetMs = 12 * 60 * 1000, maxShops = 150 }) {
  const { speciesOf, matchProducer, canonicalProducer, producerKey, catalogHosts, UA, fetchImpl = fetch } = deps;
  const started = Date.now();
  const slugs = new Set(dir.species.map((s) => s.slug));
  const stats = { shopsInVenueData: shops.length, shopsConsidered: 0, shopsRead: 0, notReadable: [], stoppedEarly: false, products: 0 };
  const flagged = [], candidates = [], newBrandLeads = [];

  // Which shops to look at: not already scanned by directory-weekly, and with a venue line that
  // names a producer the directory already lists. Most matching lines first.
  const ranked = shops
    .filter((s) => !catalogHosts.has(s.host))
    .map((s) => ({ s, score: s.lines.filter((l) => matchProducer(l)).length }))
    .filter((x) => x.score > 0).sort((a, b) => b.score - a.score).slice(0, maxShops);
  stats.shopsConsidered = ranked.length;

  const shipCache = new Map();
  const shipping = async (s) => {
    if (shipCache.has(s.host)) return shipCache.get(s.host);
    let text = "";
    for (const p of ["/policies/shipping-policy", "/pages/shipping", "/shipping", "/pages/shipping-policy", "/"]) {
      const r = await get(fetchImpl, `https://${s.host}${p}`, UA);
      if (r.status === 200) text += " " + r.text.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ").replace(/<[^>]+>/g, " ");
      if (text.length > 4000 && classifyShipping(text).verdict !== "unknown") break;
    }
    const c = classifyShipping(text);
    shipCache.set(s.host, c);
    return c;
  };

  for (const { s } of ranked) {
    if (Date.now() - started > budgetMs) { stats.stoppedEarly = true; break; }
    const cat = (await shopProducts(s.host, { fetchImpl, UA })) || (await sitemapProducts(s.host, { fetchImpl, UA }));
    if (!cat) { stats.notReadable.push(s.host); flagged.push({ shop: s.name, host: s.host, state: s.state, reason: "catalog not readable by the checker (not Shopify, no sitemap)" }); continue; }
    stats.shopsRead++; stats.products += cat.products.length;
    const hits = [];
    for (const p of cat.products) {
      if (p.available === false) continue;
      const hay = `${p.title} ${p.type}`.toLowerCase();
      if (cat.platform === "shopify" && !/mezcal|destilado|agave|bacanora|maguey/.test(hay.normalize("NFD").replace(/[̀-ͯ]/g, ""))) continue;
      const slug = speciesOf(p.title);
      if (!slug || !slugs.has(slug)) continue;
      const producer = matchProducer(p.title);
      if (!producer) { if (hits.length < 50) newBrandLeads.push({ shop: s.name, host: s.host, state: s.state, species: slug, title: p.title, url: p.url }); continue; }
      hits.push({ ...p, slug, producer: canonicalProducer(producer) });
    }
    if (!hits.length) continue;
    const ship = await shipping(s);
    if (ship.verdict !== "ships") {
      flagged.push({ shop: s.name, host: s.host, state: s.state, reason: ship.verdict === "local_only" ? "store only or ships within its own state: not proposed" : "shipping to US customers not confirmed: check by hand", bottles: hits.map((h) => `${h.producer} ${h.slug}`).slice(0, 6) });
      continue;
    }
    for (const h of hits) {
      // Confirm the page itself: loads, not removed, still in stock, names the producer and agave.
      const pg = await get(fetchImpl, h.url, UA);
      if (pg.status !== 200) { flagged.push({ shop: s.name, host: s.host, state: s.state, reason: `product page returned HTTP ${pg.status}: ${h.url}` }); continue; }
      const avail = pageAvailability(pg.text);
      if (avail === false) { flagged.push({ shop: s.name, host: s.host, state: s.state, reason: `sold out or removed: ${h.url}` }); continue; }
      if (cat.platform === "sitemap" && avail !== true) { flagged.push({ shop: s.name, host: s.host, state: s.state, reason: `stock not confirmed on the page: ${h.url}` }); continue; }
      const title = (/<title>([^<]*)<\/title>/i.exec(pg.text)?.[1] || h.title).trim();
      if (speciesOf(title) !== h.slug && speciesOf(h.title) !== h.slug) continue;
      candidates.push({
        slug: h.slug, producer: h.producer, url: h.url, host: s.host, title: h.title, shop: `${s.name} (${s.state || "US"})`,
        price: h.price, chain: s.chain, wide: ship.wide, state: s.state, available: avail,
        tier: tierOf({ host: s.host, producer: h.producer, chain: s.chain, wide: ship.wide }, producerKey),
        newHost: !deps.usHosts.has(s.host),
      });
    }
  }
  return { candidates, flagged, newBrandLeads: newBrandLeads.slice(0, 40), stats };
}
