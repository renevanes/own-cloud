// Elke browserproef draait tegen de server van zijn eigen werker. Een vaste poort raakt soms de server van een ander: dan gaat het soms goed en soms niet.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("browserproeven gebruiken ADRES uit test/browser/adres.ts, geen vaste poort", () => {
  const fout = fs.readdirSync("test/browser").filter((f) => f.endsWith(".spec.ts") && /\b4137\b/.test(fs.readFileSync(`test/browser/${f}`, "utf8")));
  assert.deepEqual(fout, []);
});
