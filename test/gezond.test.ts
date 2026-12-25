import assert from "node:assert/strict";
import { test } from "node:test";
import { KOP, maakOor, naarMu, wavMu } from "../web/kluis/gezond/oor.js";
import { leesMyAir, nacht, reeks, sleutel, valtOp, weken } from "../web/kluis/gezond/regels.js";
import { csv, maandbak } from "../web/kluis/gezond/maand.js";

const HZ = 16_000;
/** Ruis met daarin stukken toon die als spraak tellen: [begin, duur] in seconden. */
function geluid(sec: number, praten: [number, number][], ruis = 0.001) {
  let zaad = 1; const uit = new Float32Array(sec * HZ);
  for (let i = 0; i < uit.length; i++) { zaad = (zaad * 16807) % 2147483647; const t = i / HZ; uit[i] = (zaad / 2147483647 - 0.5) * ruis + (praten.some(([b, d]) => t >= b && t < b + d) ? 0.1 * Math.sin(2 * Math.PI * 800 * t) : 0); }
  return uit;
}
function luister(s: Float32Array, gevoelig = 2) { const uit: any[] = [], o = maakOor({ hz: HZ, gevoelig, stukje: (x: any) => uit.push(x) }); for (let i = 0; i < s.length; i += 2048) o.hoor(s.subarray(i, i + 2048)); o.stop(); return uit; }

test("slaappraat: praten wordt een stukje met voorloop, een ventilator niet", () => {
  const s = luister(geluid(30, [[10, 2], [20, 1]])); assert.equal(s.length, 2);
  assert.ok(Math.abs(s[0].begin - 8000) < 300, String(s[0].begin)); assert.ok(s[0].duur > 5000 && s[0].duur < 6800, String(s[0].duur));
  assert.equal(luister(geluid(30, [], 0.2)).length, 0); assert.equal(luister(geluid(20, [[10, 0.05]])).length, 0); // een tik
});
test("slaappraat: een heel lang geluid wordt geknipt, en het bestand is een geldige wav", () => {
  // Constant geluid wordt na acht seconden vanzelf de nieuwe stilte; praten met pauzes niet.
  const praat: [number, number][] = Array.from({ length: 120 }, (_, i) => [5 + i, 0.6]); const s = luister(geluid(130, praat)); assert.ok(s.length >= 2); for (const x of s) assert.ok(x.duur <= 60_000);
  const w = wavMu([naarMu(Float32Array.from([0, 1, -1])), naarMu(Float32Array.from([0.5]))], HZ), v = new DataView(w.buffer);
  assert.equal(v.getUint16(20, true), 7); assert.equal(v.getUint32(54, true), 4); assert.equal(w.length, KOP + 4); assert.deepEqual([...w.subarray(KOP, KOP + 3)], [0xff, 0x80, 0x00]);
});
test("check-in: dagen, maanddag 31 en de reeks", () => {
  const werk = { id: "w", dagen: [1, 2, 3, 4, 5], maanddag: 0 }, maand = { id: "m", dagen: [], maanddag: 31 };
  assert.ok(valtOp(werk, "2026-12-25")); assert.ok(!valtOp(werk, "2026-12-26")); assert.ok(valtOp(maand, "2026-02-28")); assert.ok(!valtOp(maand, "2026-01-30"));
  assert.equal(sleutel(maand, "2026-02-28"), "2026-02|m");
  const a = Object.fromEntries(["2026-12-25", "2026-12-24", "2026-12-23", "2026-12-21"].map((d) => [`${d}|w`, { v: 1 }]));
  assert.equal(reeks(werk, a, "2026-12-28"), 3); // maandag nog open, het weekend telt niet
  assert.equal(reeks(werk, {}, "2026-12-28"), 0);
  assert.deepEqual(weken("2026-02").map((w: any) => w.length), [7, 7, 7, 7, 7]); assert.equal(weken("2026-12")[0][1], "2026-12-01");
});
test("cpap: export van myAir, met puntkomma's, komma's en gewiste regels", () => {
  const kop = "SESSION_DATE;GEBRUIKSUREN;SLAAPSCORE;LEAK_SCORE;LEAK_95_PERCENTILE;AHI;MASK_SESSION_COUNT;RECORD_DELETE_IND";
  assert.deepEqual(leesMyAir(`\ufeff${kop}\r\n2026-12-01;7,5;92;20;3,456;1,2;2;N\r\n2026-12-02;0;;;;;;N\r\n2026-12-03;8;90;20;1;1;1;Y\r\n`), { "2026-12-01": { usage: 450, score: 92, seal: 20, leak95: 3.46, ahi: 1.2, sessions: 2 }, "2026-12-02": { usage: 0 } });
  assert.deepEqual(leesMyAir('session_date,usage_hours,ahi\n2026-12-01,"6.25",0.4'), { "2026-12-01": { usage: 375, ahi: 0.4 } });
  assert.equal(leesMyAir("naam;datum\nx;y"), null); assert.equal(nacht({ usage: -1, mask: "N20" }), null);
});
test("metingen staan per maand in één item, ook als twee toestellen er elk een maakten", async () => {
  let items: any[] = [], nr = 0; const k = { items: () => items, schrijf: async (oud: any, inhoud: any) => { const i = { ...inhoud, id: oud?.id ?? `i${++nr}`, versie: (oud?.versie ?? 0) + 1, delen: 0, weg: null }; items = [...items.filter((x) => x.id !== i.id), i]; return i; } }, b = maandbak(k, "cpap", "CPAP");
  await b.zet({ "2026-11-30": { usage: 1 }, "2026-12-01": { usage: 2 }, "2026-12-02": { usage: 3 } }); assert.equal(items.length, 2);
  items.push({ ...items.find((i) => i.maand === "2026-12"), id: "ander", dingen: { "2026-12-01": { usage: 9 }, "2026-12-05": { usage: 5 } } });
  await b.zet({ "2026-12-01": null }); assert.deepEqual(Object.keys(b.alles()).sort(), ["2026-11-30", "2026-12-02", "2026-12-05"]);
  assert.equal(await csv([["Notitie", 1.5], ["=1+1", 'a;"b"']]).text(), "Notitie;1,5\r\n'=1+1;\"a;\"\"b\"\"\"\r\n");
});
