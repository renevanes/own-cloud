/** De plaatjes bij Meer: elk bestand uit de lijst staat er, en elke uitgelichte app heeft er een. */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
// @ts-expect-error gewone browsercode zonder types
import { BEELDEN, UITGELICHT, beeldenVan } from "../web/shared/appbeelden.js";

test("elk plaatje uit de lijst staat in web/beelden/apps", () => {
  assert.ok(Object.keys(BEELDEN).length >= 40);
  for (const id of Object.keys(BEELDEN)) for (const src of beeldenVan(id)) assert.ok(fs.existsSync(`web${src}`), `${src}: node scripts/appbeelden.mjs ${id}`);
  for (const id of UITGELICHT) assert.ok(BEELDEN[id], `${id} staat uitgelicht maar heeft geen plaatje`);
});
