/** Kopjes en keuzes krijgen vanzelf een icoon dat past bij hun tekst (web/shared/keuzeiconen.js). */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
// @ts-expect-error gewone browsercode zonder types
import { icoon } from "../web/shared/iconen.js";
// @ts-expect-error gewone browsercode zonder types
import { TEKENS, icoonVan } from "../web/shared/keuzeiconen.js";
import { vanDitVoorstel } from "./helpers/ditvoorstel.js";

const bestanden = (map: string, past: RegExp) => (fs.readdirSync(map, { recursive: true }) as string[]).filter((f) => past.test(f)).map((f) => path.join(map, f));
const teksten = Object.values(TEKENS as Record<string, string[]>).flat(), bestaat = (naam: string) => /<(path|circle|rect)/.test(icoon(naam));

test("elke tekst staat er één keer, met een icoon dat bestaat", () => {
  for (const [naam, l] of Object.entries(TEKENS as Record<string, string[]>)) { assert.ok(bestaat(naam), `${naam} staat niet in web/shared/iconen.js`); for (const t of l) assert.equal(icoonVan(t), naam, `"${t}" staat er twee keer`); }
  assert.equal(icoonVan("Goede balans"), "recht"); assert.equal(icoonVan("  Mail · in orde "), "mail"); assert.equal(icoonVan("Alles (2)"), "vink"); assert.equal(icoonVan("Iets anders"), undefined);
});

test("wat niemand meer laat zien staat er niet meer in", () => {
  const code = [...bestanden("web", /\.(js|html)$/), ...bestanden("src", /\.ts$/)].filter((f) => !f.endsWith("keuzeiconen.js")).map((f) => fs.readFileSync(f, "utf8")).join("\n").replaceAll("\\'", "'");
  assert.deepEqual(teksten.filter((t) => !code.includes(t) && vanDitVoorstel(t)), [], "Is de tekst op het scherm gewijzigd? Wijzig hem dan ook in web/shared/keuzeiconen.js.");
});

test("elk zelfgekozen icoon bestaat", () => {
  for (const f of [...bestanden("web", /\.(js|html)$/)]) for (const [, naam] of fs.readFileSync(f, "utf8").matchAll(/data-teken="([a-z-]+)"/g)) assert.ok(naam === "naam" || bestaat(naam), `${f}: ${naam}`);
});

test("elke regel van de cloud heeft een icoon", () => {
  for (const f of bestanden("src", /\.ts$/)) for (const [, begin] of fs.readFileSync(f, "utf8").matchAll(/^\s*registreerInstelling\(\{([\s\S]{0,400}?)uitleg:/gm)) if (vanDitVoorstel(/naam: "([^"]+)/.exec(begin)?.[1] ?? ""))
    assert.match(begin, /icoon: ("([a-z-]+)"|o\.icoon)/, `${f}: geef deze regel een icoon`), assert.ok(!/icoon: "/.test(begin) || bestaat(/icoon: "([a-z-]+)"/.exec(begin)![1]), f);
});

test("in elke taal: heet een tekst op twee schermen anders, dan staat er bij keuzeiconen.js welke bedoeld is", () => {
  for (const taal of fs.readdirSync("taal").filter((d) => fs.existsSync(`taal/${d}/taal.json`))) {
    const eigen = `taal/${taal}/web/shared/keuzeiconen.js.json`, hier = JSON.parse(fs.readFileSync(eigen, "utf8")), namen = new Map<string, Set<string>>();
    for (const f of bestanden(`taal/${taal}`, /\.json$/)) if (f !== eigen) for (const [k, v] of Object.entries(JSON.parse(fs.readFileSync(f, "utf8")))) if (v) namen.set(k, (namen.get(k) ?? new Set()).add(String(v)));
    assert.deepEqual(teksten.filter((t) => !hier[t] && namen.get(t)?.size !== 1 && vanDitVoorstel(t)), [], `Vul deze teksten in bij ${eigen}`);
  }
});

test("een voorstel hoeft alleen op te lossen wat het zelf wijzigt, een uitgave niets", () => {
  const regels = '+      <h3>Budget voor ${esc(u.name)}</h3>\n-  <h3>Wat er meetelt</h3>';
  assert.ok(vanDitVoorstel("Budget voor Jan", regels)); assert.ok(vanDitVoorstel("Wat er meetelt", regels)); assert.ok(!vanDitVoorstel("Goede balans", regels));
  assert.ok(vanDitVoorstel("Goede balans", null)); assert.ok(!vanDitVoorstel("Goede balans", ""));
});
