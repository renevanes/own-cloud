/** Een oude herhaling: we beginnen niet bij de eerste keer, maar vlak voor de gevraagde maand. Dat moet precies dezelfde dagen geven. */
import assert from "node:assert/strict";
import test from "node:test";
import { expand, type EventRow } from "../src/calendar/recurrence.js";

const DAG = 864e5;
const reeks = (rrule: string, start: number, extra: Partial<EventRow> = {}): EventRow => ({ id: 1, uid: "r", calendar_id: 1, title: "Reeks", description: null, location: null, start, end: start + 36e5, all_day: 0, tz: "Europe/Amsterdam", rrule, exdates: "[]", reminder_min: null, ...extra });

test("een maand jaren later is hetzelfde als alles vanaf het begin uitrekenen", () => {
  const start = Date.UTC(2017, 2, 8, 8, 30); let keren = 0;
  for (const rrule of ["FREQ=DAILY", "FREQ=DAILY;INTERVAL=3", "FREQ=DAILY;BYDAY=MO,WE,FR", "FREQ=WEEKLY", "FREQ=WEEKLY;INTERVAL=2;BYDAY=MO,TH", "FREQ=WEEKLY;INTERVAL=3;WKST=SU;BYDAY=SU,SA", "FREQ=WEEKLY;BYMONTH=3,10",
    "FREQ=DAILY;COUNT=3400", "FREQ=WEEKLY;UNTIL=20261018T220000Z", "FREQ=MONTHLY;BYDAY=-1FR", "FREQ=YEARLY"])
    for (const extra of [{}, { tz: "America/New_York" }, { all_day: 1, start: Date.UTC(2017, 2, 8), end: Date.UTC(2017, 2, 10) }]) {
      const ev = reeks(rrule, start, extra), alles = expand(ev, ev.start, Date.UTC(2027, 3, 10));
      // Rond het verzetten van de klok, een gewone maand, en een maand na het einde van de reeks.
      for (const [van, dagen] of [[Date.UTC(2026, 2, 20), 20], [Date.UTC(2026, 9, 10), 31], [Date.UTC(2027, 0, 5, 13), 42], [Date.UTC(2018, 5, 1), 1]]) {
        const tot = van + dagen * DAG, deel = expand(ev, van, tot); keren += deel.length;
        assert.deepEqual(deel, alles.filter((o) => o.occurrence_start < tot && o.occurrence_end > van), `${rrule} ${JSON.stringify(extra)} ${new Date(van).toISOString()}`);
      }
    }
  assert.ok(keren > 500);
});

test("dezelfde kloktijd in zomer en winter, ook op de dag dat de klok verzet wordt", () => {
  const uur = new Intl.DateTimeFormat("nl-NL", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit" });
  const keren = expand(reeks("FREQ=DAILY", Date.UTC(2015, 0, 1, 8)), Date.UTC(2026, 2, 27), Date.UTC(2026, 3, 1));
  assert.deepEqual(keren.map((o) => uur.format(o.occurrence_start)), Array(5).fill("09:00")); assert.deepEqual([keren[0], keren[2]].map((o) => new Date(o.occurrence_start).getUTCHours()), [8, 7]); // 29 maart: zomertijd
});

test("duizend oude reeksen zijn zo uitgerekend", () => {
  const t = performance.now(); for (let i = 0; i < 1000; i++) expand(reeks("FREQ=DAILY", Date.UTC(2010, 0, 1 + (i % 28), 8)), Date.UTC(2026, 5, 1), Date.UTC(2026, 6, 1));
  assert.ok(performance.now() - t < 5000, "vanaf het begin aflopen duurt meer dan tien keer zo lang");
});
