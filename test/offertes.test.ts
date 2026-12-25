/** Offertes met akkoord via een link, facturen die zich herhalen, vaste producten en bonnen doorberekenen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "offertes-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { herhaalRonde, verder, vul } = await import("../src/facturen/herhalen.js");
const { mijnDeellinks } = await import("../src/deellinks.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", lid = "", klant = "";
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (code: number, method: string, url: string, body?: unknown, token = eigenaar) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, r.body); return r.json().error as string; };
const bezoek = (url: string, form?: Record<string, string>) => app.inject({ method: form ? "POST" : "GET", url, ...(form ? { payload: new URLSearchParams(form).toString(), headers: { "content-type": "application/x-www-form-urlencoded" } } : {}) });
const NU = new Date().toISOString().slice(0, 10), regel = (o: object = {}) => ({ tekst: "Ontwerp", aantal: 100000, eenheid: "uur", prijs: 9000, btw: "hoog", ...o });
const offerte = async (regels = [regel()]) => { const o = await doe("POST", "/api/offertes", { klant }); await doe("PATCH", `/api/offertes/${o.id}`, { regels }); return doe("POST", `/api/offertes/${o.id}/klaar`, { vandaag: NU }); };
const pad = (link: string) => new URL(link).pathname;

before(async () => {
  app = await buildApp(); await app.ready(); setPassword("wachtwoord-lang-genoeg"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  await doe("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false }); lid = (await doe("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  await doe("PUT", "/api/facturen/bedrijf", { naam: "Proef <Bedrijf>", straat: "Weg 1", postcode: "1234 AB", plaats: "Utrecht", kvk: "12345678", btw: "NL123456789B01", iban: "NL91ABNA0417164300" });
  klant = (await doe("POST", "/api/klanten", { naam: "Bakkerij Jansen", adressen: ["info@jansen.test"] })).id;
});
beforeEach(() => { for (const t of ["offertes", "facturen", "factuur_bron", "factuur_herhalen", "producten", "inkoop", "inkoop_door", "meldingen", "uren", "klant_projecten"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("file_links", "on"); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een offerte: concept, klaar met een eigen nummer, en daarna vast tot je hem weer openzet", async () => {
  const leeg = await doe("POST", "/api/offertes", { klant }); assert.match(await fout(400, "POST", `/api/offertes/${leeg.id}/klaar`, { vandaag: NU }), /minstens één regel op de offerte/);
  const o = await offerte(); assert.equal(o.nummer, `O${NU.slice(0, 4)}-0001`); assert.equal(o.incl, 108900); assert.equal(o.status, "open"); assert.match(o.mail.tekst, /offerte O/); assert.ok(o.mail.tekst.includes(o.link));
  await fout(409, "PATCH", `/api/offertes/${o.id}`, { tekst: "x" }); await fout(404, "GET", `/api/offertes/${o.id}`, undefined, lid);
  const pdf = await call("GET", `/api/offertes/${o.id}/pdf`); assert.equal(pdf.rawPayload.subarray(0, 5).toString(), "%PDF-");
  await doe("POST", `/api/offertes/${o.id}/open`); assert.equal((await bezoek(pad(o.link))).statusCode, 404, "de oude link werkt niet meer"); const weer = await doe("POST", `/api/offertes/${o.id}/klaar`, { vandaag: NU }); assert.equal(weer.nummer, o.nummer); assert.notEqual(weer.link, o.link);
});

test("akkoord via de link: één antwoord telt, met een melding, en daarna factuur en project", async () => {
  const o = await offerte([regel(), regel({ tekst: "Hosting", aantal: 10000, eenheid: "stuk", prijs: 5000 })]), url = pad(o.link), p = await bezoek(url);
  assert.equal(p.statusCode, 200); assert.ok(p.body.includes("Proef &lt;Bedrijf&gt;")); assert.ok(!p.body.includes("<script")); assert.equal((await bezoek(`${url}/offerte.pdf`)).headers["content-type"], "application/pdf"); assert.equal(mijnDeellinks(1).filter((l) => l.soort === "offerte").length, 1);
  assert.equal((await bezoek(url, { antwoord: "ja", naam: "" })).statusCode, 400); assert.equal((await bezoek(url, { antwoord: "ja", naam: "Bot", website: "x" })).statusCode, 400);
  assert.equal((await bezoek(url, { antwoord: "ja", naam: "Jan <b>", bericht: "Graag in maart" })).statusCode, 303); await bezoek(url, { antwoord: "nee", naam: "Piet" });
  const na = await doe("GET", `/api/offertes/${o.id}`); assert.deepEqual([na.status, na.door, na.bericht], ["akkoord", "Jan <b>", "Graag in maart"]); assert.deepEqual(db.prepare("SELECT soort, link FROM meldingen").all(), [{ soort: "werk.offerte", link: `werk/offerte/${o.id}` }]);
  const f = await doe("POST", `/api/offertes/${o.id}/factuur`); assert.equal((await doe("POST", `/api/offertes/${o.id}/factuur`)).factuur, f.factuur, "nooit twee keer"); const fac = await doe("GET", `/api/facturen/${f.factuur}`); assert.equal(fac.excl, 95000); assert.equal(fac.kenmerk, o.nummer);
  await doe("POST", `/api/offertes/${o.id}/project`); assert.deepEqual(db.prepare("SELECT naam, budget, tarief FROM klant_projecten").all(), [{ naam: "Ontwerp", budget: 600, tarief: 9000 }]); await fout(409, "POST", `/api/offertes/${o.id}/open`);
});

test("de link werkt niet als hij verlopen is, ingetrokken, of als delen uit staat", async () => {
  const o = await offerte(), url = pad(o.link);
  db.prepare("UPDATE offertes SET geldig_tot = '2020-01-01'").run(); assert.match((await bezoek(url)).body, /verlopen/); await bezoek(url, { antwoord: "ja", naam: "Jan" }); assert.equal((await doe("GET", `/api/offertes/${o.id}`)).status, "open");
  setSetting("file_links", "off"); assert.equal((await bezoek(url)).statusCode, 404); assert.equal((await doe("GET", `/api/offertes/${o.id}`)).link, null); setSetting("file_links", "on");
  await doe("DELETE", `/api/offertes/${o.id}/link`); assert.equal((await bezoek(url)).statusCode, 404); assert.equal((await doe("POST", `/api/offertes/${o.id}/antwoord`, { akkoord: false })).status, "nee");
});

test("herhalen: elke maand een concept, ook op de 31e, met de maand in de tekst en open uren erbij", async () => {
  assert.equal(verder("2027-01-31", "maand", 31), "2027-02-28"); assert.equal(verder("2027-02-28", "maand", 31), "2027-03-31"); assert.equal(verder("2028-02-29", "jaar", 29), "2029-02-28"); assert.equal(verder("2027-11-30", "kwartaal", 30), "2028-02-29"); assert.equal(vul("Hosting {maand} {jaar}, K{kwartaal}", "2027-03-01", "nl"), "Hosting maart 2027, K1");
  await doe("POST", "/api/uren", { klant, dag: "2027-01-10", minuten: 60, tekst: "Bellen" });
  const h = await doe("POST", "/api/facturen-herhalen", { klant, regels: [regel({ tekst: "Hosting {maand}", aantal: 10000, eenheid: "stuk", prijs: 2500 })], elke: "maand", volgende: "2027-01-31", uren: true }), op = (d: string) => herhaalRonde(Date.parse(`${d}T10:00:00Z`));
  op("2027-01-30"); assert.equal(db.prepare("SELECT COUNT(*) FROM facturen").pluck().get(), 0); op("2027-01-31"); op("2027-01-31"); let f = db.prepare("SELECT * FROM facturen").all() as { regels: string; definitief: null; van: string; tot: string }[]; assert.equal(f.length, 1); assert.equal(f[0].definitief, null); assert.deepEqual(JSON.parse(f[0].regels).map((r: { tekst: string }) => r.tekst), ["Hosting januari", "Bellen"]); assert.equal(f[0].tot, "2027-02-27");
  op("2027-03-31"); assert.equal(db.prepare("SELECT COUNT(*) FROM facturen").pluck().get(), 3); assert.equal((await doe("GET", "/api/facturen-herhalen")).items[0].volgende, "2027-04-30"); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), 2);
  await doe("PATCH", `/api/facturen-herhalen/${h.id}`, { aan: false }); op("2027-06-01"); assert.equal(db.prepare("SELECT COUNT(*) FROM facturen").pluck().get(), 3); await fout(404, "DELETE", `/api/facturen-herhalen/${h.id}`, undefined, lid); await doe("DELETE", `/api/facturen-herhalen/${h.id}`);
});

test("producten zijn van jou, en een bon doorberekenen komt één keer op de factuur", async () => {
  const id = crypto.randomUUID(), p = { naam: "Hosting", eenheid: "maand", prijs: 2500, btw: "hoog" }; assert.equal((await doe("PUT", `/api/producten/${id}`, p)).items.length, 1); await fout(404, "PUT", `/api/producten/${id}`, p, lid); assert.equal((await doe("GET", "/api/producten", undefined, lid)).items.length, 0); assert.equal((await doe("DELETE", `/api/producten/${id}`)).items.length, 0);
  const i = crypto.randomUUID(); db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier,datum,incl,btw,gemaakt,gewijzigd) VALUES (?,1,'bestand',1,'x.pdf','goed','Drukker','2027-01-05',12100,2100,1,1)").run(i);
  await fout(404, "PUT", `/api/inkoop/${i}/doorberekenen`, { klant, bedrag: 10000, tekst: "Drukwerk" }, lid); await doe("PUT", `/api/inkoop/${i}/doorberekenen`, { klant, bedrag: 10000, tekst: "Drukwerk" }); assert.equal((await doe("GET", `/api/inkoop/${i}`)).door.tekst, "Drukwerk");
  const open = await doe("GET", `/api/facturen/open?klant=${klant}`); assert.deepEqual(open.items.map((x: { soort: string; bedrag: number }) => [x.soort, x.bedrag]), [["bon", 10000]]);
  const f = await doe("POST", "/api/facturen", { klant, tot: "2027-01-31" }); assert.equal(f.excl, 10000); assert.deepEqual([f.regels[0].tekst, f.regels[0].aantal, f.regels[0].eenheid], ["Drukwerk", 10000, "stuk"]); assert.match(await fout(409, "DELETE", `/api/inkoop/${i}/doorberekenen`), /al op een factuur/);
  await doe("DELETE", `/api/facturen/${f.id}`); await doe("DELETE", `/api/inkoop/${i}/doorberekenen`); assert.equal((await doe("GET", `/api/facturen/open?klant=${klant}`)).items.length, 0);
});
