import assert from "node:assert/strict";
import { test } from "node:test";
import { reeks, sleutel, valtOp, weken } from "../web/kluis/gezond/regels.js";
import { csv, maandbak } from "../web/kluis/gezond/maand.js";

test("check-in: dagen, maanddag 31 en de reeks", () => {
  const werk = { id: "w", dagen: [1, 2, 3, 4, 5], maanddag: 0 }, maand = { id: "m", dagen: [], maanddag: 31 };
  assert.ok(valtOp(werk, "2026-12-25")); assert.ok(!valtOp(werk, "2026-12-26")); assert.ok(valtOp(maand, "2026-02-28")); assert.ok(!valtOp(maand, "2026-01-30"));
  assert.equal(sleutel(maand, "2026-02-28"), "2026-02|m");
  const a = Object.fromEntries(["2026-12-25", "2026-12-24", "2026-12-23", "2026-12-21"].map((d) => [`${d}|w`, { v: 1 }]));
  assert.equal(reeks(werk, a, "2026-12-28"), 3); // maandag nog open, het weekend telt niet
  assert.equal(reeks(werk, {}, "2026-12-28"), 0);
  assert.deepEqual(weken("2026-02").map((w: any) => w.length), [7, 7, 7, 7, 7]); assert.equal(weken("2026-12")[0][1], "2026-12-01");
});
test("metingen staan per maand in één item, ook als twee toestellen er elk een maakten", async () => {
  let items: any[] = [], nr = 0; const k = { items: () => items, schrijf: async (oud: any, inhoud: any) => { const i = { ...inhoud, id: oud?.id ?? `i${++nr}`, versie: (oud?.versie ?? 0) + 1, delen: 0, weg: null }; items = [...items.filter((x) => x.id !== i.id), i]; return i; } }, b = maandbak(k, "checkin", "Check-in");
  await b.zet({ "2026-11-30": { v: 1 }, "2026-12-01": { v: 2 }, "2026-12-02": { v: 3 } }); assert.equal(items.length, 2);
  items.push({ ...items.find((i) => i.maand === "2026-12"), id: "ander", dingen: { "2026-12-01": { v: 9 }, "2026-12-05": { v: 5 } } });
  await b.zet({ "2026-12-01": null }); assert.deepEqual(Object.keys(b.alles()).sort(), ["2026-11-30", "2026-12-02", "2026-12-05"]);
  assert.equal(await csv([["Notitie", 1.5], ["=1+1", 'a;"b"']]).text(), "Notitie;1,5\r\n'=1+1;\"a;\"\"b\"\"\"\r\n");
});
