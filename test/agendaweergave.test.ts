/** De weergaven van de agenda: welke dagen je ziet, waar een pijl je brengt en wat er bij wisselen in beeld blijft. */
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.TZ = "Europe/Amsterdam";
const { WEERGAVEN, periodeVan, titelVan, verder, wissel } = await import("../web/shared/agendaweergave.js" as string);
const { lijstHtml } = await import("../web/features/agendalijst.js" as string);
const d = (j: number, m: number, dag: number) => new Date(j, m - 1, dag), dag = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
const zondag = { selected: new Date(2026, 11, 27, 15, 30), month: d(2026, 12, 1) }, per = (soort: string, stand: object = zondag, week = 1) => { const p = periodeVan(soort, stand, week); return [dag(p.start), p.dagen]; };

test("welke dagen erop staan, met de week vanaf maandag of zondag", () => {
  assert.deepEqual(["dag", "drie", "werkweek", "week", "maand", "jaar", "lijst"].map((s) => per(s)), [["2026-12-27", 1], ["2026-12-27", 3], ["2026-12-21", 5], ["2026-12-21", 7], ["2026-11-30", 35], ["2026-01-01", 365], ["2026-12-27", 14]]);
  assert.deepEqual([per("werkweek", zondag, 0), per("week", zondag, 0)], [["2026-12-28", 5], ["2026-12-27", 7]], "begint de week op zondag, dan is de werkweek de maandag erna");
  assert.deepEqual([per("maand", { ...zondag, month: d(2026, 8, 1) }), per("jaar", { ...zondag, month: d(2028, 5, 1) })], [["2026-07-27", 42], ["2028-01-01", 366]]);
});

test("een pijl bladert precies zo ver als je ziet, ook over de zomertijd en het jaar heen", () => {
  const na = (soort: string, n: number, stand: object = zondag) => { const s = verder(soort, stand, n); return soort === "maand" || soort === "jaar" ? dag(s.month) : dag(s.selected); };
  assert.deepEqual(Object.keys(WEERGAVEN).map((s) => na(s, 1)), ["2026-12-28", "2026-12-30", "2027-01-03", "2027-01-03", "2027-01-01", "2027-12-01", "2027-01-10"]);
  assert.equal(na("dag", 1, { selected: d(2027, 3, 28), month: d(2027, 3, 1) }), "2027-03-29"); assert.equal(na("maand", -1, { ...zondag, month: d(2027, 1, 1) }), "2026-12-01");
});

test("wisselen van weergave houdt in beeld wat je bekeek", () => {
  const nu = d(2026, 12, 27), w = (van: string, naar: string, selected: Date, month: Date) => { const s = wissel(van, naar, { selected, month }, nu); return [dag(s.selected), dag(s.month)]; };
  assert.deepEqual(w("maand", "week", d(2026, 12, 3), d(2026, 12, 1)), ["2026-12-03", "2026-12-01"], "de gekozen dag");
  assert.deepEqual(w("maand", "week", d(2026, 12, 3), d(2027, 3, 1)), ["2027-03-01", "2027-03-01"], "naar maart gebladerd: dan maart, niet terug naar december");
  assert.deepEqual(w("maand", "dag", d(2026, 11, 3), d(2026, 12, 1)), ["2026-12-27", "2026-12-01"], "deze maand: vandaag");
  assert.deepEqual(w("week", "maand", d(2027, 2, 9), d(2026, 12, 1)), ["2027-02-09", "2027-02-01"]); assert.deepEqual(w("maand", "jaar", d(2026, 12, 3), d(2027, 3, 1))[1], "2027-03-01");
  assert.deepEqual(w("jaar", "maand", d(2026, 12, 3), d(2027, 12, 1))[1], "2027-12-01");
});

test("wat erboven staat", () => {
  const nu = d(2026, 12, 27), t = (soort: string, smal: boolean, stand: any = zondag) => titelVan(soort, { ...periodeVan(soort, stand, 1), month: stand.month }, smal, nu);
  assert.match(t("dag", true), /^zo 27 dec\.?$/); assert.equal(t("dag", false), "zondag 27 december"); assert.match(t("drie", true), /^27 – 29 dec\.?$/); assert.match(t("lijst", true), /^27 dec\.? – 9 jan\.?$/);
  assert.equal(t("maand", true), "december"); assert.equal(t("maand", false), "december 2026"); assert.equal(t("maand", true, { ...zondag, month: d(2027, 1, 1) }), "januari 2027"); assert.equal(t("jaar", true), "2026");
});

test("in de lijst staat het weeknummer bij de eerste dag van elke week, ook als die week later begint", () => {
  const start = d(2026, 12, 26), om = (n: number) => ({ start: new Date(2026, 11, n, 10).getTime(), eind: new Date(2026, 11, n, 11).getTime() }), events = [26, 27, 30, 31].map(om);
  const maak = (week: number | null) => lijstHtml({ start, events, bounds: (e: any) => [e.start, e.eind], tasks: [], dag, afspraak: () => "<i></i>", taak: () => "", week }) as string;
  assert.deepEqual([...maak(1).matchAll(/Week (\d+)/g)].map((m) => m[1]), ["52", "53"]); assert.ok(maak(1).indexOf("Week 53") > maak(1).indexOf("30 december"));
  assert.ok(maak(0).indexOf("Week 53") < maak(0).indexOf("30 december"), "begint de week op zondag, dan hoort zondag 27 december al bij week 53"); assert.doesNotMatch(maak(null), /Week/);
});
