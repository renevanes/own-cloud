import { test } from "node:test";
import assert from "node:assert/strict";
import { opdracht } from "../web/features/opdracht.js";

const kort = (z: string) => { const p = opdracht(z); return p && (p.soort === "notitie" ? [p.soort, p.tekst] : [p.soort, p.titel, p.start === null ? null : new Date(p.start).getHours()]); };

test("opdrachten worden een kaart om te bevestigen", () => {
  assert.deepEqual(kort("Zet morgen 15 uur tandarts in mijn agenda"), ["afspraak", "Tandarts", 15]);
  assert.deepEqual(kort("Kun je morgen om 15 uur tandarts in mijn agenda zetten?"), ["afspraak", "Tandarts", 15]);
  assert.deepEqual(kort("Kun je melk kopen op mijn takenlijst zetten?"), ["taak", "Melk kopen", null]);
  assert.deepEqual(kort("zet melk kopen op mijn takenlijst"), ["taak", "Melk kopen", null]);
  assert.deepEqual(kort("voeg melk kopen toe aan mijn taken"), ["taak", "Melk kopen", null]);
  assert.deepEqual(kort("Maak een afspraak voor vrijdag 10 uur kapper"), ["afspraak", "Kapper", 10]);
  assert.deepEqual(kort("noteer dat de wifi van oma op de koelkast staat."), ["notitie", "De wifi van oma op de koelkast staat"]);
});

test("gewone vragen blijven vragen", () => {
  for (const z of ["Wat staat er morgen in mijn agenda?", "Zet dit om naar het Engels: goedemorgen", "Heb ik nog taken?", "Schrijf een korte mail over de vergadering", "Wanneer moet ik naar de tandarts?", "Hoe zet ik iets in mijn agenda?"]) assert.equal(opdracht(z), null, z);
});
