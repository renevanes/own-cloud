import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
const haal = (f: string) => import(pathToFileURL(`${process.cwd()}/web/kluis/${f}.js`).href);
const F = await haal("formulier/velden"), R = await haal("formulier/reis"), S = await haal("stam/schema");
const p = (id: string, velden: object) => ({ id, type: "persoon", naam: "", velden }), rel = (van: string, naar: string, relatie: string, status?: string) => ({ velden: { vanPersoon: van, naarPersoon: naar, relatie, status } });
const sanne = p("s", { roepnaam: "Sanne", voornamen: "Sanne Maria", naam: "de Vries", geboortedatum: "1985-03-15", geslacht: "V", bsn: "111222333", adres: "Dorpsstraat 12a", postcode: "1234 AB", plaats: "Ons Dorp", land: "Nederland", email: "s@voorbeeld.nl", ik: "ja" });
const veld = (label: string, meer = {}) => ({ id: label, label, naam: "", soort: "tekst", waarde: "", ...meer });

test("herkennen van een opschrift, Nederlands en Engels", () => {
  for (const [label, wat, wie = ""] of [["Achternaam", "naam"], ["Naam", "volledig"], ["Naam en voorletters", "naamletters"], ["Voorletter(s)", "initialen"], ["Last name", "naam"], ["First name(s)", "voornamen"], ["Date of birth", "geboortedatum"], ["Geboorteplaats", "geboorteplaats"], ["Nummer identiteitsbewijs", "document"], ["Passport number", "document"], ["Geldig tot", "geldig"], ["Burgerservicenummer (BSN)", "bsn"], ["Rekeningnummer (IBAN)", "iban"],
    ["Straat en huisnummer", "adres"], ["Straat", "straat"], ["Huisnummer", "huisnummer"], ["Postcode en woonplaats", "postcodeplaats"], ["Woonplaats", "plaats"], ["Datum", "tekendatum"], ["Datum ondertekening", "tekendatum"], ["Plaats van ondertekening", "tekenplaats"], ["E-mailadres", "email"], ["Telefoonnummer", "telefoon"], ["Naam partner", "volledig", "partner"], ["Geboortedatum kind", "geboortedatum", "kind"]] as const) assert.deepEqual(F.herken(veld(label)), { wat, wie }, label);
  for (const label of ["Naam werkgever", "Kenteken", "Gebruikersnaam", "Naam school", "Bedrag", "Uw kenmerk", "Telefoon huisarts"]) assert.equal(F.herken(veld(label)), null, label);
  assert.deepEqual(F.herken({ label: "", naam: "form1.txtAchterNaam" })?.wat, "naam"); assert.equal(F.uitNaam("form1[0].#sub[0].txtGeboorteDatum[0]"), "Geboorte Datum");
});
test("waarden passend maken: datum, lengte, keuzes; wat niet past blijft leeg", () => {
  const w = F.waarden(sanne, null, "2026-12-25"); assert.deepEqual([w.volledig, w.naamletters, w.straat, w.huisnummer], ["Sanne Maria de Vries", "S.M. de Vries", "Dorpsstraat", "12a"]);
  assert.equal(F.passend(veld("Geboortedatum"), "geboortedatum", w.geboortedatum), "15-03-1985"); assert.equal(F.passend(veld("Geboortedatum", { max: 8 }), "geboortedatum", w.geboortedatum), "15031985"); assert.equal(F.passend(veld("Date (yyyy-mm-dd)"), "tekendatum", "2026-12-25"), "2026-12-25");
  assert.equal(F.passend(veld("Postcode", { max: 6 }), "postcode", w.postcode), "1234AB"); assert.equal(F.passend(veld("Naam", { max: 4 }), "volledig", w.volledig), "");
  const o = [{ naam: "de heer", waarde: "1" }, { naam: "mevrouw", waarde: "2" }]; assert.equal(F.passend(veld("Geslacht", { soort: "radio", opties: o }), "geslacht", "V"), "2"); assert.equal(F.passend(veld("Land", { soort: "keuze", opties: o }), "land", "Nederland"), "");
  const v = F.voorstellen([veld("Achternaam"), veld("BSN"), veld("Naam partner"), veld("Postcode", { waarde: "9999 ZZ" })], { "": w, partner: null }); assert.deepEqual([...v].map(([id, s]: any) => [id, s.gevoelig]), [["Achternaam", false], ["BSN", true]]);
});
test("opschrift uit de tekst op de bladzijde", () => {
  const t = (tekst: string, x0: number, y0: number, x1: number) => ({ tekst, x0, y0, x1, y1: y0 + 10 }), l = [t("Datum en", 60, 100, 100), t("plaats", 103, 100, 130), t("Achternaam", 60, 140, 120), t("ja", 220, 180, 230), t("nee", 260, 180, 275)];
  assert.equal(F.opschrift({ x0: 200, y0: 98, x1: 300, y1: 112 }, l), "Datum en plaats"); assert.equal(F.opschrift({ x0: 60, y0: 153, x1: 200, y1: 167 }, l), "Achternaam"); assert.equal(F.opschrift({ x0: 205, y0: 180, x1: 215, y1: 190 }, l, true), "ja");
});
test("reistoestemming: rollen, voorstel uit de relaties, en alleen je eigen handtekening", () => {
  const tim = p("t", { voornamen: "Tim", naam: "Jansen", geboortedatum: "2016-05-01", bsn: "123456782" }), jan = p("j", { voornamen: "Jan", naam: "Jansen", postcode: "4321 BA", plaats: "Elders" }), m = [sanne, tim, jan], relaties = [rel("s", "t", "kind", "gezag"), rel("t", "j", "vader", "gezag")];
  assert.deepEqual(R.reisVoorstel("t", "s", m, relaties), { begeleider1: "s", gever1: "j" }); assert.equal(R.reisVoorstel("t", "s", m, [relaties[0], rel("t", "j", "vader", "geengezag")]).gever1, "");
  const keuze = { kind: "t", begeleider1: "s", gever1: "j", van: "2027-02-20", tot: "2027-02-27", land: "Oostenrijk", document: true, bsn: false }; assert.equal(R.reisFout(keuze), "");
  assert.match(R.reisFout({ ...keuze, gever1: "s" }), /twee keer/); assert.match(R.reisFout({ ...keuze, tot: "2027-01-01" }), /ligt voor/); assert.match(R.reisFout({ ...keuze, begeleider1: "" }), /meegaat/); assert.equal(R.reisFout({ ...keuze, begeleider1: "", alleen: true }), "");
  const doc = { velden: { document: "NXC4R7K12", geldig: "2031-07-28" } }, w = R.vulReis(keuze, { vind: (id: string) => m.find((x) => x.id === id), documentVan: (id: string) => (id === "t" ? doc : null), relaties, vandaag: "2026-12-25", mij: "s", handtekening: "data:x" });
  assert.equal(w.get("van"), "20-02-2027"); assert.equal(w.get("kind-document"), "NXC4R7K12"); assert.equal(w.get("kind-geldig"), "28-07-2031"); assert.equal(w.get("begeleider1-relatie"), "Ouder"); assert.equal(w.get("gever1-postcode"), "4321 BA"); assert.equal(w.get("alleen-nee"), true);
  assert.equal(w.get("kind-bsn"), undefined); assert.equal(w.get("begeleider1-teken"), "data:x"); assert.equal(w.get("gever1-teken"), undefined, "de ander tekent zelf"); assert.equal(w.get("gever1-datum"), undefined); assert.equal(R.vulReis({ ...keuze, bsn: true }, { vind: (id: string) => m.find((x) => x.id === id), documentVan: () => null, relaties, vandaag: "2026-12-25" }).get("kind-bsn"), "123456782");
  const velden = R.reisVelden(), ids = new Set(velden.map((v: any) => v.id)); assert.equal(ids.size, velden.length); for (const id of w.keys()) assert.ok(ids.has(id), id);
});
test("stamgegevens: nakijken, namen, relaties en verlopen", () => {
  assert.deepEqual(S.schoonmaken("persoon", { naam: "  de  Vries ", postcode: "1234ab", bsn: "111.222.333", iban: "nl91 abna 0417 1643 00", onzin: "x" }), { naam: "de Vries", postcode: "1234 AB", bsn: "111222333", iban: "NL91ABNA0417164300" });
  assert.throws(() => S.schoonmaken("persoon", { bsn: "123456789" }), /BSN klopt niet/); assert.throws(() => S.schoonmaken("persoon", { iban: "NL91ABNA0417164301" }), /IBAN klopt niet/); assert.throws(() => S.schoonmaken("persoon", { geboortedatum: "2023-02-29" }), /bestaande datum/); assert.throws(() => S.schoonmaken("identiteit", { afgifte: "2030-01-01", geldig: "2029-01-01" }), /na de einddatum/);
  assert.equal(S.relatieTussen([rel("s", "t", "zoon")], "t", "s"), "ouder"); assert.equal(S.relatieTussen([rel("s", "t", "zoon")], "s", "t"), "zoon"); assert.equal(S.relatieTussen([], "s", "t"), ""); assert.equal(S.naamVan({ type: "identiteit", naam: "", velden: { documentsoort: "paspoort", persoon: "s" } }, () => sanne), "Paspoort Sanne");
  const nu = new Date(2026, 11, 25, 12).getTime(), d = (geldig: string) => ({ type: "identiteit", velden: { geldig } }); assert.equal(S.verloopTekst("2026-12-26", nu), "Verloopt morgen"); assert.equal(S.verloopTekst("2026-12-24", nu), "Verlopen"); assert.equal(S.verloopTekst("2027-04-25", nu), "Verloopt over 3 maanden");
  assert.equal(S.verlopend([d("2027-05-01"), d("2030-01-01"), d("2020-01-01")], nu).length, 2); assert.equal(S.wekkers([d("2028-01-01"), d("2027-02-01"), d("2020-01-01")], nu).length, 3);
});
