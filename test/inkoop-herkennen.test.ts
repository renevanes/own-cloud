/** Factuurgegevens uit tekst: de gevallen uit René Tools, en de fouten die daar in de praktijk voorkwamen. */
import { test } from "node:test";
import assert from "node:assert/strict";
import { afzenderNaam, beoordeel, domeinVan, herken, ibansIn, labelVan, leerLabel, leerSoort, leesBedrag, leesDatum, leesUbl, patroon, type Leer } from "../src/inkoop/herkennen.js";
import { maakUbl } from "../src/facturen/ubl.js";
import { PROEF } from "../src/facturen/opmaak.js";

const oordeel = (tekst: string, bijlage: string, onderwerp: string, leer?: Leer) => beoordeel(tekst, herken(tekst, leer), bijlage, onderwerp, leer).factuur;
const FACTUUR = "Voorbeeld Energie B.V.\nFactuur\nFactuurnummer: F-2026-00123\nFactuurdatum: 5 oktober 2026\nOmschrijving levering stroom\nSubtotaal € 100,00\nBTW 21% € 21,00\nTotaal te betalen € 121,00\nOp al onze leveringen zijn de algemene voorwaarden van toepassing.";

test("bedragen en datums zoals ze op facturen staan", () => {
  for (const [s, n] of [["1.234,56", 123456], ["1,234.56", 123456], ["12.50", 1250], ["-25,00", -2500], ["1 234,56", 123456]] as const) assert.equal(leesBedrag(s), n, s);
  for (const s of ["12", "12,5", "a,00", ""]) assert.equal(leesBedrag(s), null, s);
  for (const s of ["5-10-2026", "05/10/26", "5 oktober 2026", "2026-10-05", "5 okt. 2026", "05-okt-26"]) assert.equal(leesDatum(s), "2026-10-05", s);
  for (const s of ["31-02-2026", "12-2026", "5-13-2026", "x"]) assert.equal(leesDatum(s), null, s);
});

test("velden: gewone factuur, tabel, kolommen, Duits en Engels", () => {
  const v = (t: string) => { const { nummer, datum, vervalt, incl, btw } = herken(t); return { nummer, datum, vervalt, incl, btw }; };
  assert.deepEqual(v(FACTUUR), { nummer: "F-2026-00123", datum: "2026-10-05", vervalt: undefined, incl: 12100, btw: 2100 });
  assert.deepEqual(v("Voorbeeld B.V.\nFactuurnummer\nFactuurdatum\nKlantnummer\nVervaldatum\nF-2026-1201\n01-12-2026\n4711\n15-12-2026\nTotaal te betalen € 12,10"), { nummer: "F-2026-1201", datum: "2026-12-01", vervalt: "2026-12-15", incl: 1210, btw: undefined });
  assert.deepEqual(v("Factuurnummer Factuurdatum Vervaldatum\n2026-0815 1-12-2026 31-12-2026\nSubtotaal 100,00\nTotaal 121,00"), { nummer: "2026-0815", datum: "2026-12-01", vervalt: "2026-12-31", incl: 12100, btw: undefined });
  assert.equal(v("Factuur-nummer: 2026-00987\nDatum: 01-12-2026").nummer, "2026-00987");
  assert.deepEqual(v("Rechnungsnummer: RE-55123\nRechnungsdatum: 02.12.2026\nGesamtbetrag 10,00"), { nummer: "RE-55123", datum: "2026-12-02", vervalt: undefined, incl: 1000, btw: undefined });
  assert.equal(v("Factuurnummer: 2026 0012\nDatum 3-12-2026").nummer, "2026 0012");
  assert.equal(v("Klantnummer: 12345678\nFactuur 2026-0099\nTotaal € 5,00").nummer, "2026-0099");
  assert.equal(v("Besteldatum: 01-11-2026\nFactuurdatum: 05-11-2026").datum, "2026-11-05");
  const e = herken("ACME Ltd\nTax invoice\nInvoice number: INV-2026-0042\nInvoice date: 03/11/2026\nTotal due $1,234.50\nPayment due 03/12/2026"); assert.deepEqual([e.nummer, e.incl, e.valuta, e.vervalt], ["INV-2026-0042", 123450, "USD", "2026-12-03"]);
  assert.equal(v("Creditnota\nCreditnotanummer: CN-2026-0007\nDatum: 12-11-2026\nTotaal € -25,00").incl, -2500);
  assert.equal(v("Totaal excl. btw € 100,00\nTotaal btw € 21,00\nTotaal € 121,00").incl, 12100);
  assert.equal(v("Btw-nummer: NL123456789B01\nTotaal € 50,00").btw, undefined);
});

test("wel of geen factuur", () => {
  assert.ok(oordeel(FACTUUR, "Factuur F-2026-00123.pdf", "Je factuur van oktober"));
  assert.ok(!oordeel("Algemene voorwaarden Voorbeeld Energie B.V.\nArtikel 1 Definities\nIn deze voorwaarden wordt verstaan onder klant: degene die een overeenkomst sluit. Betaling geschiedt binnen 14 dagen na factuurdatum.", "Algemene voorwaarden 2026.pdf", "Je factuur van oktober"));
  assert.ok(!oordeel("Nieuwsbrief december\nDe mooiste aanbiedingen van dit jaar! Bekijk onze winteractie en bespaar tot 30% op je energierekening.", "nieuwsbrief-december.pdf", "Onze nieuwsbrief"));
  assert.ok(!oordeel("Orderbevestiging\nBedankt voor je bestelling!\nOrdernummer 4711-2026\nBesteldatum 3-11-2026\nTotaal incl. btw € 59,95\nDe factuur ontvang je na verzending.", "bevestiging.pdf", "Je bestelling is ontvangen"));
  assert.ok(oordeel("", "document.pdf", "Uw factuur"), "een scan zonder tekst: laat maar zien"); assert.ok(!oordeel("", "Algemene voorwaarden.pdf", "Uw factuur"));
  assert.ok(oordeel("ACME Ltd\nTax invoice\nInvoice number: INV-2026-0042\nInvoice date: 03/11/2026\nAmount due EUR 1.234,50", "INV-2026-0042.pdf", "Your invoice"));
  assert.ok(!oordeel("Mededeling\nGeachte klant, hierbij informeren wij u over de nieuwe tarieven.", "mededeling-04.pdf", "Mededeling"));
});

test("leren wat wel en geen factuur is", () => {
  assert.equal(patroon("Factuur 2026-0012.pdf"), "factuur #-#"); assert.equal(patroon("Re: Nieuwsbrief 12"), patroon("Nieuwsbrief 13"));
  const rapport = "Maandrapport verbruik\nUw verbruik in oktober was 230 kWh. Vergeleken met vorig jaar is dat lager. Totaal € 45,00";
  let leer = leerSoort({}, true, "rapport-10.pdf", "Je maandrapport"); assert.ok(oordeel(rapport, "rapport-11.pdf", "Je maandrapport", leer));
  leer = leerSoort(leer, false, "rapport-12.pdf", "Je maandrapport"); assert.ok(!oordeel(rapport, "rapport-01.pdf", "Je maandrapport", leer)); assert.deepEqual([leer.wel!.length, leer.geen!.length], [0, 1]);
  assert.ok(oordeel(FACTUUR, "Factuur F-2026-00124.pdf", "Je factuur van november", leer));
  assert.ok(oordeel(FACTUUR, "Factuur F-2026-00125.pdf", "Je factuur van december", leerSoort({}, false, "Factuur F-2026-00124.pdf", "")), "een afwijzing op alleen de naam kost geen duidelijke factuur");
  assert.deepEqual(leerSoort({}, false, "scan 0012.pdf", ""), {});
});

test("leren van een verbetering", () => {
  const raar = "Voorbeeld Water\nOns kenmerk W/2026/345\nDocument opgesteld 7-11-2026\nKlant 998877\nBedrag dat wij van u ontvangen € 33,40";
  assert.notEqual(herken(raar).nummer, "W/2026/345");
  let leer: Leer = {};
  for (const [veld, w] of [["nummer", "W/2026/345"], ["datum", "2026-11-07"], ["incl", 3340]] as const) leer = leerLabel(leer, veld, labelVan(raar, veld, w));
  assert.deepEqual(leer.labels!.nummer, ["ons kenmerk"]); assert.deepEqual(leer.labels!.datum, ["document opgesteld"]);
  const n = herken("Voorbeeld Water\nOns kenmerk W/2026/402\nDocument opgesteld 7-12-2026\nKlant 998877\nBedrag dat wij van u ontvangen € 41,15", leer); assert.deepEqual([n.nummer, n.datum, n.incl, n.hoe.nummer], ["W/2026/402", "2026-12-07", 4115, "geleerd"]);
  assert.equal(labelVan(raar, "nummer", "XYZ-1"), ""); assert.equal(labelVan("Uw kenmerk\nF-77-2026", "nummer", "F-77-2026"), "uw kenmerk");
  assert.equal(labelVan("Totaal € 21,00", "btw", 2100), "", "een woord dat bij een ander veld hoort, leren we niet");
});

test("wie stuurde hem: nummers, naam en domein, maar nooit die van jezelf", () => {
  const t = "Bakkerij Jansen B.V. | KvK 12345678 | btw NL123456789B01 | IBAN NL91 ABNA 0417 1643 00 BIC ABNANL2A\nwww.bakkerij-jansen.nl\nFactuuradres:\nStudio Voorbeeld B.V.\nUw btw-nummer: NL999999999B99";
  const g = herken(t); assert.deepEqual([g.naam, g.kvks, g.btwNummers, g.ibans, g.domein], ["Bakkerij Jansen B.V.", ["12345678"], ["NL123456789B01"], ["NL91ABNA0417164300"], "bakkerij-jansen.nl"]);
  assert.deepEqual(herken(t, {}, new Set(["12345678", "NL91ABNA0417164300"])).kvks, []);
  assert.deepEqual(herken("Het bedrag wordt afgeschreven van rekening NL91 ABNA 0417 1643 00").ibans, []); assert.deepEqual(ibansIn("NL91 ABNA 0417 1643 01"), []);
  for (const [s, n] of [["Jansen via Moneybird", "Jansen"], ["KPN - Facturen", "KPN"], ["noreply", ""], ["Facturen", ""], ["Vattenfall Klantenservice", "Vattenfall"], ['"Coolblue"', "Coolblue"]]) assert.equal(afzenderNaam(s), n, s);
  assert.equal(domeinVan("mail.kpn.com"), "kpn.com"); assert.equal(domeinVan("shop.voorbeeld.co.uk"), "voorbeeld.co.uk");
});

test("een e-factuur die we zelf maken, lezen we ook", () => {
  const g = leesUbl(maakUbl({ ...PROEF, nummer: "2027-0042", datum: "2027-01-20", vervalt: "2027-02-03", bedrijf: { ...PROEF.bedrijf, naam: "Jansen & Zn.", iban: "NL91ABNA0417164300", btw: "NL123456789B01", kvk: "12345678" } }, Buffer.from("%PDF"))) !;
  assert.deepEqual([g.nummer, g.datum, g.vervalt, g.naam, g.ibans, g.btwNummers, g.kvks], ["2027-0042", "2027-01-20", "2027-02-03", "Jansen & Zn.", ["NL91ABNA0417164300"], ["NL123456789B01"], ["12345678"]]); assert.ok(g.incl! > g.btw!);
  assert.equal(leesUbl("<html><body>hoi</body></html>"), null); assert.equal(leesUbl('<!DOCTYPE x [<!ENTITY a "b">]><Invoice/>'), null); assert.equal(leesUbl("geen xml"), null);
});

test("lange en rare tekst van buiten blijft snel", () => {
  const t0 = Date.now();
  for (const s of ["a".repeat(100_000), "factuur ".repeat(20_000), "1 ".repeat(50_000), "1.".repeat(50_000), "NL91 ".repeat(20_000), "- ".repeat(50_000), ("totaal btw ".repeat(25) + "\n").repeat(2000), "B. V. ".repeat(20_000)]) { const g = herken(s); beoordeel(s, g, s, s); labelVan(s, "nummer", "W-12345"); labelVan(s, "incl", 1200); afzenderNaam(s); patroon(s); }
  assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`);
});
