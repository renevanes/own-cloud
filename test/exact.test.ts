/** Exact Online: zelf aanmelden, een toegang die elke keer wisselt, en boeken zonder dubbele. Tegen een nagebootste Exact. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepExact } from "./helpers/exact.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "exact-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { EXACT } = await import("../src/boekhouden/exact.js");
const { drainBoekhouden } = await import("../src/boekhouden/index.js");
const { koppeling } = await import("../src/koppelingen/index.js"), { dicht, veldenVan } = await import("../src/koppelingen/basis.js");
const { houdAangemeld } = await import("../src/koppelingen/aanmelden.js");
const { drainInkoop } = await import("../src/inkoop/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, ex: Awaited<ReturnType<typeof nepExact>>, token = "", klant = "", kop = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const pagina = (url: string) => app.inject({ method: "GET", url }), codeOp = (h: string) => /<h2>([\d ]+)<\/h2>/.exec(h)![1];
const DAG = new Date().toISOString().slice(0, 10), stuur = () => doe("POST", "/api/boekhouden/stuur"), staat = () => ex.staat;
const factuur = async (regels: object[]) => { const f = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${f.id}`, { datum: DAG, regels: regels.map((r) => ({ tekst: "Werk", aantal: 10000, eenheid: "uur", prijs: 10000, btw: "hoog", ...r })) }); return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: DAG }); };
let n = 0;
async function inkoop(leverancier: string, incl: number, btw: number | null) {
  const { map } = await doe("POST", "/api/inkoop/binnen", {}), naam = `bon${++n}.pdf`;
  await app.inject({ method: "POST", url: `/api/bestanden/upload?map=${map}`, headers: { authorization: `Bearer ${token}`, "content-type": "multipart/form-data; boundary=x" }, payload: `--x\r\nContent-Disposition: form-data; name="file"; filename="${naam}"\r\nContent-Type: application/pdf\r\n\r\n%PDF-1.4 ${n}\r\n--x--\r\n` });
  const f = db.prepare("SELECT id, sha256 FROM files WHERE name = ?").get(naam) as { id: number; sha256: string }; db.prepare("INSERT OR REPLACE INTO file_text (file_id,user_id,sha256,status,text,created,updated) VALUES (?,1,?,'done','Een bon',1,1)").run(f.id, f.sha256); await drainInkoop(5000);
  const i = (await doe("GET", "/api/inkoop?wat=nieuw")).items.at(-1); return doe("POST", `/api/inkoop/${i.id}/goed`, { leverancier, nummer: `L-${n}`, datum: DAG, incl, btw });
}
const rij = () => db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(kop) as { id: string; velden: string; fout: string | null };
const zetTot = (tot: number) => db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(kop, { ...veldenVan(rij()), _tot: String(tot) }), kop);
async function meldAan() { const { adres } = await doe("POST", `/api/koppelingen/${kop}/aanmelden`); const p = await pagina(ex.log(adres)); assert.equal(p.statusCode, 200, p.body); return { adres, code: codeOp(p.body) }; }

before(async () => {
  ex = await nepExact(); EXACT.basis = ex.basis; lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Studio", straat: "Kerkstraat 5", postcode: "3511 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91 ABNA 0417 1643 00" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bestaande Klant BV" })).id; await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Dorp 1", postcode: "1234 AB", plaats: "Zeist" });
});
after(async () => { lokaalVoorTests(false); await app.close(); ex.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("aanmelden: terug in een browser zonder inlog, en pas klaar met de code van die pagina", async () => {
  const k = await doe("POST", "/api/koppelingen", { dienst: "exact", velden: { id: "app-1", geheim: staat().geheim } }); kop = k.id; assert.equal(k.aanmelden, true); assert.match(k.fout, /Meld je nog aan/);
  await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: false }, 400); assert.equal((await doe("GET", "/api/koppelingen")).terug, "https://cloud.huis.test/api/koppelingen/terug");
  assert.equal((await pagina("/api/koppelingen/terug?code=x&state=verzonnen")).statusCode, 400);
  const { adres, code } = await meldAan(), u = new URL(adres); assert.equal(u.pathname, "/api/oauth2/auth"); assert.equal(u.searchParams.get("client_id"), "app-1"); assert.ok(!adres.includes(staat().geheim));
  assert.equal(veldenVan(rij())._toegang, undefined, "zonder code gebeurt er niets"); await doe("POST", `/api/koppelingen/${kop}/afronden`, { code: code === "000 000" ? "111111" : "000000" }, 400);
  const af = await doe("POST", `/api/koppelingen/${kop}/afronden`, { code }); assert.deepEqual([af.naam, af.fout, af.aanmelden], ["Exact Online, Mijn zaak", null, false]); assert.ok(!JSON.stringify(af).includes(staat().toegang));
  await doe("POST", `/api/koppelingen/${kop}/afronden`, { code }, 400);
  // Vijf keer raden en de aanmelding vervalt.
  const twee = await meldAan(), fout = twee.code === "000 000" ? "111111" : "000000"; for (let i = 0; i < 5; i++) await doe("POST", `/api/koppelingen/${kop}/afronden`, { code: fout }, 400); await doe("POST", `/api/koppelingen/${kop}/afronden`, { code: twee.code }, 400);
  const drie = await meldAan(); await doe("POST", `/api/koppelingen/${kop}/afronden`, { code: drie.code });
});

test("de toegang: een keer vernieuwen, ook als er veel tegelijk gebeurt, en bewaren", async () => {
  const haal = () => koppeling(1, kop).haal(`${EXACT.basis}/api/v1/current/Me`), eerst = staat().vernieuwd;
  assert.ok((await haal()).ok); assert.equal(staat().vernieuwd, eerst, "nog geldig: niet te vroeg vernieuwen");
  zetTot(Date.now() + 1000); const oud = koppeling(1, kop); assert.ok((await Promise.all([haal(), haal(), haal()])).every((r) => r.ok)); assert.equal(staat().vernieuwd, eerst + 1); assert.equal(veldenVan(rij())._vernieuw, staat().vernieuw);
  assert.ok((await oud.haal(`${EXACT.basis}/api/v1/current/Me`)).ok, "wie al bezig was neemt de nieuwe over");
  await houdAangemeld(); assert.equal(staat().vernieuwd, eerst + 1); zetTot(Date.now() - 2 * 864e5); await houdAangemeld(); assert.equal(staat().vernieuwd, eerst + 2);
  await doe("PATCH", `/api/koppelingen/${kop}`, { velden: { id: "app-1", geheim: "", administratie: "2" } }); assert.equal(rij().fout, null); assert.equal(await (async () => (await doe("PATCH", `/api/koppelingen/${kop}`, { velden: { id: "app-1", geheim: "", administratie: "99" } }, 400)).error)(), "Je hebt geen toegang tot die administratie");
  await doe("PATCH", `/api/koppelingen/${kop}`, { velden: { id: "app-1", geheim: "", administratie: "" } });
});

test("boeken: rekeningen voorgesteld, btw uit de goede code, pdf erbij en niets dubbel", async () => {
  const { vragen } = await doe("GET", `/api/boekhouden/keuzes?koppeling=${kop}`); assert.deepEqual(vragen.map((v: { nu: string; lijst: unknown[] }) => [v.nu, v.lijst.length]), [["g-8000", 2], ["g-4900", 3], ["70", 1], ["60", 1]]);
  const f = await factuur([{}, { prijs: 5000, btw: "laag" }]); await inkoop("Kantoorshop", 12100, 2100); await inkoop("Verzekeraar", 5000, null);
  await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: false, keuzes: { kosten: "g-4300", omzet: "verzonnen" } }); const r = await stuur(); assert.deepEqual([r.gedaan, r.mis, r.stand.over], [3, 0, 3], JSON.stringify(r));
  const [v, i, z] = staat().boekingen; assert.deepEqual([v.Type, v.Journal, v.Customer, v.YourRef, v.EntryDate], [20, "70", "r1", f.nummer, DAG]); assert.deepEqual(v.regels.map((x) => [x.GLAccount, x.VATCode, x.AmountFC]), [["g-8000", "2", 100], ["g-8000", "4", 54.5]], "laag bestaat alleen met btw in de prijs");
  assert.equal(staat().relaties[0].Status, "C", "stond er al, nog niet als klant"); assert.deepEqual([i.Type, i.regels[0].GLAccount, i.regels[0].VATCode, z.regels[0].VATCode], [30, "g-4300", "2", "0"]);
  assert.deepEqual(staat().documenten.map((d) => [d.Type, d.bijlagen.length, d.bijlagen.some((b) => b.includes("geen pdf"))]), [[10, 1, false], [20, 1, false], [20, 1, false]]); assert.equal(v.Document, "d1");
  const voor = staat().verzoeken; await stuur(); assert.equal(staat().verzoeken, voor);
});

test("storingen: wachten, geen antwoord, een pdf die niet meekomt, en geen dubbele boeking of document", async () => {
  const f = await factuur([{}]), tel = () => staat().boekingen.filter((b) => b.YourRef === f.nummer).length, docs = staat().documenten.length;
  staat().storing = "wacht"; let r = await stuur(); assert.ok(r.wacht >= 40 && r.wacht <= 42); assert.equal(r.mis, 0);
  staat().storing = "bijlage"; r = await stuur(); assert.deepEqual([r.mis, tel()], [1, 0]);
  staat().storing = "weigert"; r = await stuur(); assert.match(r.stand.fouten[0].fout, /Dagboek is afgesloten/);
  staat().storing = "stil"; r = await stuur(); assert.deepEqual([r.mis, tel()], [1, 1]);
  staat().storing = ""; r = await stuur(); assert.deepEqual([r.gedaan, tel(), staat().documenten.length - docs, r.stand.fouten.length], [1, 1, 1, 0]); assert.equal(staat().documenten.at(-1)!.bijlagen.length, 1);
});

test("een totaal dat niet klopt of steeds dezelfde fout: we stoppen op tijd", async () => {
  await factuur([{}]); await factuur([{}]); staat().storing = "anders"; let r = await stuur(); assert.equal(r.gedaan, 1); assert.equal(r.stand.verkoop, 1); assert.match(r.stand.fouten[0].fout, /totaal is in je boekhoudpakket anders/);
  assert.ok(r.stand.controle.id);
  assert.equal((await stuur()).gedaan, 0);
  await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: true });
  await drainBoekhouden(); await drainBoekhouden();
  assert.equal((await doe("GET", "/api/boekhouden")).verkoop, 1);
  await doe("POST", "/api/boekhouden/controle", { id: "verouderd" }, 409);
  await doe("POST", "/api/boekhouden/controle", { id: r.stand.controle.id });
  staat().storing = ""; await stuur(); for (let i = 0; i < 6; i++) await factuur([{}]);
  staat().storing = "weigert"; r = await stuur(); assert.equal(r.mis, 5); staat().storing = ""; r = await stuur(); assert.equal(r.gedaan, 6);
  // Geen rechten: niet elke vijf minuten opnieuw, want dan blokkeert Exact de app. De aanmelding zelf blijft goed.
  await doe("PUT", "/api/boekhouden", { koppeling: kop, vanaf: DAG, vanzelf: true }); await inkoop("Drukkerij", 10900, 900); staat().storing = "verboden"; await drainBoekhouden(); const mis = staat().mis; await drainBoekhouden(); assert.equal(staat().mis, mis); assert.equal(rij().fout, null); staat().storing = "";
});

test("ingetrokken: we zeggen het een keer en vragen opnieuw aan te melden", async () => {
  staat().vernieuw = "ingetrokken"; zetTot(Date.now()); await assert.rejects(koppeling(1, kop).haal(`${EXACT.basis}/api/v1/current/Me`), /Meld je opnieuw aan/);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.koppeling'").pluck().get(), 1); assert.equal((await doe("GET", "/api/koppelingen")).koppelingen[0].aanmelden, true);
  const { code } = await meldAan(); assert.equal((await doe("POST", `/api/koppelingen/${kop}/afronden`, { code })).fout, null); assert.equal((await doe("GET", "/api/boekhouden")).over > 0, true, "wat er al stond gaat niet nog eens");
  await doe("PATCH", `/api/koppelingen/${kop}`, { velden: { id: "app-2", geheim: "ander" } }); assert.equal(veldenVan(rij())._toegang, undefined);
});
