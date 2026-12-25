/** Geld volgen: te betalen, betalingen bij facturen zetten, btw per kwartaal, herinneringen en meldingen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "geld-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { geldRonde, vergeetGeldRonde } = await import("../src/geld/index.js");
const { periode } = await import("../src/geld/btw.js");
const crypto = await import("node:crypto");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", klant = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const regel = (prijs: number, btw = "hoog") => ({ tekst: "Werk", aantal: 10000, eenheid: "stuk", prijs, btw });
async function factuur(prijs: number, datum = "2027-01-04", btw = "hoog", dagen = 14) {
  const f = await doe("POST", "/api/facturen", { klant }); await doe("PATCH", `/api/facturen/${f.id}`, { datum, dagen, regels: [regel(prijs, btw)] });
  return doe("POST", `/api/facturen/${f.id}/definitief`, { vandaag: datum });
}
function inkoop(o: { naam?: string; nummer?: string; datum?: string; vervalt?: string | null; incl?: number; btw?: number | null; iban?: string; betalen?: string; categorie?: string; status?: string; kenmerk?: string; wie?: number } = {}) {
  const id = crypto.randomUUID(), naam = o.naam ?? "Energie Voorbeeld", wie = o.wie ?? 1; let l = db.prepare("SELECT id FROM leveranciers WHERE naam = ? AND user_id = ?").pluck().get(naam, wie) as string | undefined;
  if (!l) db.prepare("INSERT INTO leveranciers (id,user_id,naam,kenmerken,gemaakt) VALUES (?,?,?,?,1)").run((l = crypto.randomUUID()), wie, naam, JSON.stringify([...(o.iban ? [`i:${o.iban}`] : []), ...(o.kenmerk ? [o.kenmerk] : [])]));
  db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier_id,leverancier,nummer,datum,vervalt,incl,btw,iban,categorie,betalen,gemaakt,gewijzigd) VALUES (?,?,'bestand',?,'x.pdf',?,?,?,?,?,?,?,?,?,?,?,1,1)")
    .run(id, wie, crypto.randomInt(1e9), o.status ?? "goed", l, naam, o.nummer ?? "", o.datum ?? "2027-01-05", o.vervalt === undefined ? "2027-01-20" : o.vervalt, o.incl ?? 12100, o.btw === undefined ? 2100 : o.btw, o.iban ?? "NL91ABNA0417164300", o.categorie ?? "", o.betalen ?? "zelf"); return id;
}
const mt = (...r: [string, string, string, string][]) => Buffer.from([":25:NL20INGB0001234567", ...r.flatMap(([dag, bedrag, naam, tekst]) => [`:61:${dag.slice(2).replace(/-/g, "")}${bedrag.startsWith("-") ? "D" : "C"}${bedrag.replace("-", "")}NTRF`, `:86:/NAME/${naam}/REMI/${tekst}`]), "-"].join("\n"));
const lees = (...r: Parameters<typeof mt>) => doe("POST", "/api/bank", mt(...r));

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken();
  await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Proefbedrijf", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["info@jansen.test"] })).id; await doe("PUT", `/api/klanten/${klant}/factuur`, { straat: "Plein 2", postcode: "1234 AB", plaats: "Utrecht", btw: "NL123456789B01" });
});
beforeEach(() => { for (const t of ["facturen", "factuur_betalingen", "factuur_herinneringen", "inkoop", "leveranciers", "bank_regels", "btw_aangiften", "meldingen", "uren"]) db.prepare(`DELETE FROM ${t}`).run(); vergeetGeldRonde(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("te betalen: alleen wat je zelf overmaakt, het eerste bovenaan, met een QR-code als het IBAN klopt", async () => {
  const b = inkoop({ nummer: "E-2", vervalt: "2027-01-25" }), a = inkoop({ nummer: "E-1", vervalt: "2027-01-10" }); inkoop({ betalen: "vanzelf" }); inkoop({ status: "nieuw" }); const c = inkoop({ naam: "Zonder", iban: "", vervalt: null, datum: "2027-02-01" });
  const { items } = await doe("GET", "/api/geld/betalen"); assert.deepEqual(items.map((x: { id: string }) => x.id), [a, b, c]); assert.deepEqual(items.map((x: { qr: boolean }) => x.qr), [true, true, false]); assert.equal(items[0].gelezen, undefined);
  assert.match((await call("GET", `/api/geld/betalen/${a}/qr.svg`)).body, /^<svg/); await fout(404, "GET", `/api/geld/betalen/${c}/qr.svg`); await fout(404, "GET", `/api/geld/betalen/${a}/qr.svg`, undefined, lid);
  const g = await doe("GET", "/api/geld?vandaag=2027-01-12"); assert.deepEqual(g.betalen, { aantal: 3, bedrag: 36300, laat: 1 });
  db.prepare("UPDATE inkoop SET betaald = '2027-01-12' WHERE id = ?").run(a); assert.equal((await doe("GET", "/api/geld/betalen")).items.length, 2);
});

test("bank: het nummer telt, twee facturen in één betaling ook; na akkoord zijn ze betaald, en terug kan", async () => {
  const f1 = await factuur(10000), f2 = await factuur(5000), e = inkoop({ nummer: "E-2027-9", incl: 4235, btw: 735 });
  const r = await lees(["2027-01-10", "181,50", "JANSEN", `${f1.nummer} en ${f2.nummer}`], ["2027-01-11", "-42,35", "Onbekend", "E-2027-9"], ["2027-01-12", "-9,99", "Supermarkt", "pin"]);
  assert.equal(r.nieuw, 3); assert.equal(r.items[0].voorstel.zeker, true); assert.deepEqual(r.items[0].voorstel.doelen.map((d: { id: string }) => d.id).sort(), [f1.id, f2.id].sort()); assert.equal(r.items[1].voorstel.doelen[0].id, e); assert.equal(r.items[2].voorstel, null);
  assert.equal((await lees(["2027-01-10", "181,50", "JANSEN", `${f1.nummer} en ${f2.nummer}`])).nieuw, 0, "een tweede keer geeft niets dubbel");
  const na = await doe("POST", "/api/bank/goed", { ids: r.items.map((x: { id: string }) => x.id) }); assert.equal(na.gezet, 2); assert.equal(na.items.length, 1);
  assert.equal((await doe("GET", `/api/facturen/${f1.id}`)).open, 0); assert.equal((await doe("GET", `/api/facturen/${f2.id}`)).betalingen[0].dag, "2027-01-10"); assert.equal(db.prepare("SELECT betaald FROM inkoop WHERE id = ?").pluck().get(e), "2027-01-11");
  await doe("POST", "/api/bank/terug", { ids: [r.items[0].id, r.items[1].id] }); assert.equal((await doe("GET", `/api/facturen/${f1.id}`)).open, 12100); assert.equal(db.prepare("SELECT betaald FROM inkoop WHERE id = ?").pluck().get(e), null);
  assert.equal((await doe("POST", "/api/bank/over", { ids: [r.items[2].id] })).items.length, 2);
});

test("bank: een deel, een naam met bedrag, en bij twijfel kiezen wij niet", async () => {
  const f1 = await factuur(10000), f2 = await factuur(10000);
  let r = await lees(["2027-01-10", "121,00", "Bakkerij Jansen", "bedankt"], ["2027-01-11", "50,00", "J", `deel ${f1.nummer}`]);
  assert.equal(r.items[1].voorstel.doelen[0].deel, true); assert.equal(r.items[1].voorstel.zeker, false); assert.equal(r.items[0].voorstel, null, "twee gelijke facturen");
  r = await doe("POST", `/api/bank/${r.items[0].id}/bij`, { wat: "factuur", id: f2.id }); assert.equal(r.items.length, 1); await doe("POST", "/api/bank/goed", { ids: [r.items[0].id] }); assert.equal((await doe("GET", `/api/facturen/${f1.id}`)).open, 7100);
  const e = inkoop({ iban: "BE68539007547034" }); r = await lees(["2027-01-12", "-121,00", "Energie", "termijn"]); assert.equal(r.items[0].voorstel.doelen[0].id, e); assert.deepEqual((await doe("GET", `/api/bank/${r.items[0].id}/keuzes`)).items.map((x: { id: string }) => x.id), [e]);
  assert.match(await fout(400, "POST", `/api/bank/${r.items[0].id}/bij`, { wat: "factuur", id: f1.id }), /andere kant/); await fout(404, "GET", `/api/bank/${r.items[0].id}/keuzes`, undefined, lid);
  assert.match(await fout(400, "POST", "/api/bank", Buffer.from("niets")), /CAMT/); assert.equal((await doe("GET", "/api/bank", undefined, lid)).items.length, 0);
});

test("btw: elk vak, afgerond in je voordeel, zonder btw op eten en met verlegde btw uit het buitenland", async () => {
  assert.deepEqual(periode(2026, 4), { van: "2026-10-01", tot: "2026-12-31", voor: "2027-01-31" }); assert.equal(periode(2027, 1).voor, "2027-04-30");
  await factuur(10099); await factuur(5000, "2027-02-01", "laag"); await factuur(20000, "2027-03-31", "verlegd"); await factuur(7000, "2027-01-08", "vrij"); const weg = await factuur(1000, "2027-04-01");
  const c = await doe("POST", `/api/facturen/${weg.id}/credit`); await doe("PATCH", `/api/facturen/${c.id}`, { datum: "2027-03-30" }); await doe("POST", `/api/facturen/${c.id}/definitief`, { vandaag: "2027-03-30" });
  inkoop({ btw: 2101 }); inkoop({ categorie: "eten", btw: 900 }); inkoop({ naam: "Software Ierland", kenmerk: "b:IE1234567X", incl: 10000, btw: 0 }); inkoop({ naam: "Bon", btw: null }); inkoop({ status: "nieuw" }); inkoop({ datum: "2027-04-01" });
  const b = await doe("GET", "/api/geld/btw?jaar=2027&kwartaal=1"), vak = Object.fromEntries(b.vakken.map((v: { vak: string; omzet: number; btw: number }) => [v.vak, [v.omzet, v.btw]]));
  assert.deepEqual(vak, { "1a": [90, 19], "1b": [50, 4], "1e": [200, 0], "4b": [100, 21], "5b": [0, 43] }); assert.equal(b.saldo, 19 + 4 + 21 - 43);
  assert.deepEqual(b.let, { nakijken: 1, concepten: 0, vreemd: 0, zonderBtw: 1, verlegd: 1, eten: 900, vrij: 7000, export: false });
  const g = await doe("PUT", "/api/geld/btw", { jaar: 2027, kwartaal: 1, gedaan: true, vandaag: "2027-04-10" }); assert.deepEqual(g.gedaan, { dag: "2027-04-10", saldo: 1 }); await factuur(100000, "2027-03-01");
  const later = await doe("GET", "/api/geld/btw?jaar=2027&kwartaal=1"); assert.equal(later.gedaan.saldo, 1); assert.equal(later.saldo, 211);
  assert.equal((await doe("GET", "/api/geld?vandaag=2027-04-10")).btw.kwartaal, 2); await doe("PUT", "/api/geld/btw", { jaar: 2027, kwartaal: 1, gedaan: false, vandaag: "2027-04-10" }); assert.equal((await doe("GET", "/api/geld?vandaag=2027-04-10")).btw.kwartaal, 1);
});

test("een herinnering wordt telkens dringender, en verstuurd blijft staan", async () => {
  const f = await factuur(10000); assert.equal(f.verstuurd, null); assert.match(f.herinnering.tekst, /ontgaan.*€ 121,00/s); assert.match(f.herinnering.onderwerp, /^Herinnering/);
  const a = await doe("POST", `/api/facturen/${f.id}/verstuurd`, { dag: "2027-01-25", herinnering: true }); assert.deepEqual(a.herinnerd, ["2027-01-25"]); assert.ok(a.verstuurd); assert.match(a.herinnering.tekst, /al een herinnering/);
  await doe("POST", `/api/facturen/${f.id}/verstuurd`, { dag: "2027-02-05", herinnering: true }); assert.match((await doe("GET", `/api/facturen/${f.id}`)).herinnering.tekst, /laatste herinnering/); await doe("POST", `/api/facturen/${f.id}/betaald`, { dag: "2027-02-06" }); assert.equal((await doe("GET", `/api/facturen/${f.id}`)).herinnering, null);
});

test("meldingen: te laat, op tijd betalen, btw en uren van vorige maand; elk één keer", async () => {
  await factuur(10000); inkoop({ vervalt: "2027-04-12" }); db.prepare("INSERT INTO uren (id,user_id,klant_id,dag,minuten,tekst,declarabel,gemaakt,gewijzigd) VALUES ('u1',1,?,'2027-03-30',60,'',1,1,1)").run(klant);
  const op = (d: string) => { vergeetGeldRonde(); geldRonde(Date.parse(`${d}T10:00:00Z`)); return (db.prepare("SELECT soort FROM meldingen WHERE user_id = 1 ORDER BY id").pluck().all() as string[]).splice(0); };
  assert.deepEqual(op("2027-01-24"), []); assert.deepEqual(op("2027-01-25"), ["werk.telaat"]); assert.deepEqual(op("2027-01-26"), ["werk.telaat"]);
  assert.deepEqual(op("2027-04-09").slice(1).sort(), ["werk.betalen", "werk.btw", "werk.factureren"]); assert.equal(op("2027-04-26").filter((s) => s === "werk.btw").length, 2);
});
