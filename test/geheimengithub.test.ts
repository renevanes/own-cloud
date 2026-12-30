/** De sleutels in GitHub: een taak krijgt ze alleen in een eigen omgeving, waar GitHub bewaakt van welke tak hij komt (android/signing/README.md, MIJN-CLOUD.md). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const MAP = ".github/workflows", /** Geen sleutels, maar namen die ook ergens anders openbaar staan. */ OPEN = new Set(["GITHUB_TOKEN", "CLOUD_DOMEIN", "CLOUD_ADRES"]);
/** De taken in een workflow: alles onder `jobs:` met twee spaties ervoor. */
function taken(tekst: string) {
  const uit: { naam: string; tekst: string }[] = [], jobs = tekst.slice(tekst.search(/^jobs:/m));
  for (const r of jobs.split("\n").slice(1)) { const m = /^ {2}([\w-]+):\s*$/.exec(r); if (m) uit.push({ naam: m[1], tekst: "" }); else if (uit.length) uit.at(-1)!.tekst += r + "\n"; }
  return uit;
}
test("elke taak met een sleutel draait in een eigen omgeving, en die van de handtekening in ondertekenen", () => {
  const met: string[] = [];
  for (const f of fs.readdirSync(MAP).filter((x) => x.endsWith(".yml"))) for (const t of taken(fs.readFileSync(path.join(MAP, f), "utf8"))) {
    const sleutels = [...t.tekst.matchAll(/secrets\.(\w+)/g)].map((m) => m[1]).filter((s) => !OPEN.has(s)); if (!sleutels.length) continue;
    const omgeving = /^ {4}environment: *(.+)$/m.exec(t.tekst)?.[1] ?? ""; met.push(`${f} ${t.naam}`);
    assert.match(omgeving, sleutels.includes("ANDROID_SLEUTEL") ? /^ondertekenen\b/ : /noodgeval/, `${f}, taak ${t.naam}: ${[...new Set(sleutels)].join(", ")}`);
    assert.ok(!/^ {4}secrets: inherit/m.test(t.tekst), f);
  }
  assert.ok(met.includes("ci.yml apk") && met.includes("ci.yml onderteken") && met.includes("mijn-cloud.yml cloud"), met.join(", "));
});
test("geen workflow draait code van een ander voorstel met onze rechten", () => { for (const f of fs.readdirSync(MAP)) assert.doesNotMatch(fs.readFileSync(path.join(MAP, f), "utf8"), /^ *(pull_request_target|workflow_run):/m, f); });
