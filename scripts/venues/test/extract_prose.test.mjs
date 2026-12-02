import test from "node:test";
import assert from "node:assert/strict";
import { table } from "./helpers.mjs";
import { analyzeMenu } from "../lib/extract.mjs";

const counted = (text) => analyzeMenu({ text, format: "html" }, table).claims.filter((c) => c.counts).map((c) => c.species_slug || c.species_group);

test("botany prose under a mezcal heading does not count, even when it names a region", () => {
  const text = [
    "MEZCAL",
    "and rare agave lechuguilla. In some regions of Chihuahua it can take up to 30 years for the agave to",
    "hookeri. Common names include Alto, Bruto and Lechuguilla.",
    "Rugged cliff-sides in the Oaxacan highlands, to the tall and tubular Cuishe, to the wide leafed Tobala.",
  ].join("\n");
  assert.deepEqual(counted(text), []);
});

test("real pours with an origin and an ABV or price still count", () => {
  const text = [
    "MEZCAL",
    "Berta Vasquez | Tepextate | Chichicapam, Oaxaca | 46%",
    "Mal Bien Arroqueño by Victor + Emanuel Ramos 19 38",
    "Bozal Cenizo 14 28",
  ].join("\n");
  assert.deepEqual(counted(text).sort(), ["arroqueno", "cenizo", "tepextate"]);
});

test("bottles set as headings by menu builders count; plain section headings do not", () => {
  const text = [
    "# Mezcal",
    "# Del Maguey Wild Jabali - 47%",
    "# Banhez - Agave Tobala",
    "# del maguey tepextate | $18 | $27 | $36",
    "## Cocktails",
  ].join("\n");
  assert.deepEqual(counted(text).sort(), ["jabali", "tepextate", "tobala"]);
});

test("30 Nov audit false positives stay out: tequila brand, dish name, plant prose", () => {
  const text = [
    "MEZCAL",
    "El Mexicano Blanco 90 Proof, Fresh Lemon Juice, Licor 43, Cointreau, 16",
    "BARRILES CHEESBURGER (7oz) 14",
    "potatorum are called “tobalá” just about everywhere in oaxaca, and it grows in",
    "karwinskii grow all over southern mexico, but most are found in oaxaca. karwinskii",
    "Montelobos Ensamble is approximately 53% agave Cupreata and 35% maguey Espadin along with the tails from Montelobos Tobala.",
    "El Jolgorio Mexicano mezcal 2017 31",
  ].join("\n");
  assert.deepEqual(counted(text), ["mexicano"]);
});

test("a long brand story with percentages is prose, not a pour", () => {
  const text = ["MEZCAL",
    "Montelobos Ensamble is approximately 53% agave Cupreata and 35% maguey Espadin (agave Angustifolia) along with the tails from Montelobos Tobala. This mezcal is smoky and bright, 43% ABV, served at $14 a pour with orange and sal de gusano for the table."].join("\n");
  assert.deepEqual(counted(text), []);
});

test("a venue name with its neighborhood is a page title, not a pour", () => {
  assert.deepEqual(counted(["MEZCAL", "Cuishe Cocina Mexicana | Mexican Restaurant in Stone Oak, San Antonio"].join("\n")), []);
});

test("an ingredient list is a cocktail even without the word", () => {
  assert.deepEqual(counted(["MEZCAL", "banhez, jabali mezcal 49 rum, lime, sugar 13", "Del Maguey Tobala, Oaxaca 47% 18"].join("\n")), ["tobala"]);
});

test("tasting notes with fruit and honey are still a pour", () => {
  assert.deepEqual(counted(["MEZCAL", "Tobala: honey, orange blossom, pineapple, cucumber 18"].join("\n")), ["tobala"]);
});

test("2 Dec audit: a hotel named Montana and a flight description do not count", () => {
  assert.deepEqual(counted(["MEZCAL", "Hotel Montana $15",
    "the measure. 3 different agave species by the same producer highlighting the vast difference in flavor, tobala, cuishe and tepextate"].join("\n")), []);
});
