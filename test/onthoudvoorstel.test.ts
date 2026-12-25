/** Wanneer stelt de assistent voor om iets te onthouden? Alleen bij iets blijvends over jezelf. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
const { onthoudvoorstel: v } = await import(path.resolve("web/features/onthoudvoorstel.js"));

test("iets blijvends over jezelf wordt herkend, in het Nederlands en het Engels", () => {
  for (const [vraag, zin] of [["Ik eet geen vlees, wat kan ik koken?", "Ik eet geen vlees"], ["Wat is een goed cadeau? Mijn dochter heet Noor.", "Mijn dochter heet Noor"], ["ik ben allergisch voor noten en wat mag ik dan niet", "Ik ben allergisch voor noten"],
    ["We hebben twee kleine kinderen. Weet je een uitje?", "We hebben twee kleine kinderen"], ["Ik woon in Utrecht, waar kan ik zwemmen?", "Ik woon in Utrecht"], ["Ik werk bij de gemeente", "Ik werk bij de gemeente"]]) assert.equal(v(vraag, [], "nl"), zin);
  assert.equal(v("I don't eat meat, what can I cook?", [], "en"), "I don't eat meat"); assert.equal(v("My son is called Tim. Any ideas?", [], "en"), "My son is called Tim");
});
test("een gewone vraag, iets van nu, een geheim of iets wat hij al weet geeft geen voorstel", () => {
  for (const vraag of ["Wat staat er morgen in mijn agenda?", "Ben ik allergisch voor noten?", "Ik werk op kantoor vandaag, wanneer is mijn afspraak?", "Ik heb een vraag over mijn rekening", "Mijn auto is kapot", "Mijn pincode is 1234", "Waar woont mijn zus?", "Ik heb een hond gezien in 123456789", "Ik wil een mail schrijven"]) assert.equal(v(vraag, [], "nl"), null, vraag);
  assert.equal(v("Ik eet geen vlees, wat kan ik koken?", ["Ik eet geen vlees."], "nl"), null);
});
