import { test } from "node:test";
import assert from "node:assert/strict";
// @ts-ignore — gewone JavaScript uit de webapp
import { controleer, Fout, kolomNaam, kolomNr, naarBestand, naarScherm, Onbekend, reken, schuif, vanDatum } from "../web/shared/formules.js";

const blad: Record<string, unknown> = { A1: 1, A2: 2.5, A3: "appel", A4: true, B1: 10, B2: 20, B3: "Appeltaart", C1: new Fout("#N/A") };
const haal = (_b: unknown, r: number, k: number) => blad[kolomNaam(k) + (r + 1)] ?? null;
const uit = (f: string) => { const v = reken(f, haal, Date.UTC(2026, 11, 24, 12)); return v instanceof Fout ? v.code : v; };

test("formules rekenen zoals Excel", () => {
  for (const [f, v] of Object.entries({
    "1+2*3": 7, "(1+2)*3": 9, "-2^2": 4, "2^3^2": 64, "10%": 0.1, "0.1+0.2": 0.3, "SUM(A1:B2)": 33.5, "SUM(A1:A4,5)": 8.5, "AVERAGE(B1:B3)": 15, "AVERAGE(D1:D3)": "#DIV/0!", "COUNT(A1:B3)": 4, "COUNTA(A1:B3)": 6, "COUNTBLANK(A1:A6)": 2,
    "IF(A1>0,\"ja\",\"nee\")": "ja", "IF(A1>5,1)": false, "IFERROR(1/0,\"-\")": "-", "1/0": "#DIV/0!", "A3+1": "#VALUE!", "C1+1": "#N/A", "SUM(C1)": "#N/A", "D9": 0, "D9=0": true, "D9=\"\"": true, "\"a\"&A2&\"\"\"\"": "a2.5\"", "A3=\"APPEL\"": true, "\"b\">\"a\"": true, "\"a\">9": true,
    "ROUND(2.5,0)": 3, "ROUND(-2.5,0)": -3, "ROUND(1.005,2)": 1.01, "ROUNDDOWN(-1.99,1)": -1.9, "ROUNDUP(1.01,1)": 1.1, "ROUND(1234,-2)": 1200, "MOD(-3,2)": 1, "INT(-1.5)": -2, "MEDIAN(1,3,2,4)": 2.5,
    "COUNTIF(B1:B3,\">10\")": 1, "COUNTIF(A1:B3,\"app*\")": 2, "SUMIF(A1:A2,\"<2\",B1:B2)": 10, "AND(A1,TRUE)": true, "OR(FALSE,0)": false, "NOT(1)": false, "VLOOKUP(\"appel\",A1:B3,2,FALSE)": "Appeltaart", "VLOOKUP(2,A1:B2,2)": 10, "VLOOKUP(9,A1:B3,2,FALSE)": "#N/A",
    "LEFT(A3,2)&RIGHT(A3)&MID(A3,2,3)": "aplppe", "LEN(A3)": 5, "YEAR(DATE(2026,14,1))": 2027, "DATE(2026,12,24)": 46380, "MAX(A1:B3)": 20, "MIN(D1:D2)": 0, "'Blad 1'!A1+Blad2!$A$2": 3.5,
  })) assert.equal(uit(f), v, f);
  assert.equal(vanDatum(Date.UTC(2026, 11, 24)), 46380);
});

test("wat we niet kennen rekenen we niet uit, en kapotte formules houden we tegen", () => {
  for (const f of ["XLOOKUP(1,A1:A2,B1:B2)", "SUM(A:A)", "Btw*2", "SUM(", "1+", "A1 A2", "{1,2}"]) assert.throws(() => uit(f), Onbekend, f);
  for (const f of ["SUM(", "1+*", "A1)", "GEKKE(1)", "IF(1,GEKKE(2),3)"]) assert.throws(() => controleer(f), Onbekend, f);
  controleer("IF(A1>0,SUM(A1:B2),\"x\")");
});

test("op het scherm Nederlands, in het bestand Engels", () => {
  const nl = "ALS(A1>0,5;SOM(B1:B2;1,5);\"a;b,c\")", en = "IF(A1>0.5,SUM(B1:B2,1.5),\"a;b,c\")";
  assert.equal(naarBestand(nl), en); assert.equal(naarScherm(en), nl); assert.equal(naarBestand("som(a1:b2)*WAAR"), "SUM(A1:B2)*TRUE"); assert.equal(naarBestand("SUM(A1,B1)", false), "SUM(A1,B1)");
  assert.equal(schuif("A1+$B$2+C$3*LOG10(D4)+\"A1\"", 2, 1), "B3+$B$2+D$3*LOG10(E6)+\"A1\""); assert.equal(schuif("A1", -1, 0), "#REF!");
  for (const n of [0, 25, 26, 701, 702, 16383]) assert.equal(kolomNr(kolomNaam(n)), n);
});
