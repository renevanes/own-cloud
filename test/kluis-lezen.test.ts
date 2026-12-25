import assert from "node:assert/strict";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import sharp from "sharp";
// Alle gegevens zijn verzonnen, of komen uit de voorbeelden van de norm (ICAO 9303). Gevallen en foto's uit René Tools.
const haal = (f: string) => import(pathToFileURL(`${process.cwd()}/web/kluis/lezen/${f}.js`).href);
const M = await haal("mrz"), B = await haal("strookbeeld"), R = await haal("rijbewijs");
const VANDAAG = "2026-11-08", R1 = "P<UTOERIKSSON<<ANNA<MARIA<<<<<<<<<<<<<<<<<<<", R2 = "L898902C36UTO7408122F1204159ZE184226B<<<<<10";
const TD1 = ["I<UTOD231458907<<<<<<<<<<<<<<<", "7408122F1204159UTO<<<<<<<<<<<6", "ERIKSSON<<ANNA<MARIA<<<<<<<<<<"], cc = M.controlecijfer;
function paspoort(doc = "NXC4R7K12", namen = "DE<VRIES<<JOHANNA<MARIA") {
  const r = `${doc}${cc(doc)}NLD850315${cc("850315")}F310728${cc("310728")}<<<<<<<<<<<<<<<`; return [`P<NLD${namen}`.padEnd(44, "<"), r + cc(r.slice(0, 10) + r.slice(13, 20) + r.slice(21, 43))];
}
const lees = (...r: string[]) => M.uitTekst(r), regels = (l: any) => l && l.tekst.map((x: string[]) => x.join(""));

test("strook: controlecijfers, gegevens en alleen verbeteren als het echt twijfelt", () => {
  const a = M.ontleed(...TD1), b = M.ontleed(R1, R2); assert.ok(a.zeker && b.zeker);
  const g = M.gegevens(a, VANDAAG); assert.deepEqual([g.document.document, g.document.geldig, g.document.documentsoort], ["D23145890", "2012-04-15", "identiteitskaart"]);
  assert.deepEqual([g.persoon.naam, g.persoon.voornamen, g.persoon.geboortedatum, g.persoon.geslacht], ["Eriksson", "Anna Maria", "1974-08-12", "V"]);
  assert.equal(M.ontleed("I<UTOD231458908<<<<<<<<<<<<<<<", TD1[1], TD1[2]).bruikbaar, false, "fout controlecijfer");
  const p = TD1.map((r) => [...r].map((c) => M.plek([c], [0])));
  p[0]![11] = M.plek(["B", "8"], [1, 1.2]); const v = M.ontcijfer(M.TD1, p); assert.ok(v.bruikbaar && !v.zeker); assert.equal(regels(v)[0], TD1[0]); assert.ok(M.gegevens(v, VANDAAG).twijfel.includes("document"));
  p[0]![11] = M.plek(["B", "8"], [1, 30]); assert.equal(M.ontcijfer(M.TD1, p).docOk, false, "grote twijfel wordt niet gegokt");
  p[0]![11] = M.onbekend(); assert.equal(M.ontcijfer(M.TD1, p).docOk, false, "een ontbrekend teken wordt nooit gegokt");
});
test("strook: BSN alleen met de elfproef en een zekere lezing; een onbekend land is twijfel", () => {
  assert.ok(M.isBsn("111222333") && !M.isBsn("123456789") && !M.isBsn("000000000"));
  const r = `NXC4R7K12${cc("NXC4R7K12")}`, een = `I<NLD${r}111222333<<<<<<`.slice(0, 30), twee = `850315${cc("850315")}F310728${cc("310728")}NLD<<<<<<<<<<<`, l = M.ontleed(een, twee + cc(een.slice(5) + twee.slice(0, 7) + twee.slice(8, 15) + twee.slice(18, 29)), "DE<VRIES<<JOHANNA".padEnd(30, "<"));
  assert.ok(l.zeker); assert.equal(M.gegevens(l, VANDAAG).persoon.bsn, "111222333");
  l.verbeterd.add("doc"); assert.equal(M.gegevens(l, VANDAAG).persoon.bsn, undefined);
  const [p1, p2] = paspoort(), g = M.gegevens(M.ontleed(p1, p2!.replace("NLD", "MLD")), VANDAAG); assert.equal(g.persoon.nationaliteit, "Nederlandse"); assert.ok(g.twijfel.includes("nationaliteit"));
});
test("strook uit gewone tekstherkenning: leesfouten rechtzetten, nooit gokken", () => {
  for (const [wat, a, b] of [["precies", R1, R2], ["spaties en «", "P< UTO ERIKSSON«ANNA<MARIA <<<<<<<<<<<<<<<<<<<<<", "L898902C36 UTO7408122F1204159ZE184226B<<<<<<10"], ["te kort", R1.slice(0, 40), R2.replace("B<<<<<1", "B<<<<1")], ["O voor 0 en een losse K", R1.replace("<<<<<<<<<<<<<<<<<<<", "<<<<<<<K<<<<<<<<<<<"), R2.replace("7408122", "74O8122")]] as const) assert.deepEqual(regels(lees("Republiek", a, b, "x")), [R1, R2], wat);
  assert.equal(lees(R1, R2.replace("7408122", "7408X22")), null); assert.equal(lees(R1, "Y393939X3" + ((cc("Y393939X3") + 3) % 10) + R2.slice(10)), null);
  const [p1, p2] = paspoort() as [string, string]; assert.equal(lees(`V${p1.slice(1)}`, p2), null, "een visum is geen paspoort");
  const zonder = lees(p1.slice(1), p2); assert.equal(regels(zonder)[1], p2); assert.ok(zonder.naamTwijfel && !zonder.zeker);
  const jk = lees(...paspoort("NXC4R7K12", "DE<VRIES<<JAN<KEES")); assert.ok(jk.zeker); assert.equal(M.gegevens(jk, VANDAAG).persoon.voornamen, "Jan Kees");
  assert.ok(lees(...TD1).zeker); assert.equal(M.gegevens(lees("I<UTOD23145890 7«<<<<<<<<<<<<", "74O8122F1204159UTO<<<<<<<<<<<6", "ERIKSSON«ANNA<MARIA<<<<<<<<<<<KK"), VANDAAG).document.document, "D23145890");
  assert.deepEqual(M.alsRegels([{ tekst: R2.slice(20), x0: 500, y0: 210, x1: 900, y1: 240 }, { tekst: R1, x0: 0, y0: 150, x1: 900, y1: 180 }, { tekst: R2.slice(0, 20), x0: 0, y0: 212, x1: 480, y1: 242 }]), [R1, R2]);
});
test("strook uit tekst: een verwisseling die het controlecijfer niet ziet blijft een voorstel; willekeur is nooit een strook", () => {
  assert.equal(cc("NXG1R7K12"), cc("NX61R7K12")); const goed = () => lees(...paspoort("NX61R7K12")), fout = () => lees(...paspoort("NXG1R7K12"));
  assert.ok(M.kiesLezing([fout()]).verbeterd.has("doc")); assert.ok(M.kiesLezing([fout(), goed()]).verbeterd.has("doc")); assert.ok(M.kiesLezing([goed(), goed()]).zeker); assert.ok(M.bevestigd([goed(), goed()]) && !M.bevestigd([goed(), fout()]));
  let z = 7; const w = () => M.ALFABET[(z = (z * 1103515245 + 12345) % 2147483648) % 37]; const rij = (n: number) => Array.from({ length: n }, w).join("");
  for (let i = 0; i < 300; i++) assert.equal(lees(`P<${rij(42)}`, rij(44)), null);
});
test("strook uit een foto: recht, scheef, klein en gedraaid", async () => {
  const foto = async (n: string) => { const { data, info } = await sharp(`test/helpers/strook/${n}.jpg`).ensureAlpha().raw().toBuffer({ resolveWithObject: true }); return B.leesStrook(B.grijs({ data, width: info.width, height: info.height })); };
  for (const [n, kwart] of [["td1-scheef", 0], ["td1-klein", 0], ["td1-gedraaid", 3]] as const) {
    const l = await foto(n), g = M.gegevens(l, VANDAAG); assert.ok(l.zeker, n); assert.equal(l.kwart, kwart);
    assert.deepEqual([g.document.document, g.document.geldig, g.persoon.naam, g.persoon.voornamen, g.persoon.nationaliteit], ["NX7P41KD9", "2031-06-11", "Jansen", "Zoe Anna", "Nederlandse"], n);
  }
  const p = M.gegevens(await foto("td3-paspoort"), VANDAAG); assert.deepEqual([p.document.documentsoort, p.document.document, p.persoon.naam], ["paspoort", "NW3RP8K25", "de Vries"]);
  assert.equal(await foto("zonder-strook"), null);
});

const kaart = (...t: string[]) => t.map((tekst, i) => ({ tekst, zeker: 96, x0: 20, y0: i * 40, x1: 700, y1: i * 40 + 30 })), rij = (...t: string[]) => R.leesRijbewijs(kaart(...t), VANDAAG);
const ONDER = "D1NLD150949621115M2Z6KC47X2W71";
test("rijbewijs: genummerde velden", () => {
  let r = rij("NEDERLAND RIJBEWIJS", "1. DE VRIES", "2. ANNA JOSEFINA", "3. 01.02.1980 ROTTERDAM", "4a. 03.04.2020 4b. 03.04.2030", "4c. RDW", "5. 0123456789", "9. AM/B/BE");
  assert.deepEqual(r.document, { documentsoort: "rijbewijs", afgifte: "2020-04-03", geldig: "2030-04-03", afgegevenDoor: "RDW", document: "0123456789", categorieen: "AM, B, BE" }); assert.deepEqual(r.persoon, { naam: "DE VRIES", voornamen: "ANNA JOSEFINA", geboortedatum: "1980-02-01" });
  assert.equal(R.datum("31.02.2024"), ""); assert.equal(R.datum("29.02.2024"), "2024-02-29"); assert.equal(R.datum("O1.02.1980"), ""); assert.equal(R.categorieen("BLAUW"), "");
  r = rij("DRIVING LICENCE", "1. O’NEILL", "2. ÉVA", "3. 2-3-1979", "4b. 2-3-2031", "5. DVL123456789"); assert.deepEqual(r.persoon, { naam: "O’NEILL", voornamen: "ÉVA", geboortedatum: "1979-03-02" });
  assert.equal(rij("BESTELBON", "1. DE VRIES", "2. ANNA", "3. 01.02.1980", "5. 0123456789"), null); assert.equal(rij("RIJBEWIJS", "1. DE VRIES"), null);
  r = rij("RIJBEWIJS", "1. DE VRIES", "3. 01.02.2030", "4a. 01.01.2024", "4b. 01.01.2020", "5. 0123456789"); assert.ok(!r.persoon.geboortedatum && !r.document.geldig);
});
test("rijbewijs: regel onderaan, datums op hun afstand, en twijfel", () => {
  let r = rij("RIJBEWIJS", "DE VRIES", "ANNA", "17.02.1981 AMSTERDAM", "01.11.2014", "BURG. VAN AMSTERDAM", "01.11.2024", "5094962111", ONDER);
  assert.deepEqual([r.document.document, r.document.geldig, r.document.afgifte, r.persoon.geboortedatum], ["5094962111", "2024-11-01", "2014-11-01", "1981-02-17"]); assert.ok(!r.twijfel.includes("document") && r.twijfel.includes("geldig") && r.twijfel.includes("geboortedatum"));
  assert.equal(rij("RIJBEWIJS", "D1NLD15O9496211I5M2Z6KC47X2W71").document.document, "5094962111");
  assert.ok(rij(ONDER.slice(0, 29) + "9", "RIJBEWIJS", "1. DE VRIES", "3. 17.02.1981").twijfel.includes("document"));
  r = rij("RIJBEWIJS", "1. DE VRIES", "3. 17.02.1981", "5. 5094962112", ONDER); assert.equal(r.document.document, "5094962111"); assert.ok(r.twijfel.includes("document"));
  r = rij("AM 01.03.1997 01.03.2027", "B 12.05.2001 12.05.2031", ONDER); assert.ok(!r.persoon.geboortedatum && !r.document.geldig, "achterkant: datums per categorie");
  assert.ok(R.looptijd("2014-11-01", "2024-10-31") && R.looptijd("2020-02-29", "2030-02-28") && !R.looptijd("2014-11-01", "2021-11-01"));
  const m = R.samen({ document: { documentsoort: "rijbewijs", document: "1" }, persoon: {}, twijfel: ["document"] }, { document: { documentsoort: "rijbewijs", document: "2", geldig: "2030-01-01" }, persoon: {}, twijfel: [] }); assert.deepEqual([m.document.document, m.document.geldig, m.twijfel], ["2", "2030-01-01", []]);
});
