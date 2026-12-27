/**
 * Bestanden die elkaar rondom nodig hebben (scripts/kringen.mjs). Die zijn er niet meer, en dat blijft zo.
 * Faalt dit na jouw wijziging, dan haalt een bestand iets op bij een bestand dat het zelf ook nodig heeft. Meestal helpt het om dat ene stukje
 * in een eigen klein bestand te zetten, zoals src/adres.ts of src/huisstijl/stand.ts. `node scripts/kringen.mjs <bestand>` laat zien waar het zit.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { haalt, kringen, leesNet } from "../scripts/kringen.mjs";

test("geen enkel bestand heeft via een omweg zichzelf nodig", () => {
  assert.deepEqual(kringen(leesNet("src")).map((k) => k.join("\n")), []);
});
test("wat alleen een type haalt telt niet mee, en een kring wordt gevonden", () => {
  assert.deepEqual(haalt('import type { A } from "./a.js";\nimport { type B } from "./b.js";\nimport { type C, d } from "./c.js";\nimport "./e.js";\nexport { f } from "./f.js";\nimport fs from "node:fs";\nimport g, { h } from "../g.js";\nimport {\n  i,\n} from "./i.js";\n'), ["./c.js", "./e.js", "./f.js", "../g.js", "./i.js"]);
  assert.deepEqual(kringen(new Map([["a", ["b"]], ["b", ["c"]], ["c", ["a", "d"]], ["d", []]])), [["a", "b", "c"]]);
});
