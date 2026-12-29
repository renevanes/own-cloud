/** Zoeken wat zwart moet in een pdf (web/shared/zwartzoeken.js): herkennen, en de plek op de bladzijde, nagemeten met een echte pdf. */
import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { pathToFileURL } from "node:url";
const url = (p: string) => pathToFileURL(path.resolve(p)).href;
const { vind, namenIn, bladTekst, vlakken, naamZonder, isBsn, isIban, SOORTEN } = await import(url("web/shared/zwartzoeken.js"));
const { PDFDocument, StandardFonts, degrees } = await import(url("web/pdf/pdf-lib.min.mjs"));
const pdfjs = await import(url("web/pdf/pdf.min.mjs")); pdfjs.GlobalWorkerOptions.workerSrc = url("web/pdf/pdf.worker.min.mjs");
const wat = (tekst: string, soorten = SOORTEN.filter((s: string) => s !== "datum"), woorden: string[] = []) => vind(tekst, { soorten, woorden, namen: namenIn(tekst) }).map((h: any) => `${h.soort}: ${h.tekst}`);

test("nummers: alleen wat ook echt klopt", () => {
  assert.equal(isBsn("111222333"), true); assert.equal(isBsn("111222334"), false); assert.equal(isIban("NL91ABNA0417164300"), true); assert.equal(isIban("NL92ABNA0417164300"), false);
  assert.deepEqual(wat("BSN 111222333 en 1112.22.333, factuur 111222334, order 1112223330."), ["bsn: 111222333", "bsn: 1112.22.333"]);
  assert.deepEqual(wat("Op NL91 ABNA 0417 1643 00 ten name van de vereniging, of DE89370400440532013000."), ["iban: NL91 ABNA 0417 1643 00", "iban: DE89370400440532013000"]);
  assert.deepEqual(wat("Betaal NL91ABNA0417164301"), []);
});

test("mail, telefoon en adres", () => {
  assert.deepEqual(wat("Mail naar <jan.jansen@voorbeeld.nl>, of bel 06-12345678, (072) 123 45 67 of +31 6 1234 5678."), ["mail: jan.jansen@voorbeeld.nl", "telefoon: 06-12345678", "telefoon: (072) 123 45 67", "telefoon: +31 6 1234 5678"]);
  assert.deepEqual(wat("Zij woont op Lange Dorpsstraat 12a, 1234 AB Utrecht sinds 2019."), ["adres: Lange Dorpsstraat 12a, 1234 AB Utrecht"]);
  assert.deepEqual(wat("Het bedrag is 1.234,56 euro over 2025 en 2026. Bestelling 2024 en 1500 stuks."), []);
});

test("geboortedatums wel, andere datums alleen als je erom vraagt", () => {
  const t = "Geboortedatum: 3 maart 1980. Geboren te Hoorn op 03-03-1980. Getekend op 1 juni 2026.";
  assert.deepEqual(wat(t), ["geboren: 3 maart 1980", "geboren: 03-03-1980"]); assert.deepEqual(wat(t, ["datum"]), ["datum: 3 maart 1980", "datum: 03-03-1980", "datum: 1 juni 2026"]);
});

test("een naam achter een aanhef telt daarna overal", () => {
  const t = "Geachte mevrouw De Vries, Naam: Piet van der Berg. Later zegt De Vries dat Piet van der Berg er was. De vriesruimte is dicht.";
  assert.deepEqual(namenIn(t), ["De Vries", "Piet van der Berg"]);
  assert.deepEqual(wat(t), ["aanhef: De Vries", "aanhef: Piet van der Berg", "aanhef: De Vries", "aanhef: Piet van der Berg"]);
});

test("eigen woorden: accenten en hoofdletters maken niet uit, delen van woorden tellen niet mee, en over een regel heen mag", () => {
  assert.deepEqual(wat("RENÉE en renee, Reneeke, Renees fiets en Jan\nJansen", [], ["Renée", "jan jansen"]), ["woord: RENÉE", "woord: renee", "woord: Renees", "woord: Jan Jansen"]);
  assert.deepEqual(wat("januari", [], ["Jan"]), []);
  // Wat overlapt wordt één vlak dat allebei bedekt.
  assert.deepEqual(vind("jan@voorbeeld.nl", { soorten: ["mail"], woorden: ["jan"] }).map((h: any) => [h.van, h.tot]), [[0, 16]]);
});

test("de naam van het bestand verraadt het niet alsnog", () => {
  assert.equal(naamZonder("Contract Jan Jansen 2026", ["Jan Jansen"]), "Contract 2026"); assert.equal(naamZonder("contract_jan_jansen", ["Jan Jansen"]), "contract"); assert.equal(naamZonder("Jan Jansen", ["Jan Jansen"]), "");
});

test("het vlak ligt over de woorden, ook op een gedraaide bladzijde en bij schuine tekst", async () => {
  const doc = await PDFDocument.create(), letter = await doc.embedFont(StandardFonts.Helvetica), zin = "Dit gaat over Willemijn Iljitsj en verder niemand", maat = 14;
  const voor = letter.widthOfTextAtSize("Dit gaat over ", maat), breed = letter.widthOfTextAtSize("Willemijn Iljitsj", maat);
  doc.addPage([400, 600]).drawText(zin, { x: 30, y: 500, size: maat, font: letter });
  const g = doc.addPage([400, 600]); g.drawText(zin, { x: 30, y: 500, size: maat, font: letter }); g.setRotation(degrees(90));
  doc.addPage([400, 600]).drawText(zin, { x: 60, y: 100, size: maat, font: letter, rotate: degrees(90) });
  const pdf = await pdfjs.getDocument({ data: await doc.save(), useWasm: false }).promise;
  // Meten met een andere letter dan die van de pdf, zoals op een toestel: elk teken even breed.
  for (const [n, verwacht] of [[1, (k: any) => [k.convertToViewportPoint(30 + voor, 500), k.convertToViewportPoint(30 + voor + breed, 510)]], [2, (k: any) => [k.convertToViewportPoint(30 + voor, 500), k.convertToViewportPoint(30 + voor + breed, 510)]], [3, (k: any) => [k.convertToViewportPoint(60, 100 + voor), k.convertToViewportPoint(50, 100 + voor + breed)]]] as [number, (k: any) => number[][]][]) {
    const p = await pdf.getPage(n), kijk = p.getViewport({ scale: 1 }), { items } = await p.getTextContent(), t = bladTekst(items), [h] = vind(t.tekst, { woorden: ["Willemijn Iljitsj"] });
    const lijst = vlakken(h, { ...t, items }, kijk, (s: string) => letter.widthOfTextAtSize(s, 10)); assert.equal(lijst.length, 1, `bladzijde ${n}`);
    const [v] = lijst, [[x0, y0], [x1, y1]] = verwacht(kijk), [l, r] = [Math.min(x0, x1) / kijk.width, Math.max(x0, x1) / kijk.width], [b, o] = [Math.min(y0, y1) / kijk.height, Math.max(y0, y1) / kijk.height];
    assert.ok(v.x <= l && v.x + v.b >= r && v.y <= b && v.y + v.h >= o, `bladzijde ${n}: ${JSON.stringify(v)} bedekt ${[l, b, r, o]}`);
    assert.ok(v.b < (r - l) * 1.1 + .05 && v.h < (o - b) * 2.2 + .05, `bladzijde ${n}: niet veel groter dan nodig`);
  }
});
