import { test } from "node:test";
import assert from "node:assert/strict";
const { controleerGeld } = await import("../web/shared/geldcontrole.js" as string);
const { herstelmetingen } = await import("../web/shared/herstelmetingen.js" as string);
const { leesJira, cijfers } = await import("../web/shared/serviceuren.js" as string);

test("gelijke nummers tellen alleen bij dezelfde leverancier, munt en prijs", () => {
  const i = { leverancier: "Firma Één", nummer: "FA 03", valuta: "EUR", incl: 1000, betalen: "zelf", vervalt: "2026-04-04" };
  const reeks = [i, { ...i, betaald: "2026-04-02" }, { ...i, incl: 2000, betalen: "vanzelf" }, { ...i, valuta: "GBP", vervalt: "2026-04-05" }];
  const papieren = [{ afzender: "firma een" }, { afzender: "firma een", vervangen: true }, { afzender: "Firma 2" }];
  const r = controleerGeld(reeks, [{ naam: "Firma Één" }], papieren, "2026-04-05");
  assert.deepEqual(r.laat, [i]); assert.deepEqual(r.dubbel, [reeks.slice(0, 2)]); assert.deepEqual(r.kosten[0].documenten, [papieren[0]]);
});

test("lege opslag en oefeningen blijven apart, ontbrekende metingen tellen niet mee", () => {
  const p = { naam: "Opslag", land: "NL", duur: 200, tot: 600, ok: true };
  const [hier, elders] = herstelmetingen([{ at: 1000, plekken: [p] }, { at: 1200, plekken: [{ ...p, ok: false }] }, { at: 1300, plekken: [{ ...p, leeg: true }] }, { at: 1500, oefening: { kosten: 15 }, plekken: [{ ...p, duur: null }] }]);
  assert.deepEqual([hier.goed, hier.mislukt, hier.leeg, hier.laatste], [1, 1, 1, 1300]);
  assert.deepEqual(hier.tijden, [200]); assert.deepEqual(hier.achterstand, [400]); assert.deepEqual(elders.tijden, []); assert.deepEqual(elders.kosten, [15]);
});

test("Jira gebruikt de lokale werkdag en verstuurt geen opmerkingen of persoonsgegevens", () => {
  const item = { id: 1, started: "2026-10-02T00:01:00+0200", timeSpentSeconds: 1800, comment: "persoonlijk", author: { name: "naam" } };
  const issue = { key: "SUP-1", fields: { worklog: { worklogs: [item], total: 1 } } };
  assert.deepEqual(leesJira({ issues: [issue] }), [{ id: "1", dag: "2026-10-02", minuten: 30, tekst: "Jira · SUP-1" }]);
  assert.throws(() => leesJira({ worklogs: [item], total: 2 }));
  assert.throws(() => leesJira([{ ...item, timeSpentSeconds: 0 }]));
  const uur = { minuten: 60, tarief: 7500, bedrag: 7500, declarabel: true };
  const vast = { soort: "maand", bedrag: 8000, begin: "2026-01-01" };
  assert.deepEqual(cijfers([uur, { ...uur, afspraak: "1" }], [vast, { ...vast, eind: "2026-05-01" }], "2026-06-01", "2026-06-30"), { minuten: 120, inbegrepen: 60, los: 60, vast: 8000, variabel: 7500, zonderTarief: 0 });
});
