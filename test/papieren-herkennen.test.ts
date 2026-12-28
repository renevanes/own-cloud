import assert from "node:assert/strict";
import { test } from "node:test";
import { belangrijk, dagUit, lees, woordVoor, type Papier } from "../src/papieren/herkennen.js";
import { aandacht, schuif, stand } from "../src/papieren/termijn.js";

const VANDAAG = "2026-12-27";
const pak = (p: Papier) => ({ soort: p.soort, datum: p.datum, begin: p.begin, eind: p.eind, opzeg: p.opzeg, verlengt: p.verlengt });
const uit = (tekst: string, naam = "scan.pdf") => lees(tekst, { naam, vandaag: VANDAAG });

const POLIS = `Zonneveld Verzekeringen N.V.
Postbus 120, 3500 AC Utrecht

Utrecht, 14 november 2026

Polisblad woonverzekering

Polisnummer
Verzekeringnemer
Ingangsdatum
Hoofdvervaldatum

WP-2039485
J. Jansen
1 januari 2027
1 januari 2028

Uw premie is € 18,45 per maand, inclusief assurantiebelasting.
De verzekering wordt daarna stilzwijgend verlengd voor een periode van 12 maanden. U kunt de verzekering opzeggen
met een opzeg-
termijn van één maand voor de hoofdvervaldatum.`;

const HUUR = `HUUROVEREENKOMST WOONRUIMTE
Ondergetekenden:
Vastgoed De Linde B.V., hierna te noemen 'verhuurder', en
P. de Vries, geboren 3 mei 1988, hierna te noemen 'huurder',
zijn overeengekomen als volgt.

Artikel 3. Duur
3.1 Deze overeenkomst is aangegaan voor de duur van twee (2) jaar, ingaande op 1 maart 2025 en eindigend
op 28 februari 2027.
3.2 De overeenkomst eindigt van rechtswege na afloop van deze periode, zonder dat daarvoor opzegging vereist is.

Artikel 4. De huurprijs bedraagt € 1.250,00 per maand.

Getekend te Haarlem op 12 februari 2025`;

const SPORT = `Bevestiging lidmaatschap FitVooruit
Beste Kim, welkom bij FitVooruit!
Startdatum: 01-09-2026
Contractduur: 12 maanden
Lidnummer: 4830021
Je betaalt € 24,99 per maand.
Na afloop van de contractperiode wordt je lidmaatschap automatisch verlengd voor onbepaalde tijd. Je kunt dan maandelijks opzeggen, met een opzegtermijn van 1 maand.`;

const GARANTIE = `Garantiebewijs
Wasmachine WM-900
Serienummer: 88AB-20391-X
Aankoopdatum: 5 juni 2025
Op dit apparaat geldt een garantieperiode van 5 jaar.`;

const ENGELS = `MASTER SERVICE AGREEMENT
Contract number: MSA-2026-0042
This Agreement is entered into on March 3, 2026 between Northwind Hosting Ltd. ("Supplier") and the Customer.
2. Term. This Agreement shall commence on April 1, 2026 and shall continue for an initial term of twenty-four (24) months.
Thereafter it will automatically renew for successive periods of one (1) year, unless either party gives at least ninety (90) days' prior written notice
before the end of the then-current term.
Fees: EUR 450.00 per month.`;

const ENERGIE = `Groene Stroom BV
Uw energiecontract
Datum: 02-10-2026
Klantnummer: 7712 0034
Looptijd: 1 jaar vast
Uw contract loopt van 1-11-2026 tot en met 31-10-2027. U ontvangt van ons op tijd een nieuw aanbod.
Opzegtermijn: 30 dagen`;

test("Een polis: nummers uit twee kolommen, de hoofdvervaldatum en een afgebroken woord", () => {
  const p = uit(POLIS);
  assert.deepEqual(pak(p), { soort: "verzekering", datum: "2026-11-14", begin: "2027-01-01", eind: "2028-01-01", opzeg: "1m", verlengt: "12m" });
  assert.equal(p.kenmerk, "WP-2039485"); assert.equal(p.bedrag, 1845); assert.equal(p.per, "maand"); assert.match(p.titel, /^Woonverzekering$/);
  assert.match(p.waar.opzeg!, /opzegtermijn van één maand/); assert.match(p.waar.verlengt!, /stilzwijgend verlengd/);
});
test("Een huurcontract dat vanzelf stopt; een geboortedatum is geen datum van het papier", () => {
  const p = uit(HUUR);
  assert.deepEqual(pak(p), { soort: "wonen", datum: "2025-02-12", begin: "2025-03-01", eind: "2027-02-28", opzeg: "", verlengt: "" });
  assert.equal(p.bedrag, 125000); assert.equal(p.titel, "Huurovereenkomst"); assert.match(p.waar.verlengt!, /van rechtswege/);
});
test("Een lidmaatschap: de einddatum volgt uit begin en duur", () => {
  const p = uit(SPORT); assert.deepEqual(pak(p), { soort: "abonnement", datum: "2026-09-01", begin: "2026-09-01", eind: "2027-08-31", opzeg: "1m", verlengt: "1m" }); assert.equal(p.kenmerk, "4830021");
});
test("Garantie: einddatum uit aankoop en duur, en er valt niets op te zeggen", () => {
  const p = uit(GARANTIE); assert.deepEqual(pak(p), { soort: "garantie", datum: "2025-06-05", begin: "2025-06-05", eind: "2030-06-04", opzeg: "", verlengt: "" }); assert.equal(p.kenmerk, "88AB-20391-X");
});
test("Een Engels contract", () => {
  const p = uit(ENGELS); assert.deepEqual(pak(p), { soort: "contract", datum: "2026-03-03", begin: "2026-04-01", eind: "2028-03-31", opzeg: "90d", verlengt: "12m" });
  assert.equal(p.kenmerk, "MSA-2026-0042"); assert.equal(p.bedrag, 45000); assert.equal(p.titel, "Service agreement");
});
test("Een energiecontract met een periode", () => {
  const p = uit(ENERGIE); assert.deepEqual(pak(p), { soort: "abonnement", datum: "2026-10-02", begin: "2026-11-01", eind: "2027-10-31", opzeg: "30d", verlengt: "" }); assert.equal(p.kenmerk, "7712 0034");
});
test("Papieren zonder looptijd krijgen wel een soort en een datum", () => {
  const a = uit("Belastingdienst\nDagtekening: 14 juni 2026\nVoorlopige aanslag inkomstenbelasting 2026\nAanslagnummer 1234.56.789.H.66.01\nU moet betalen € 312,00 vóór 31 juli 2026"); assert.equal(a.soort, "belasting"); assert.equal(a.datum, "2026-06-14"); assert.equal(a.titel, "Voorlopige aanslag inkomstenbelasting 2026"); assert.equal(a.kenmerk, "1234.56.789.H.66.01");
  const w = uit("Arbeidsovereenkomst voor onbepaalde tijd\nWerkgever: Bakker BV\nWerknemer: T. Smit\nDe werknemer treedt in dienst met ingang van 1 februari 2026. Er geldt een proeftijd van één maand.\nDe opzegtermijn bedraagt voor de werknemer één maand."); assert.equal(w.soort, "werk"); assert.equal(w.eind, null); assert.equal(w.begin, "2026-02-01"); assert.equal(w.opzeg, "1m"); assert.equal(w.titel, "Arbeidsovereenkomst");
  const n = uit("Boodschappen\nmelk\nbrood"); assert.equal(n.soort, "anders"); assert.equal(n.eind, null); assert.deepEqual(n.waar, {});
  assert.equal(uit("").soort, "anders");
});
test("Een hoofdvervaldatum zonder jaar is de eerstvolgende", () => {
  assert.equal(uit("Polisblad autoverzekering\nDatum: 3 maart 2026\nHoofdvervaldatum: 1 juli").eind, "2026-07-01"); assert.equal(uit("Polisblad autoverzekering\nDatum: 3 maart 2026\nHoofdvervaldatum 1 januari").eind, "2027-01-01");
});
test("Dagelijks of maandelijks opzegbaar", () => {
  const p = uit("Reisverzekering doorlopend\nPolisnummer 99120\nDe verzekering is dagelijks opzegbaar."); assert.equal(p.opzeg, "1d"); assert.equal(p.verlengt, "1m");
  assert.equal(uit("Abonnement sim only\nMaandelijks opzegbaar").opzeg, "1m");
});
test("Alleen echte papieren worden vanzelf voorgelegd", () => {
  const ja = (t: string, naam: string, o = "") => belangrijk(lees(t, { naam, onderwerp: o, vandaag: VANDAAG }), naam, o, t);
  assert.ok(ja(POLIS, "polis.pdf")); assert.ok(ja(HUUR, "contract.pdf")); assert.ok(ja(ENGELS, "MSA.pdf")); assert.ok(ja(GARANTIE, "doc.pdf"));
  assert.ok(!ja(`Algemene voorwaarden\n${SPORT}`, "voorwaarden.pdf")); assert.ok(!ja("Offerte onderhoudscontract\nGeldig tot 31-01-2027\nOpdrachtgever en opdrachtnemer", "offerte.pdf"));
  assert.ok(!ja("Nieuwsbrief december\nOns nieuwe abonnement is er", "nieuws.pdf")); assert.ok(!ja("Notulen van de vergadering\nWe bespraken het contract met de leverancier.", "notulen.pdf"));
});
test("Wat je verbetert helpt de volgende keer", () => {
  const t = "Kaart van de vereniging\nDatum 03-02-2026\nSluitdag 05-02-2027\nPasje 8839-A"; assert.equal(lees(t, { vandaag: VANDAAG }).eind, null);
  assert.equal(woordVoor(t, "eind", "2027-02-05"), "sluitdag"); assert.equal(woordVoor(t, "kenmerk", "8839-A"), "pasje"); assert.equal(woordVoor(t, "eind", "2030-01-01"), "");
  const p = lees(t.replace("05-02-2027", "05-02-2028"), { vandaag: VANDAAG, leer: { soort: "abonnement", labels: { eind: ["sluitdag"], kenmerk: ["pasje"] } } });
  assert.equal(p.soort, "abonnement"); assert.equal(p.eind, "2028-02-05"); assert.equal(p.kenmerk, "8839-A");
});
test("Een Engelse datum", () => { assert.equal(dagUit("March 1, 2027"), "2027-03-01"); assert.equal(dagUit("1st of March 2027"), "2027-03-01"); assert.equal(dagUit("31 februari 2027"), null); });
test("Een tekst vol vreemde regels kost geen tijd", () => {
  for (const t of ["opzegtermijn van ".repeat(12_000), "automatisch verlengd ".repeat(10_000), `${"a".repeat(299)}\n`.repeat(700), "€ 1.".repeat(50_000), "van 1-1-2026 ".repeat(15_000), "- ".repeat(100_000), "garantie contract polis ".repeat(8_000)]) { const v = Date.now(); uit(t); assert.ok(Date.now() - v < 1500, `${t.slice(0, 20)}: ${Date.now() - v} ms`); }
});

test("Rekenen met termijnen", () => {
  assert.equal(schuif("2027-01-31", "1m"), "2027-02-28"); assert.equal(schuif("2027-03-31", "1m", -1), "2027-02-28"); assert.equal(schuif("2027-01-01", "14d", -1), "2026-12-18"); assert.equal(schuif("2027-01-01", "2w"), "2027-01-15"); assert.equal(schuif("2028-02-29", "12m"), "2029-02-28");
});
test("Tot welke dag je kunt opzeggen, ook als een periode al om is", () => {
  const p = { eind: "2027-01-31", opzeg: "1m", verlengt: "12m", opgezegd: null };
  assert.deepEqual(stand(p, "2026-12-27"), { wat: "opzeggen", uiterlijk: "2026-12-31", eind: "2027-01-31" }); assert.deepEqual(stand(p, "2027-01-01"), { wat: "opzeggen", uiterlijk: "2027-12-31", eind: "2028-01-31" });
  assert.deepEqual(stand({ ...p, verlengt: "1m" }, "2027-01-01"), { wat: "doorlopend", eind: "2027-01-31" }); assert.deepEqual(stand({ ...p, opgezegd: "2026-12-01" }, "2026-12-27"), { wat: "opgezegd", eind: "2027-01-31" });
  assert.deepEqual(stand({ ...p, opgezegd: "2026-12-01" }, "2027-02-01"), { wat: "voorbij", eind: "2027-01-31" }); assert.deepEqual(stand({ ...p, opgezegd: "2027-06-01" }, "2027-06-02"), { wat: "opgezegd", eind: "2028-01-31" }); assert.deepEqual(stand({ ...p, verlengt: "1m", opgezegd: "2027-06-10" }, "2027-06-12"), { wat: "opgezegd", eind: "2027-07-31" }); assert.deepEqual(stand({ ...p, verlengt: "" }, "2026-12-27"), { wat: "eind", uiterlijk: "2027-01-31", eind: "2027-01-31" });
  assert.deepEqual(stand({ eind: null, opzeg: "1m", verlengt: "", opgezegd: null }, VANDAAG), { wat: "geen" }); assert.equal(stand({ eind: "2001-01-01", opzeg: "1m", verlengt: "12m", opgezegd: null }, VANDAAG).wat, "opzeggen");
});
test("Wanneer het tijd is om er iets mee te doen", () => {
  const p = { eind: "2027-03-31", opzeg: "1m", verlengt: "12m", opgezegd: null, gehad: null };
  assert.equal(aandacht(p, "2027-01-28", 30), null); assert.equal(aandacht(p, "2027-01-29", 30), "2027-02-28"); assert.equal(aandacht(p, "2027-02-28", 30), "2027-02-28"); assert.equal(aandacht(p, "2027-03-01", 30), null);
  assert.equal(aandacht({ ...p, gehad: "2027-02-28" }, "2027-02-10", 30), null); assert.equal(aandacht({ ...p, gehad: "2027-02-28" }, "2028-02-10", 30), "2028-02-29"); assert.equal(aandacht({ ...p, opgezegd: "2027-02-01" }, "2027-02-10", 30), null);
  const g = { ...p, opzeg: "", verlengt: "" }; assert.equal(aandacht(g, "2027-04-10", 30), "2027-03-31"); assert.equal(aandacht(g, "2027-04-15", 30), null);
});
test("Een bon met de garantie erop is een garantie, een gewone factuur blijft een rekening", () => {
  const bon = lees("Witgoed Wonder\nFactuur 12-11-2025\nWasmachine € 649,00\nGarantie 5 jaar", { naam: "Garantie wasmachine.pdf", vandaag: "2025-12-01" }); assert.equal(bon.soort, "garantie"); assert.equal(bon.eind, "2030-11-11");
  const rekening = lees("Witgoed Wonder\nFactuur 12-11-2025\nFactuurnummer 20251\nWasmachine met 2 jaar garantie\nTe betalen € 649,00", { naam: "Factuur 20251.pdf", vandaag: "2025-12-01" }); assert.equal(rekening.soort, "rekening"); assert.notEqual(rekening.eind, "2027-11-11", "de garantie is geen betaaldatum");
});
