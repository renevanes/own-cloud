/**
 * Bestanden die elkaar rondom nodig hebben (scripts/kringen.mjs). Er zijn er nog een paar van vroeger; die mogen kleiner worden, niet groter.
 * Faalt dit na jouw wijziging, dan haalt een bestand iets op bij een bestand dat het zelf ook nodig heeft. Meestal helpt het om dat ene stukje
 * in een eigen klein bestand te zetten, zoals src/adres.ts of src/huisstijl/stand.ts. `node scripts/kringen.mjs <bestand>` laat zien waar het zit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { haalt, kringen, leesNet } from "../scripts/kringen.mjs";

/** Grootste kringen die er nog zijn. Is er een kleiner geworden, zet het getal dan ook omlaag. */
const NOG = [32, 24, 10, 4, 3, 2, 2, 2, 2, 2, 2];

test("er komt geen kring van bestanden bij, en geen enkele wordt groter", () => {
  const nu = kringen(leesNet("src"));
  nu.forEach((k, i) => assert.ok(k.length <= (NOG[i] ?? 0), `een kring van ${k.length} bestanden, dat mocht er ${NOG[i] ?? "geen"} zijn:\n${k.join("\n")}`));
});
test("wat alleen een type haalt telt niet mee, en een kring wordt gevonden", () => {
  assert.deepEqual(haalt('import type { A } from "./a.js";\nimport { type B } from "./b.js";\nimport { type C, d } from "./c.js";\nimport "./e.js";\nexport { f } from "./f.js";\nimport fs from "node:fs";\nimport g, { h } from "../g.js";\nimport {\n  i,\n} from "./i.js";\n'), ["./c.js", "./e.js", "./f.js", "../g.js", "./i.js"]);
  assert.deepEqual(kringen(new Map([["a", ["b"]], ["b", ["c"]], ["c", ["a", "d"]], ["d", []]])), [["a", "b", "c"]]);
});
