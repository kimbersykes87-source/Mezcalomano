import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildAliasTable } from "../../venues/lib/aliases.mjs";
import { bare, buildLexicon, clusterExpressions } from "../lib/producers.mjs";

const table = buildAliasTable(fs.readFileSync(new URL("../../../data/Species_Final - Website.csv", import.meta.url), "utf8"));
const config = {
  hostProducer: { "delmaguey.com": "Del Maguey" },
  aliases: { "Mezcales de Leyenda": ["Mezcal de Leyendas"], "Del Maguey": [] },
  notProducers: ["Madre.Shop"],
};
const raw = [
  { host: "a.com", vendor: "Rey Campero", title: "Rey Campero Tobala" },
  { host: "b.com", vendor: "Rey Campero Mezcal", title: "Rey Campero Jabali" },
  { host: "a.com", vendor: "Winebow", title: "Montelobos Espadin" },
  { host: "c.com", vendor: "Winebow", title: "Montelobos Tobala" },
  { host: "c.com", vendor: "Madre.Shop", title: "Origen Raiz - Pecho de Venado" },
];
const lex = buildLexicon({ raw, table, config, mezcalistasSlugs: ["montelobos", "origen-raiz"], csvProducers: [] });

test("bare folds Mezcal, accents and articles", () => {
  assert.equal(bare("Mezcal Amarás"), bare("AMARAS"));
  assert.equal(bare("Los Siete Misterios"), bare("Siete Misterios"));
});

test("distributors and shop names are not producers", () => {
  assert.equal(lex.vendor("Winebow"), null);
  assert.equal(lex.vendor("Madre.Shop"), null);
});

test("vendors two shops agree on are trusted, spellings merge", () => {
  assert.equal(lex.vendor("Rey Campero Mezcal"), lex.vendor("Rey Campero"));
});

test("hand set names are trusted even when every word is filler", () => {
  assert.equal(lex.match("Del Maguey Vida Clasico"), "Del Maguey");
});

test("longest name in the title wins", () => {
  assert.equal(lex.match("Mezcal de Leyendas Durango"), "Mezcales de Leyenda");
  assert.equal(lex.match("Origen Raiz Pecho de Venado"), "Origen Raiz");
});

test("agave names alone are not producers", () => {
  const l2 = buildLexicon({ raw: [{ host: "x.com", vendor: "Tobala", title: "t" }, { host: "y.com", vendor: "Tobala", title: "t" }], table, config: { aliases: {}, notProducers: [] } });
  assert.equal(l2.vendor("Tobala"), null);
});

test("guess takes the words before filler in a mezcal title", () => {
  assert.equal(lex.guess("Hechizo Anejo Mezcal 750ml"), "Hechizo");
  assert.equal(lex.guess("Chapter Two Blanco Tequila"), null);
});

test("clusters merge subsets and weak extras, keep real expressions apart", () => {
  const items = [["vida"], ["vida"], ["vida", "clasico"], ["vida", "puebla"], []].map((words) => ({ words }));
  const { assignment } = clusterExpressions(items, new Set(["clasico"]));
  assert.equal(assignment[0], assignment[1]);
  assert.equal(assignment[0], assignment[2]);
  assert.notEqual(assignment[0], assignment[3]);
  assert.equal(assignment[4], assignment[0]);
});

import { productsInPage, jsonLdRow } from "../lib/sitemap.mjs";
test("schema.org Product data becomes a row", () => {
  const html = `<script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Neta Tobalá","brand":{"name":"Neta"},
    "offers":{"@type":"Offer","price":"89.99","availability":"https://schema.org/InStock"},"image":["https://x/y.jpg"]}]}</script>`;
  const [p] = productsInPage(html);
  const r = jsonLdRow(p, "https://shop/neta-tobala");
  assert.equal(r.title, "Neta Tobalá");
  assert.equal(r.vendor, "Neta");
  assert.equal(r.price, 89.99);
  assert.equal(r.available, true);
});

import { ogRow } from "../lib/sitemap.mjs";
test("Open Graph product tags become a row, other pages do not", () => {
  const html = `<meta property="og:type" content="product"><meta property="og:title" content="Cuish Tobaziche">
    <meta property="product:price:amount" content="72.00">`;
  assert.equal(ogRow(html, "u").price, 72);
  assert.equal(ogRow(`<meta property="og:type" content="website"><meta property="og:title" content="Blog">`, "u"), null);
});
