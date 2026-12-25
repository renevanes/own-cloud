import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";

// Echte bestanden, gemaakt met LibreOffice: overal staat dezelfde inhoud in.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "leesdoc-"));
process.env.DATA_DIR = dir;
process.env.CLUSTER_SECRET = "leesdoc-geheim";
const { leesDocument, platteTekst, LEESBAAR } = await import(new URL("../web/shared/leesdoc.js", import.meta.url).href);
const { documentTekst } = await import("../src/documenttekst.js");
const bestand = (naam: string) => zlib.gunzipSync(fs.readFileSync(new URL(`fixtures/leesdoc/${naam}.gz`, import.meta.url)));
const lees = async (naam: string) => (await leesDocument(bestand(naam), naam)).blokken as any[];
const plat = (stukken: any[]) => stukken.map((x) => x.t).join("");

test("oud Word, rtf en OpenDocument: alinea's, opmaak en tabel", async () => {
  for (const naam of ["bron.doc", "bron.rtf", "bron.odt"]) {
    const blokken = await lees(naam), teksten = blokken.filter((b) => b.stukken).map((b) => plat(b.stukken));
    assert.equal(teksten[0], "Jaarverslag", naam); assert.ok(teksten.includes("Gewone tekst met vet en schuin, café €5 en Łódź."), naam);
    assert.ok(teksten.includes("Slot <img src=x onerror=alert(1)>"), naam);
    assert.deepEqual(blokken.find((b) => b.soort === "tabel").rijen.map((r: any[]) => r.map(plat)), [["Naam", "Bedrag"], ["Jansen", "12"]], naam);
  }
  const odt = await lees("bron.odt");
  assert.deepEqual([odt[0].soort, odt[0].niveau, odt[2].soort], ["kop", 1, "punt"]);
  assert.equal(odt[1].stukken.find((x: any) => x.b).t, "vet"); assert.equal(odt.flatMap((b) => b.stukken ?? []).find((x: any) => x.link).link, "https://voorbeeld.nl/");
});

test("oud Excel en OpenDocument-rekenblad", async () => {
  for (const naam of ["blad.xls", "blad.ods"]) assert.deepEqual((await lees(naam)).find((b) => b.soort === "tabel").rijen.map((r: any[]) => r.map(plat)), [["Naam", "Bedrag", "Op"], ["Jansen", "12,5", "ja"], ["Café Łódź", "-3", "nee"]], naam);
});

test("presentaties: per dia, ook losse tekstvakken", async () => {
  for (const naam of ["pres.ppt", "pres.pptx", "pres.odp"]) {
    const blokken = await lees(naam); assert.deepEqual(blokken.map((b) => b.soort === "sectie"), [true, false, false, true, false], naam);
    assert.deepEqual(blokken.filter((b) => b.soort !== "sectie").map((b) => plat(b.stukken)), ["Welkom allemaal", "Los vak met café", "Tot slot"], naam);
  }
});

test("kapotte bestanden geven een gewone foutmelding en lopen niet vast", async () => {
  for (const naam of ["bron.doc", "blad.xls", "pres.ppt", "bron.odt", "bron.rtf"]) {
    const heel = bestand(naam); let zaad = 7; const kans = () => (zaad = (zaad * 1103515245 + 12345) & 0x7fffffff);
    for (let keer = 0; keer < 25; keer++) {
      const b = Buffer.from(keer % 5 ? heel : heel.subarray(0, kans() % heel.length)); for (let i = 0; i < 40 && b.length; i++) b[kans() % b.length] = kans() & 255;
      try { await leesDocument(b, naam); } catch (e: any) { assert.ok(e instanceof Error && !(e instanceof RangeError) && !(e instanceof TypeError), `${naam}: ${e?.stack}`); }
    }
  }
  await assert.rejects(leesDocument(Buffer.from("zomaar"), "x.doc"), /beschadigd/);
  assert.ok(LEESBAAR.test("Brief.DOC") && !LEESBAAR.test("brief.docx") && !LEESBAAR.test("foto.jpg"));
});

test("de tekst van oude soorten is te doorzoeken", async () => {
  for (const [naam, woord] of [["bron.doc", "Jaarverslag"], ["bron.rtf", "café"], ["blad.xls", "Jansen"], ["pres.ppt", "Los vak"]]) {
    const file = path.join(dir, naam); fs.writeFileSync(file, bestand(naam)); const tekst = await documentTekst(file, naam); assert.ok(tekst.includes(woord), `${naam}: ${tekst}`);
  }
  assert.ok(platteTekst({ blokken: await lees("blad.ods") }).includes("Jansen 12,5 ja"));
});
