import { test } from "node:test";
import assert from "node:assert/strict";
// De kopjes tussen je mail: hoe langer geleden, hoe grover, en alleen waar het verandert.
const { kopjes } = await import("../web/features/mailkopjes.js" as string), { kopVan } = await import("../web/shared/dagkop.js" as string);
const nu = new Date(2026, 11, 24, 9, 30), op = (j: number, m: number, d: number, u = 12) => new Date(j, m - 1, d, u).getTime(), kop = (...a: [number, number, number, number?]) => kopVan(op(...a), 1, nu); // een donderdag, en de week begint op maandag

test("van vandaag tot jaren terug", () => {
  assert.deepEqual([kop(2026, 12, 24, 0), kop(2026, 12, 23, 23), kop(2026, 12, 21, 0), kop(2026, 12, 20, 23), kop(2026, 12, 14, 0), kop(2026, 12, 13, 23), kop(2026, 12, 1, 0)], ["Vandaag", "Gisteren", "Eerder deze week", "Vorige week", "Vorige week", "Eerder deze maand", "Eerder deze maand"]);
  assert.deepEqual([kop(2026, 11, 30), kop(2025, 12, 24)], ["November 2026", "December 2025"]); assert.equal(kopVan(op(2027, 1, 5), 1, nu), "Vandaag"); // een klok die voorloopt
  assert.equal(kopVan(op(2026, 11, 29), 1, new Date(2026, 11, 2)), "Vorige week"); // ook over de grens van de maand
  assert.equal(kopVan(op(2026, 12, 20), 0, nu), "Eerder deze week"); // de week begint op zondag
});
test("alleen boven het eerste bericht van een groep, ook als er meer bij geladen wordt", () => {
  const m = (date: number, returned = 0) => ({ date, returned }), vandaag = Date.now(), oud = op(2001, 5, 3);
  assert.deepEqual(kopjes([m(oud, 1), m(vandaag), m(vandaag), m(oud), m(oud)], 1), ["Weer terug", "Vandaag", "", "Mei 2001", ""]); assert.deepEqual(kopjes([m(oud), m(op(2001, 4, 1))], 1, m(oud)), ["", "April 2001"]); assert.deepEqual(kopjes([], 1), []);
});
