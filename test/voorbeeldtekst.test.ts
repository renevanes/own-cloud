/**
 * Een voorbeeld in een leeg invoerveld moet eruitzien als een voorbeeld, niet als iets dat al is ingevuld: het begint met "Bijvoorbeeld" of,
 * in een smal veld, met "Bijv." (en staat dan schuin, zie tokens.css). Of het in het veld past, meet test/helpers/kaders.ts.
 */
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const MAPPEN = ["web", "web-console", "web-dienst", "android/app/src/main/www", "src"];
/** Lijkt op iets dat iemand zelf invult: een mailadres, een webadres, een domein, een nummer, een bedrag, een kleur of een tijd. */
const INGEVULD = /\S@\S+\.\w|:\/\/\S*\w\.\w|(?:^|[\s.])[\w-]+\.(?:nl|com|org|net|test)\b|^[+#]?\d|^#[\da-f]{3,6}$|^[A-Z]{2}\d|\d+ ?uur\b|\d[.,:]\d\d\b/i;
/** Uitleg mag ook: "8 groepen van 8 tekens", "Waarvoor? Bijvoorbeeld bol.com". */
const UITLEG = / tekens$|\S bijv(?:oorbeeld|\.) /i;
const VOORBEELD = /^(?:Bijvoorbeeld:?|Bijv\.)(?: |&#10;)/;

const bestanden = (map: string): string[] => fs.readdirSync(map, { withFileTypes: true }).flatMap((e) =>
  e.isDirectory() ? (e.name === "node_modules" ? [] : bestanden(path.join(map, e.name))) : /\.(?:js|html|ts)$/.test(e.name) ? [path.join(map, e.name)] : []);
/** Elke vaste tekst na placeholder= of placeholder:, ook de keuzes binnen ${…}. */
const teksten = (bron: string) => [...bron.matchAll(/placeholder\s*[=:]\s*(?:"([^"$]*)"|"\$\{(.*?)\}")/g)].flatMap(([, vast, keuze]) => vast !== undefined ? [vast] : [...keuze.matchAll(/["`]([^"`$]+)["`]/g)].map((m) => m[1]));

test("een voorbeeld in een veld begint met Bijvoorbeeld of Bijv.", () => {
  const alle = MAPPEN.flatMap((m) => bestanden(m)).flatMap((f) => teksten(fs.readFileSync(f, "utf8")).map((t) => ({ f, t })));
  assert.ok(alle.filter(({ t }) => VOORBEELD.test(t)).length > 60, "de proef vindt de velden niet meer");
  assert.deepEqual(alle.filter(({ t }) => INGEVULD.test(t) && !VOORBEELD.test(t) && !UITLEG.test(t)).map(({ f, t }) => `${f}: "${t}"`), []);
  // Met een kleine letter of zonder punt valt hij buiten de opmaak van tokens.css.
  assert.deepEqual(alle.filter(({ t }) => /^bijv/i.test(t) && !VOORBEELD.test(t)).map(({ f, t }) => `${f}: "${t}"`), []);
});

test("de vertaling van een voorbeeld begint ook als voorbeeld", () => {
  const fout: string[] = [];
  const loop = (map: string) => { for (const e of fs.readdirSync(map, { withFileTypes: true })) {
    const f = path.join(map, e.name); if (e.isDirectory()) { loop(f); continue; } if (!e.name.endsWith(".json")) continue;
    for (const [nl, en] of Object.entries(JSON.parse(fs.readFileSync(f, "utf8")) as Record<string, string>)) if (/^Bijv\. /.test(nl) && !/^E\.g\. /.test(en) || /^Bijvoorbeeld:&#10;/.test(nl) && !/^For example:&#10;/.test(en)) fout.push(`${f}: ${en}`);
  } };
  loop("taal/en"); assert.deepEqual(fout, []);
});
