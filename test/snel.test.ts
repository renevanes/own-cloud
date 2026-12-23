import { test } from "node:test";
import assert from "node:assert/strict";
import { lees } from "../web/features/snel.js";

// Woensdag 23 december 2026, 10.30 uur.
const nu = new Date(2026, 11, 23, 10, 30);
const moment = (ms: number | null) => { if (ms === null) return null; const d = new Date(ms), p = (n: number) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`; };
const kort = (zin: string, op = nu) => { const r = lees(zin, op); return [r.soort, r.titel, r.start === null ? r.datum : moment(r.start), ...(r.herhaal ? [r.herhaal] : [])]; };

test("een zin met een tijd wordt een afspraak", () => {
  for (const [zin, titel, start] of [
    ["morgen 15 uur tandarts", "Tandarts", "2026-12-24 15:00"], ["Tandarts morgen om 15:00", "Tandarts", "2026-12-24 15:00"], ["tandarts morgen om 3 uur", "Tandarts", "2026-12-24 15:00"],
    ["vrijdag half 4 kapper", "Kapper", "2026-12-25 15:30"], ["overmorgen kwart voor 9 bellen met Jan", "Bellen met Jan", "2026-12-25 08:45"], ["vr 9:15 overleg", "Overleg", "2026-12-25 09:15"],
    ["morgen vijf over half drie trein", "Trein", "2026-12-24 14:35"], ["morgen kwart over 12 lunch", "Lunch", "2026-12-24 12:15"], ["morgen half 1 lunch", "Lunch", "2026-12-24 12:30"],
    ["vanavond 8 uur film", "Film", "2026-12-23 20:00"], ["morgenavond half 8 eten bij Anna", "Eten bij Anna", "2026-12-24 19:30"], ["9 uur 's avonds bellen", "Bellen", "2026-12-23 21:00"],
    ["zaterdag 2 januari 20.30 feest", "Feest", "2027-01-02 20:30"], ["25-12 om 17 uur kerstdiner", "Kerstdiner", "2026-12-25 17:00"], ["op 3 maart 2027 10u controle", "Controle", "2027-03-03 10:00"],
    ["volgende week dinsdag 14u30 garage", "Garage", "2026-12-29 14:30"], ["woensdag 9 uur markt", "Markt", "2026-12-30 09:00"], ["woensdag 14 uur markt", "Markt", "2026-12-23 14:00"],
    ["11 uur koffie", "Koffie", "2026-12-23 11:00"], ["8 uur sporten", "Sporten", "2026-12-23 20:00"], ["08:00 sporten", "Sporten", "2026-12-24 08:00"], ["morgen om drie uur thee", "Thee", "2026-12-24 15:00"],
  ]) assert.deepEqual(kort(zin), ["afspraak", titel, start], zin);
});

test("van en tot, en hoe lang", () => {
  const duur = (zin: string) => { const r = lees(zin, nu); return [r.titel, moment(r.start), (r.eind! - r.start!) / 6e4]; };
  assert.deepEqual(duur("morgen 15 uur tandarts"), ["Tandarts", "2026-12-24 15:00", 60]);
  assert.deepEqual(duur("morgen van 10 tot 12 uur vergadering"), ["Vergadering", "2026-12-24 10:00", 120]);
  assert.deepEqual(duur("morgen 9-17 uur beurs"), ["Beurs", "2026-12-24 09:00", 480]);
  assert.deepEqual(duur("morgen 9 tot 5 uur beurs"), ["Beurs", "2026-12-24 09:00", 480]);
  assert.deepEqual(duur("morgen 13:15 - 14:00 bellen"), ["Bellen", "2026-12-24 13:15", 45]);
  assert.deepEqual(duur("morgen 23 uur tot 1 uur wacht"), ["Wacht", "2026-12-24 23:00", 120]);
  assert.deepEqual(duur("morgen 14 uur anderhalf uur lang fietsen"), ["Fietsen", "2026-12-24 14:00", 90]);
});

test("zonder tijd wordt het een taak", () => {
  for (const [zin, ...uit] of [
    ["melk halen", "Melk halen", null], ["vrijdag vuilnis buiten zetten", "Vuilnis buiten zetten", "2026-12-25"], ["over 3 dagen pakket ophalen", "Pakket ophalen", "2026-12-26"],
    ["belasting betalen voor 1 mei", "Belasting betalen", "2027-05-01"], ["elke maandag planten water geven", "Planten water geven", "2026-12-28", "week"], ["elke werkdag medicijn", "Medicijn", "2026-12-23", "werkdag"],
    ["maandelijks huur overmaken", "Huur overmaken", "2026-12-23", "maand"], ["verslag af voor vrijdag", "Verslag af", "2026-12-25"], ["volgende week band plakken", "Band plakken", "2026-12-30"], ["woensdag stofzuigen", "Stofzuigen", "2026-12-30"],
  ] as [string, ...(string | null)[]][]) assert.deepEqual(kort(zin), ["taak", ...uit], zin);
});

test("herinneringen", () => {
  const h = (zin: string) => { const r = lees(zin, nu); return [r.soort, r.titel, moment(r.herinnering)]; };
  assert.deepEqual(h("herinner me morgen om 9 uur aan de tandarts"), ["taak", "De tandarts", "2026-12-24 09:00"]);
  assert.deepEqual(h("herinner me eraan om over 20 minuten de oven uit te zetten"), ["taak", "De oven uit te zetten", "2026-12-23 10:50"]);
  assert.deepEqual(h("over een half uur bellen"), ["taak", "Bellen", "2026-12-23 11:00"]);
  assert.deepEqual(h("vanavond vuilnis buiten"), ["taak", "Vuilnis buiten", "2026-12-23 19:00"]);
  assert.deepEqual(h("vanochtend plan maken"), ["taak", "Plan maken", null]);
});

test("gewone woorden en getallen blijven in de titel staan", () => {
  for (const zin of ["Zo snel mogelijk bellen", "3 broden en 2 liter melk", "Do it yourself boek", "Cadeau van 12.50 euro", "Boek over een hond", "Goedemorgen kaart sturen", "Versie 1.72 bekijken", "Bel 06-12345678", "31-2 uitzoeken", "iPhone opladen", "Halve kip", "Een uur wandelen", "Twee maandagen vrij vragen"])
    assert.deepEqual(kort(zin), ["taak", zin, null], zin);
});

test("zelf zeggen wat het is, en een lege zin", () => {
  assert.deepEqual(kort("taak: morgen 15 uur bellen"), ["taak", "Bellen", "2026-12-24 15:00"]);
  assert.deepEqual(kort("afspraak: morgen vrij"), ["afspraak", "Vrij", "2026-12-24"]);
  assert.equal(lees("morgen 15 uur", nu).titel, ""); assert.equal(lees("", nu).titel, "");
});

test("over de jaargrens en de zomertijd heen", () => {
  assert.deepEqual(kort("morgen 9 uur nieuwjaarsduik", new Date(2026, 11, 31, 12)), ["afspraak", "Nieuwjaarsduik", "2027-01-01 09:00"]);
  assert.deepEqual(kort("morgen 9 uur ontbijt", new Date(2027, 2, 27, 12)), ["afspraak", "Ontbijt", "2027-03-28 09:00"]);
  assert.deepEqual(kort("over een maand controle", new Date(2027, 0, 31, 12)), ["taak", "Controle", "2027-02-28"]);
});
