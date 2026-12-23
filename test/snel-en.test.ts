import test from "node:test";
import assert from "node:assert/strict";
// @ts-expect-error gewone browsercode zonder types
const { leesEngels } = await import("../web/features/snel-en.js");

const nu = new Date(2026, 11, 23, 10, 0); // woensdag 23 december 2026, 10.00
const op = (d: number, u: number, m = 0, maand = 11, jaar = 2026) => new Date(jaar, maand, d, u, m).getTime();
const r = (zin: string) => leesEngels(zin, nu);

test("Engels: afspraken met een tijd", () => {
  for (const [zin, titel, start, eind] of [
    ["Tomorrow 3 pm dentist", "Dentist", op(24, 15), op(24, 16)],
    ["dentist tomorrow at 9:30 am", "Dentist", op(24, 9, 30), op(24, 10, 30)],
    ["Lunch with Sam on Friday from 12 to 1:30 pm", "Lunch with Sam", op(25, 12), op(25, 13, 30)],
    ["Meeting 3-5 pm", "Meeting", op(23, 15), op(23, 17)],
    ["Call mum at half past seven tonight", "Call mum", op(23, 19, 30), op(23, 20, 30)],
    ["quarter to 4 pick up kids", "Pick up kids", op(23, 15, 45), op(23, 16, 45)],
    ["Yoga 5 January at 18:00 for 2 hours", "Yoga", op(5, 18, 0, 0, 2027), op(5, 20, 0, 0, 2027)],
    ["Dinner Dec 31st 8pm", "Dinner", op(31, 20), op(31, 21)],
    ["Noon walk", "Walk", op(23, 12), op(23, 13)],
  ] as const) {
    const p = r(zin);
    assert.deepEqual([p.soort, p.titel, new Date(p.start).toString(), new Date(p.eind).toString()], ["afspraak", titel, new Date(start).toString(), new Date(eind).toString()], zin);
  }
});

test("Engels: taken, herhalen en herinneren", () => {
  assert.deepEqual([r("Bins out Friday").soort, r("Bins out Friday").datum], ["taak", "2026-12-25"]);
  assert.deepEqual([r("every Monday bins").herhaal, r("every Monday bins").datum, r("every Monday bins").titel], ["week", "2026-12-28", "Bins"]);
  assert.equal(r("every weekday stretch").herhaal, "werkdag");
  const p = r("Remind me to call the bank in 2 hours");
  assert.deepEqual([p.soort, p.titel, p.herinnering], ["taak", "Call the bank", op(23, 12)]);
  assert.equal(r("Pay invoice 12/25").datum, "2026-12-25");
  assert.equal(r("Pay invoice 5/1").datum, "2027-01-05");
});

test("Engels: wat geen datum is, blijft staan", () => {
  for (const zin of ["Buy 3 apples", "Watch the sun rise", "Read chapter 4.2", "May the best win"]) assert.deepEqual([r(zin).titel, r(zin).datum, r(zin).start], [zin, null, null], zin);
});
