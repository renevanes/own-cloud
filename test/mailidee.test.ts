/** Een afspraak of taak uit een mail halen: alleen wat er echt staat, en nooit iets dat al voorbij is. */
import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error: gewone JavaScript van de webapp
import { eigenTekst, ideeen } from "../web/shared/mailidee.js";

const NU = new Date(2026, 11, 23, 9, 0), op = (m: number, d: number, u = 0, min = 0) => new Date(2027, m - 1, d, u, min).getTime();
type Idee = { soort: string; titel: string; datum: string | null; start: number | null; eind: number | null };
const lees = (tekst: string, onderwerp = "Offerte website", o: { mail?: Date; nu?: Date } = {}) => (ideeen({ tekst, onderwerp, naam: "Piet Jansen" }, o.mail ?? NU, o.nu ?? NU) as Idee[]).map((x) => [x.soort, x.titel, x.start ?? x.datum]);

test("een afspraak met een dag en een tijd", () => {
  assert.deepEqual(lees("Hoi Rene,\n\nZullen we donderdag 7 januari om 14.30 uur afspreken bij ons op kantoor?\n\nGroet, Piet", "Re: Offerte website"), [["afspraak", "Offerte website", op(1, 7, 14, 30)]]);
  assert.deepEqual(lees("De monteur komt op 8-1-2027 tussen 8 en 10 uur."), [["afspraak", "Offerte website", op(1, 8, 8)]]);
  assert.deepEqual(lees("Hi, let's meet on Thursday 7 January at 2:30 pm at the office."), [["afspraak", "Offerte website", op(1, 7, 14, 30)]]);
  assert.deepEqual(lees("Zie je donderdag 7 januari om 14.30 uur.", "Afspraak"), [["afspraak", "Piet Jansen", op(1, 7, 14, 30)]]);
});
test("een taak: een vraag, of iets met een uiterste dag", () => {
  assert.deepEqual(lees("Kun je me de cijfers van november sturen?"), [["taak", "Offerte website", null]]);
  assert.deepEqual(lees("Wil je de offerte uiterlijk vrijdag 8 januari terugsturen? Dan gaan we verder."), [["taak", "Offerte website", "2027-01-08"]]);
  assert.deepEqual(lees("Could you send me the signed contract?"), [["taak", "Offerte website", null]]);
  assert.equal(lees("Zullen we dinsdag 5 januari om 10 uur bellen? Kun je vooraf de stukken sturen?").length, 2);
});
test("'morgen' gaat over de dag van de mail, en wat voorbij is komt niet terug", () => {
  const mail = new Date(2026, 11, 21, 9, 0); assert.deepEqual(lees("Morgen om 15:00 uur bellen?", "Bellen", { mail }), []);
  assert.deepEqual(lees("Overmorgen om 15:00 uur bellen?", "Bellen", { mail }), [["afspraak", "Bellen", new Date(2026, 11, 23, 15).getTime()]]);
  assert.deepEqual(lees("Wil je dit uiterlijk vrijdag 18 december 2026 sturen?"), []);
});
test("geen voorstel bij een afzegging, openingstijden, een prijs of de mail eronder", () => {
  for (const t of ["De afspraak van donderdag 7 januari om 14.30 uur gaat niet door.", "Wij zijn maandag van 9 tot 17 uur bereikbaar.", "Het kost 15,30 euro per stuk.", "Bedankt voor je bericht, het is goed zo.", "Tot dan!\n\nOp 20 dec 2026 om 10:00 schreef Rene:\n> Zullen we donderdag 7 januari om 14.30 uur afspreken?", "Hoe gaat het met je?"]) assert.deepEqual(lees(t), [], t);
});
test("regels die alleen voor de breedte zijn afgebroken", () => { assert.equal(eigenTekst("Zullen we donderdag\n7 januari om 14.30 uur\nafspreken?\n\nGroet,\nPiet"), "Zullen we donderdag 7 januari om 14.30 uur afspreken?\n"); });
