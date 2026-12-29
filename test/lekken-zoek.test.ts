import assert from "node:assert/strict";
import test from "node:test";
import { bedoelde, verschil } from "../src/lekken/adres.js";
import { telVerborgen } from "../src/lekken/verborgen.js";
import { isBsn, isLuhn, zoekGevoelig } from "../src/lekken/zoek.js";

/** Verzonnen nummers die het controlecijfer wel halen. */
const B1 = "123456782", B2 = "111222333", B3 = "999990007";
const soorten = (t: string, o = {}) => zoekGevoelig(t, o).map((v) => `${v.soort}${v.aantal > 1 ? v.aantal : ""}${v.zeker ? "!" : ""}`).join(" ");

test("de controlecijfers kloppen", () => {
  for (const b of [B1, B2, B3]) assert.ok(isBsn(b), b);
  for (const b of ["123456789", "000000000", "111111111", "12345678"]) assert.ok(!isBsn(b), b);
  assert.ok(isLuhn("4111111111111111")); assert.ok(!isLuhn("4111111111111112"));
});

test("een burgerservicenummer wordt herkend, ook met punten of spaties", () => {
  assert.equal(soorten(`Mijn BSN is ${B1}.`), "bsn!");
  assert.equal(soorten("burgerservicenummer: 1234.56.782"), "bsn!");
  assert.equal(soorten("BSN 123 456 782"), "bsn!");
  assert.equal(soorten(`bsn's: ${B1}, ${B2}`), "bsn2!");
  assert.equal(soorten(`Hoi, het nummer is ${B1}, groet`), "bsn", "zonder het woord erbij is het niet zeker");
  assert.equal(soorten(`${B1} en nog eens ${B1}`), "bsn", "twee keer hetzelfde telt als één");
});

test("andere nummers van negen cijfers tellen niet mee", () => {
  for (const t of ["Bel me op +31 612345678", "0031612345678", "Bel 0612345678 even", `Factuurnummer ${B1}`, `Je bestelling (ordernr. ${B1}) is onderweg`, `btw NL${B1}B01`, `RSIN ${B1}`, `https://winkel.nl/volg/${B1}`, `${B1}@nummers.nl`,
    "NL91 ABNA 0417 1643 00", "BSN 123456789 klopt niet", `Artikel ${B1} is op`, `${B1}.50`, `12-${B1}`, "Vergader-id: 123 456 782"]) assert.equal(soorten(t), "", t);
});

test("in een document telt een nummer pas als het woord erbij staat of als bijna alles klopt", () => {
  const d = { document: true };
  assert.equal(soorten(`Totaal ${B1} stuks\nBezoekers 123456789`, d), "");
  assert.equal(soorten(`Naam;BSN\nJan;${B1}\nPiet;${B2}\nKees;${B3}`, d), "bsn3!");
  assert.equal(soorten(`Jan ${B1}\nPiet ${B2}\nKees ${B3}\nTotaal 123456789`, d), "bsn3!");
  assert.equal(soorten(`${B1} ${B2} ${B3} 123456789 234567891 345678912 456789123`, d), "", "toevallige treffers in een rij nummers");
});

test("een bankpas of creditcard wordt herkend, een rekeningnummer niet", () => {
  assert.equal(soorten("4111 1111 1111 1111"), "kaart!");
  assert.equal(soorten("creditcard 5555555555554444 cvc 123"), "kaart! pin!");
  assert.equal(soorten("Nummer 4111111111111111"), "kaart");
  assert.equal(soorten("Amex 3782 822463 10005"), "kaart!");
  for (const t of ["DE89 3704 0044 0532 0130 00", "4111 1111 1111 1112", "Zending 3SKABA0123456789", "Pakket 8711111111111", "Nummer 6011000990139424"]) assert.equal(soorten(t), "", t);
});

test("een pincode en een wachtwoord worden herkend", () => {
  for (const t of ["De pincode is 4921", "pin: 4921", "Alarmcode van kantoor: 88213"]) assert.equal(soorten(t), "pin!", t);
  for (const t of ["Wachtwoord: Zomer2026!", "het wachtwoord voor de wifi is hallo123", "password=Tr0ub4dor", "ww: Welkom01", "Je wachtwoord wordt nu: aB_cdefg", "Wachtwoord:\nZomer2026", "wachtwoord is “Zomer2026”.", "Wachtwoord:\t\tZomer2026", "Wachtwoord :\n  'Zomer2026'"]) assert.equal(soorten(t), "wachtwoord!", t);
  assert.equal(soorten("Gebruiker: jan\nWachtwoord: zomerfeest\n"), "wachtwoord", "een gewoon woord is niet zeker");
});

test("schrijven óver een wachtwoord of pincode mag gewoon", () => {
  for (const t of ["Ik ben mijn wachtwoord vergeten", "Wachtwoord: volgt apart", "wachtwoord is verlopen.", "Wachtwoord instellen: https://cloud.nl/zet/abc123", "Je wachtwoord is gewijzigd op 12-12-2026", "Wachtwoord: ********", "De WW is 2000 euro per maand", "We gaan pinnen voor 2500 euro",
    "Wachtwoord: {{wachtwoord}}", "Neem deel: https://us02web.zoom.us/j/123\nMeeting ID: 812 3456 7890\nPasscode: aB3dE9", "https://meet.google.com/abc\nPIN: 123456789#", "Je wachtwoord moet minimaal 12 tekens hebben", "wachtwoord is zoek?"]) assert.equal(soorten(t), "", t);
});

test("geheime sleutels en nummers van een paspoort worden herkend", () => {
  // In stukjes, zodat niemand dit bestand voor een echt lek aanziet.
  assert.equal(soorten(["-----BEGIN OPENSSH", "PRIVATE KEY-----\nabc"].join(" ")), "sleutel!");
  assert.equal(soorten(`token ghp${"_"}${"a1B2".repeat(9)}`), "sleutel!");
  assert.equal(soorten("Paspoortnummer: NW1234567"), "identiteit!");
  assert.equal(soorten("rijbewijs 5123456789"), "identiteit!");
  for (const t of ["Neem je paspoort mee", "Paspoort verlopen? Bel 0201234567", "Kenteken NW1234567"]) assert.equal(soorten(t), "", t);
});

test("een lange lap tekst is zo klaar", () => {
  const begin = Date.now();
  for (const t of ["a".repeat(300_000), "1 ".repeat(150_000), "wachtwoord ".repeat(30_000), "-----BEGIN ".repeat(20_000), "A1 ".repeat(100_000), "123456782 ".repeat(20_000), "NL91".repeat(50_000),
    `wachtwoord is${"\t".repeat(100_000)}`, `wachtwoord:${'"'.repeat(100_000)}`, `wachtwoord is ${"'".repeat(100_000)}`, "sk-".repeat(60_000)]) zoekGevoelig(t);
  // Een document van een vreemde kan met opzet kapot zijn gemaakt.
  for (const [soort, naam, stuk] of [["docx", "word/comments.xml", "<w:comment "], ["docx", "word/document.xml", "<w:ins "], ["xlsx", "xl/workbook.xml", "<sheet "], ["xlsx", "xl/worksheets/sheet1.xml", "<row "], ["ods", "content.xml", '<style:style style:name="a" style:family="table"'],
    ["ods", "content.xml", "<table:table-row "]]) telVerborgen(soort, [[naam, stuk.repeat(20_000)]]);
  telVerborgen("pptx", [["ppt/notesSlides/notesSlide1.xml", `<a:t>${"a".repeat(200_000)}`]]);
  assert.ok(Date.now() - begin < 5000, `${Date.now() - begin} ms`);
});

test("een tikfout in een adres wordt herkend", () => {
  assert.equal(verschil("gmial", "gmail"), 1); assert.equal(verschil("abc", "abc"), 0); assert.ok(verschil("jan", "pieter") > 2);
  const ken = ["jan@bakkerij-devries.nl", "marieke@acme.nl", "jan1@school.nl"];
  for (const [fout, goed] of [["jan@gmial.com", "jan@gmail.com"], ["jan@gmail.con", "jan@gmail.com"], ["jan@gmail.co", "jan@gmail.com"], ["jan@hotmial.nl", "jan@hotmail.nl"], ["jan@bakkerij-devrie.nl", "jan@bakkerij-devries.nl"], ["mareike@acme.nl", "marieke@acme.nl"]]) assert.equal(bedoelde(fout, ken), goed, fout);
  for (const a of ["jan@gmail.com", "jan@mail.com", "jan@hotmail.be", "jan@outlook.de", "jan2@school.nl", "piet@bakkerij-devries.nl", "info@nieuwbedrijf.nl", "jan@live.be", "jan@bakkerij-devries.nl", "jan@email.com", "x@yahoo.co.uk", "marieke@acme2.nl"]) assert.equal(bedoelde(a, ken), null, a);
});
