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
