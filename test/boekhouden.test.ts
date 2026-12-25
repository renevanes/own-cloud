/** Facturen naar een boekhoudpakket: wat er heen gaat, niets dubbel, en wat er gebeurt als het pakket nee zegt. Tegen een nagebootste Moneybird. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepMoneybird } from "./helpers/moneybird.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "boekhouden-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { drainBoekhouden, splits } = await import("../src/boekhouden/index.js");
const { MONEYBIRD } = await import("../src/boekhouden/moneybird.js");
const tarief = await import("../src/boekhouden/tarief.js"), kiesTarief = (...a: [Parameters<typeof tarief.kiesTarief>[0], "verkoop" | "inkoop", Parameters<typeof tarief.kiesTarief>[2]]) => tarief.kiesTarief(...a, "Moneybird").id;
const { drainInkoop } = await import("../src/inkoop/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, mb: Awaited<ReturnType<typeof nepMoneybird>>, token = "", lid = "", klant = "", kop = "";
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${t}` } });
const doe = async (method: string, url: string, body?: unknown, code = 200, t = token) => { const r = await call(method, url, body, t); assert.equal(r.statusCode, code, r.body); return r.json(); };
const DAG = new Date().toISOString().slice(0, 10), stuur = () => doe("POST", "/api/boekhouden/stuur");
const factuur = async (regels: object[], soort = "hoog") => { const f = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${f.id}`, { datum: DAG, regels: regels.map((r) => ({ tekst: "Werk", aantal: 10000, eenheid: "uur", prijs: 10000, btw: soort, ...r })) }); return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: DAG }); };
let n = 0;
/** Een nagekeken factuur van een leverancier, met een pdf. */
async function inkoop(leverancier: string, incl: number, btw: number | null) {
  const { map } = await doe("POST", "/api/inkoop/binnen", {}), naam = `bon${++n}.pdf`;
  await app.inject({ method: "POST", url: `/api/bestanden/upload?map=${map}`, headers: { authorization: `Bearer ${token}`, "content-type": "multipart/form-data; boundary=x" }, payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 ${n}\r\n--x--\r\n` });
  const f = db.prepare("SELECT id, sha256 FROM files WHERE name = ?").get(naam) as { id: number; sha256: string }; db.prepare("INSERT OR REPLACE INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,1,?,'done','Een bon',1,1)").run(f.id, f.sha256); await drainInkoop(5000);
  const i = (await doe("GET", "/api/inkoop?wat=nieuw")).items.at(-1); return doe("POST", `/api/inkoop/${i.id}/goed`, { leverancier, nummer: `L-${n}`, datum: DAG, incl, btw });
}

before(async () => {
  mb = await nepMoneybird(); MONEYBIRD.basis = mb.basis; lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bestaande Klant BV" })).id; await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Dorp 1", postcode: "1234 AB", plaats: "Zeist" });
});
after(async () => { lokaalVoorTests(false); await app.close(); mb.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("van totaal en btw naar tarieven", () => {
  assert.deepEqual(splits(12100, 2100), [{ excl: 10000, btw: "hoog" }]); assert.deepEqual(splits(-10900, -900), [{ excl: -10000, btw: "laag" }]); assert.deepEqual(splits(5000, null), [{ excl: 5000, btw: "geen" }]);
  assert.deepEqual(splits(23000, 3000), [{ excl: 10000, btw: "hoog" }, { excl: 10000, btw: "laag" }]);
  assert.deepEqual(splits(22100, 2100 - 1000), [{ excl: 5238, btw: "hoog" }, { excl: 15762, btw: "nul" }]); assert.throws(() => splits(10000, 5000), /past niet/);
  for (let i = 1; i < 3000; i += 7) for (const p of [21, 9]) { const btw = Math.round((i * p) / 100); if (btw) assert.equal(splits(i + btw, btw).reduce((s, r) => s + r.excl, 0), i); }
});
test("een tarief zonder btw kiezen we alleen als de naam klopt", () => {
  const t = (id: string, name: string, percentage: number) => ({ id, name, percentage, tax_rate_type: "x", country: null, active: true }), l = [t("a", "Btw verlegd", 0), t("b", "0% btw", 0), t("c", "Export buiten de EU", 0), t("d", "21% btw", 21), t("e", "Vrijgesteld van btw", 0)];
  assert.deepEqual((["nul", "verlegd", "export", "hoog", "vrij"] as const).map((btw) => kiesTarief(l, "verkoop", { btw, land: "NL" })), ["b", "a", "c", "d", "e"]); assert.equal(kiesTarief(l, "inkoop", { btw: "verlegd", land: "US" }), "c");
  assert.throws(() => kiesTarief(l, "verkoop", { btw: "eu", land: "DE" }), /geen btw-tarief/);
});

test("koppelen: een foute sleutel, meer administraties, en alleen je eigen koppeling", async () => {
  assert.match((await doe("POST", "/api/koppelingen", { dienst: "moneybird", velden: { sleutel: "fout" } }, 400)).error, /neemt deze sleutel niet aan/);
  mb.staat.administraties.push({ id: "222", name: "Andere" }); assert.match((await doe("POST", "/api/koppelingen", { dienst: "moneybird", velden: { sleutel: "goede-sleutel" } }, 400)).error, /Mijn zaak 111, Andere 222/); mb.staat.administraties.pop();
  const k = await doe("POST", "/api/koppelingen", { dienst: "moneybird", velden: { sleutel: "goede-sleutel" } }); kop = k.id; assert.equal(k.naam, "Moneybird, Mijn zaak");
  assert.equal((await doe("GET", "/api/boekhouden")).keuze, null); await doe("POST", "/api/boekhouden/stuur", undefined, 409);
  assert.notEqual((await call("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: false }, lid)).statusCode, 200);
});

test("oversturen: facturen, correcties en leveranciers met de pdf erbij, en nooit dubbel", async () => {
  await factuur([{}, { prijs: 5000, btw: "laag" }]); await inkoop("Kantoorshop", 12100, 2100); await inkoop("Verzekeraar", 5000, null);
  let s = await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: false }); assert.deepEqual([s.verkoop, s.inkoop, s.over], [1, 2, 0]);
  await drainBoekhouden(); assert.equal(mb.staat.boekingen.length, 0, "niet vanzelf zolang het uit staat");
  const r = await stuur(); assert.deepEqual([r.gedaan, r.mis, r.stand.verkoop, r.stand.inkoop, r.stand.over], [3, 0, 0, 0, 3], JSON.stringify(r));
  const [v, i, z] = mb.staat.boekingen; assert.equal(v.contact_id, "c1", "de klant stond er al"); assert.deepEqual(v.details_attributes.map((d) => [d.price, d.tax_rate_id]), [["100.00", "v21"], ["50.00", "v9"]]);
  assert.equal(v.prices_are_incl_tax, false); assert.equal(v.date, DAG); assert.equal(v.pdf.length, 1); assert.ok(!v.pdf[0].includes("geen pdf")); assert.deepEqual([i.details_attributes[0].tax_rate_id, z.details_attributes[0].tax_rate_id], ["i21", "i0"]); assert.equal(i.pdf.length, 1);
  const eerst = mb.staat.verzoeken; assert.equal((await stuur()).gedaan, 0); assert.equal(mb.staat.verzoeken, eerst); assert.equal(mb.staat.boekingen.length, 3);
  // Een nieuwe sleutel voor dezelfde administratie: wat er al is, gaat niet nog eens.
  await doe("DELETE", `/api/koppelingen/${kop}`); kop = (await doe("POST", "/api/koppelingen", { dienst: "moneybird", velden: { sleutel: "goede-sleutel" } })).id;
  s = await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: false }); assert.equal(s.over, 3); assert.equal(s.verkoop + s.inkoop, 0);
});

test("een storing, een weigering en een pdf die niet meekomt: opnieuw proberen maakt geen dubbele", async () => {
  const f = await factuur([{}]), tel = () => mb.staat.boekingen.filter((b) => b.reference === f.nummer).length;
  mb.staat.storing = "wacht"; let r = await stuur(); assert.deepEqual([r.wacht, r.mis, tel()], [42, 0, 0]);
  mb.staat.storing = "weigert"; r = await stuur(); assert.equal(r.mis, 1); assert.match(r.stand.fouten[0].fout, /contact is niet goed/);
  mb.staat.storing = "stil"; r = await stuur(); assert.equal(r.mis, 1); assert.equal(tel(), 1, "wel aangekomen, maar geen antwoord");
  mb.staat.storing = "pdf"; r = await stuur(); assert.equal(tel(), 1); assert.equal(r.stand.verkoop, 1, "de pdf mist nog");
  mb.staat.storing = ""; r = await stuur(); assert.deepEqual([r.gedaan, tel(), r.stand.verkoop, r.stand.fouten.length], [1, 1, 0, 0]);
});

test("vanzelf: nieuwe gaan mee, een mislukte pas na een wijziging, en een gewijzigde factuur zeggen we", async () => {
  await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: true });
  mb.staat.storing = "weigert"; const i = await inkoop("Drukkerij", 10900, 900); await drainBoekhouden(); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'werk.boekhouden'").pluck().get(), 1);
  mb.staat.storing = ""; const voor = mb.staat.boekingen.length; await drainBoekhouden(); assert.equal(mb.staat.boekingen.length, voor, "niet elke vijf minuten hetzelfde proberen");
  await doe("PATCH", `/api/inkoop/${i.id}`, { nummer: "L-99" }); await drainBoekhouden(); assert.equal(mb.staat.boekingen.length, voor + 1); assert.equal((await doe("GET", "/api/boekhouden")).anders.length, 0);
  await doe("PATCH", `/api/inkoop/${i.id}`, { incl: 21800, btw: 1800 }); const s = await doe("GET", "/api/boekhouden"); assert.equal(s.anders[0].naam, "Drukkerij"); assert.match(s.anders[0].adres, /^https:\/\/moneybird\.com\/111\//);
});
