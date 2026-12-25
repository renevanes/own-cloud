import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
// Alle gegevens zijn verzonnen. Gevallen uit René Tools (IdVeldenTest).
const V = await import(pathToFileURL(`${process.cwd()}/web/kluis/idkopie/velden.js`).href);
const w = (tekst: string, x: number, y: number, b: number) => ({ tekst, x0: x, y0: y, x1: x + b, y1: y + 0.04 }), r = (...woorden: any[]) => ({ woorden }), van = (l: any[], s: string) => l.filter((v) => v.soort === s);
test("regels van de strook en documentnummers herkennen", () => {
  for (const s of ["P<NLDDE<BRUIJN<<WILLEKE<LISELOTTE<<<<<<<<<<<", "I«NLDSPECI20142««««««««««««««"]) assert.ok(V.strookRegel(s)); for (const s of ["Koninkrijk der Nederlanden", "DE BRUIJN WILLEKE LISELOTTE 10 MAA 1965"]) assert.ok(!V.strookRegel(s));
  assert.ok(V.isNummer("SPECI2014") && V.isNummer("1234567890")); for (const s of ["NEDERLAND", "ROTTERDAM", "12345678"]) assert.ok(!V.isNummer(s));
});
test("paspoort: strook, BSN en documentnummer, elk één keer en ruim afgedekt", () => {
  const p = [r(w("PASPOORT", 0.05, 0.03, 0.2), w("SPECI2014", 0.75, 0.03, 0.2)), r(w("De", 0.36, 0.2, 0.04), w("Bruijn", 0.41, 0.2, 0.12)), r(w("Persoonsnummer", 0.36, 0.55, 0.25)), r(w("111222333", 0.36, 0.6, 0.18)), r(w("P<NLDDE<BRUIJN<<WILLEKE<LISELOTTE<<<<<<<<<<<", 0.03, 0.82, 0.94)), r(w("SPECI20142NLD6503101F2403096999999990<<<<<84", 0.03, 0.9, 0.94))], v = V.voorstellen(p, 1.42);
  const [s] = van(v, "strook"), [b] = van(v, "bsn"); assert.equal(v.length, 3); assert.ok(s.x === 0 && s.b === 1 && s.y < 0.82 && s.y > 0.7 && Math.abs(s.y + s.h - 1) < 1e-9); assert.ok(b.x < 0.36 && b.x + b.b > 0.54 && b.y < 0.6 && b.y + b.h > 0.64); assert.equal(van(v, "documentnummer").length, 1); assert.equal(V.soortVan(p), "paspoort");
  const half = V.voorstellen([r(w("SPECI20142NLD6503101F2403096999999990<<<<<84", 0.03, 0.9, 0.94))], 1.42)[0]; assert.ok(half.y <= 0.84, "ook de regel erboven weg");
});
test("achterkant van een kaart: BSN met leesfout achter het opschrift en BSN in stukjes; gewone tekst geeft niets", () => {
  const k = [r(w("Burgerservicenummer", 0.05, 0.05, 0.3), w("11122233B", 0.4, 0.05, 0.18)), r(w("1112", 0.05, 0.2, 0.08), w("22", 0.14, 0.2, 0.04), w("333", 0.19, 0.2, 0.06)), r(w("I<NLDSPECI20142<<<<<<<<<<<<<<<", 0.03, 0.62, 0.94))], v = V.voorstellen(k, 1.58, { vlak: [0.03, 0.62, 0.97, 0.86], vorm: "TD1" });
  assert.equal(van(v, "bsn").length, 2); assert.ok(van(v, "strook")[0].y < 0.62); assert.equal(V.pasfoto("idkaart", 1.58, { vlak: [0, 0.6, 1, 0.9], vorm: "TD1" }), null);
  assert.deepEqual(V.voorstellen([r(w("KONINKRIJK", 0.1, 0.1, 0.3), w("NEDERLAND", 0.5, 0.1, 0.3)), r(w("10", 0.1, 0.3, 0.04), w("03", 0.15, 0.3, 0.04), w("1965", 0.2, 0.3, 0.08), w("123456789", 0.5, 0.3, 0.2))], 1.5), []);
  assert.equal(V.voorstellen([r(w("BSN:111222333", 0.1, 0.1, 0.3))], 1.5).length, 1); const rand = V.voorstellen([r(w("111222333", 0.9, 0.97, 0.1))], 1.5)[0]; assert.ok(rand.x + rand.b <= 1 + 1e-9 && rand.y + rand.h <= 1 + 1e-9);
});
test("pasfoto geschat: op een opengeklapt paspoort in de onderste helft, en nooit over de strook", () => {
  const f = V.pasfoto("paspoort", 0.71, { vlak: [0.05, 0.9, 0.95, 0.97], vorm: "TD3" }); assert.ok(f.y > 0.5 && f.y + f.h <= 0.9 && f.x + f.b < 0.4 && f.geschat);
});
