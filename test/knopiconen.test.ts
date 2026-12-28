/** Knoppen krijgen vanzelf een icoon dat past bij hun tekst (web/shared/knopiconen.js). */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
// @ts-expect-error gewone browsercode zonder types
import { icoonBij } from "../web/shared/knopiconen.js";
// @ts-expect-error gewone browsercode zonder types
import { icoon } from "../web/shared/iconen.js";

const lees = (f: string) => fs.readFileSync(f, "utf8");

test("het icoon past bij de tekst", () => {
  const verwacht: Record<string, string | null> = {
    Opslaan: "bewaar", Verwijderen: "prullenbak", "Definitief verwijderen": "prullenbak", Annuleren: "sluit", Terug: "terug", Terugbetalen: "betaal",
    Terugzetten: "terugdraai", Volgende: "rechts", Verder: "verder", "Bezig…": "ververs", "Allen beantwoorden": "allen", Beantwoorden: "antwoord",
    "Geen spam": "inbox", Spam: "spam", "Vingerafdruk uitzetten": "vingerafdruk", Afdrukken: "print", "Back-up uitzetten": "aanuit",
    "  Nieuwe\n afspraak ": "plus", "×": null, "14": null, "": null,
  };
  for (const [tekst, naam] of Object.entries(verwacht)) assert.equal(icoonBij(tekst), naam, tekst);
});

test("bijna elke vaste knoptekst in de app heeft een icoon, en elk icoon bestaat", () => {
  const teksten = new Set<string>();
  for (const map of ["web", "web/features", "web/kluis", "web-console", "web-dienst", "android/app/src/main/www"])
    for (const f of fs.readdirSync(map).filter((n) => /\.(js|html)$/.test(n)))
      for (const [, t] of lees(path.join(map, f)).matchAll(/<button[^>`]*>([^<>`$"]{2,})<\/button>/g)) teksten.add(t.trim());
  assert.ok(teksten.size > 200, `maar ${teksten.size} knoppen gevonden`);
  const zonder = [...teksten].filter((t) => !icoonBij(t));
  assert.ok(zonder.length <= teksten.size * 0.05, `geen icoon voor: ${zonder.join(" | ")}. Voeg een woord toe in web/shared/knopiconen.js.`);
  for (const [, naam] of lees("web/shared/knopiconen.js").matchAll(/^ {2}\["([^"]+)",/gm)) assert.match(icoon(naam), /<(path|circle|rect)/, naam);
});

test("de Dienst heeft dezelfde iconen als de cloud", () => {
  for (const f of ["iconen.js", "knopiconen.js", "schermlezer.js", "tooltip.js"]) assert.equal(lees(`web-dienst/${f}`), lees(`web/shared/${f}`), `${f}: draai scripts/iconen.sh`);
});
