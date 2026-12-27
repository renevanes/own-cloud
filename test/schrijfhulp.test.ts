/** Nakijken wat een taalmodel schrijft: alleen de tekst zelf, en zien wat het erbij verzon. */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error: gewone JavaScript van de webapp
import { INVULLEN, kern, overzicht, vreemd } from "../web/shared/schrijfhulp.js";
// @ts-expect-error: gewone JavaScript van de webapp
import { isAutomaat, isVraag } from "../web/shared/mailidee.js";

test("aanhef, groet en onderwerp gaan eraf, de tekst blijft", () => {
  for (const [ruw, goed] of [
    ["Onderwerp: Re: Etentje\n\nHoi Anna,\n\nDinsdag is goed.\n\nGroetjes,\nRosa", "Dinsdag is goed."], ["Hoi Anna, dinsdag is goed.", "Dinsdag is goed."], ["\"Dinsdag is goed.\"", "Dinsdag is goed."],
    ["Dear Anna,\nTuesday works.\n\nBest regards,\nRosa", "Tuesday works."], ["Eerst dit.\n\n\n\nDan dat.\n\nMet vriendelijke groet,", "Eerst dit.\n\nDan dat."],
    // Dit lijkt op een aanhef of groet, en is het niet.
    ["Dag en tijd zijn goed.\nTot dinsdag.", "Dag en tijd zijn goed.\nTot dinsdag."], ["Het past.\nBest een goed idee, dus ik kom.", "Het past.\nBest een goed idee, dus ik kom."], ["Ja.\nGroetenlijstjes maak ik zelf.", "Ja.\nGroetenlijstjes maak ik zelf."], ["", ""], [undefined, ""],
  ]) assert.equal(kern(ruw), goed);
});

test("een dag, tijd, bedrag of adres dat nergens stond valt op, een andere schrijfwijze niet", () => {
  const bron = "Kun je dinsdag om 09:30 komen? Het duurt twee uur en kost 12,50 euro. Zie https://a.test/x of bel om 14:00.";
  assert.deepEqual(vreemd("Ja, dinsdagochtend om 9.30 kom ik, 2 uur is goed, 12.50 ook. Ik bel om 14 uur. Zie https://a.test/x.", bron), []);
  assert.deepEqual(vreemd("Woensdag om 10:30 kan ook, voor 15 euro. Zie https://b.test en mail x@b.test.", bron), ["https://b.test", "x@b.test.", "10:30", "15", "Woensdag"]);
  assert.deepEqual(vreemd("Volgende week lukt het niet.", ""), []); assert.deepEqual(vreemd("Tomorrow, or Friday?", "Can you come on Friday?"), ["Tomorrow"]);
});

test("een overzicht zie je alleen als het klopt en af is", () => {
  const bron = "woensdag 23 december, 08:10\nVandaag heb je één afspraak: Tandarts om 15:00.\nEr zijn 3 taken voor vandaag.";
  assert.equal(overzicht("**Goedemorgen!** Om 15:00 heb je de tandarts.\nEr wachten 3 taken.", bron), "Goedemorgen! Om 15:00 heb je de tandarts. Er wachten 3 taken.");
  for (const fout of ["Om 16:00 heb je de tandarts, en dat is het.", "Om 15:00 heb je de tandarts en daarna", "Prima dag.", "Je hebt [aantal] taken voor vandaag staan.", "Morgen heb je de tandarts om 15:00.", `Om 15:00 de tandarts. ${"En verder is het rustig. ".repeat(30)}`, "", undefined]) assert.equal(overzicht(fout, bron), "");
});

test("iets om zelf in te vullen", () => { assert.ok(INVULLEN.test("Ik kom op [invullen] langs.")); assert.ok(INVULLEN.test("I'll come on [fill in: day].")); assert.ok(!INVULLEN.test("Zie [1] en [bijlage].")); });

test("een vraag aan jou, en geen reclame, beleefdheid of automaat", () => {
  for (const z of ["Kun je dinsdag komen?", "Laat je me weten of het lukt?", "Could you send me the contract?"]) assert.equal(isVraag(z, true), true, z);
  for (const z of ["Op zoek naar korting?", "Hoe gaat het met je?", "Tot dinsdag."]) assert.equal(isVraag(z, true), false, z);
  assert.equal(isAutomaat("no-reply@winkel.test"), true); assert.equal(isAutomaat("anna@winkel.test"), false);
});
