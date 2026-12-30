/** De storingsdienst: wie wanneer aan de beurt is, wie er een oproep krijgt en wanneer niet, overnemen, en waar we op wijzen. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "storingsdienst-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "baas@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { maakTicket, wijzig } = await import("../src/tickets/opslag.js");
const { loket } = await import("../src/tickets/basis.js");
const { maakBuiten } = await import("../src/tickets/buiten.js");
const { beurten, dienstRonde, dienstVan, letOp, luistert, nuDienst, volgorde } = await import("../src/tickets/dienst.js");
const { lees } = await import("../src/meldingen/instellingen.js");

let app: Awaited<ReturnType<typeof buildApp>>, baas = "", sanne = "", tim = "", eva = "", S = 0, T = 0, E = 0;
const call = (method: string, url: string, payload?: unknown, token = baas) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = baas, code = 200) => { const r = await call(method, `/api/tickets${url}`, body, token); assert.equal(r.statusCode, code, r.body); return r.json() as any; };
const add = async (name: string) => { const id = (await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-wachtwoord-1`, invite: false })).json().user.id as number; return [id, (await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-wachtwoord-1` })).json().token] as [number, string]; };
const U = (s: string) => new Date(s).getTime(), MIN = 6e4, DAG = 864e5;
/** Maandag 11 januari 2027 om 9.00 uur in Nederland (een uur voor op UTC). Vaste dagen in het volgende jaar, zodat de proef elke dag klopt. */
const MA = U("2027-01-11T08:00Z");
const zet = (o: object = {}) => { db.prepare("DELETE FROM ticket_dienst").run(); const d = { mensen: [S, T, E], elke: "week", dag: 1, tijd: 540, begin: MA + 36e5, wanneer: "buiten", vanaf: 2, verder: 15, buiten: 1, sinds: 0, ...o }; db.prepare("INSERT INTO ticket_dienst (loket, aan, mensen, elke, dag, tijd, begin, wanneer, vanaf, verder, buiten, sinds, gewijzigd) VALUES (1,1,?,?,?,?,?,?,?,?,?,?,0)").run(JSON.stringify(d.mensen), d.elke, d.dag, d.tijd, d.begin, d.wanneer, d.vanaf, d.verder, d.buiten, d.sinds); return dienstVan(1)!; };
const oproepen = (wie: number) => db.prepare("SELECT tekst FROM meldingen WHERE user_id = ? AND soort = 'team.oproep' ORDER BY id").pluck().all(wie) as string[];
const stuk = (nu: number, o: object = {}) => maakTicket(E, { titel: "Kassa stuk", soort: "storing", loket: 1, haast: 1, ...o }, undefined, nu);

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); baas = createToken(); await call("PUT", "/api/gebruik", { soort: "bedrijf" }); [S, sanne] = await add("Sanne"); [T, tim] = await add("Tim"); [E, eva] = await add("Eva");
  await doe("GET", "/stand"); const groep = (await call("POST", "/api/groepen", { naam: "IT", soort: "team", leden: [{ id: S, beheer: true }, { id: T }, { id: E }] })).json().id; await doe("PUT", "/loketten/1", { naam: "IT", uitleg: "", groep_id: groep });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["tickets", "ticket_regels", "ticket_dienst", "ticket_dienst_over", "ticket_oproepen", "ticket_buiten", "meldingen", "melding_instellingen", "afwezig"]) db.prepare(`DELETE FROM ${t}`).run(); setSetting("tickets:regels", "{}"); });

test("om de beurt een week, ook als de klok verzet wordt, en met een stuk dat een ander overneemt", () => {
  const d = zet(), l = loket(1)!, b = beurten(l, d, MA, MA + 21 * DAG); assert.deepEqual(b.map((x) => x.wie), [S, T, E]); assert.deepEqual([b[0].van, b[0].tot], [MA, MA + 7 * DAG]); assert.equal(nuDienst(l, d, MA - 1)!.wie, E, "ervoor was de laatste van de lijst");
  const zomer = beurten(l, d, U("2027-03-27T12:00Z"), U("2027-04-01T00:00Z")); assert.deepEqual(zomer.map((x) => new Date(x.van).toISOString()), ["2027-03-22T08:00:00.000Z", "2027-03-29T07:00:00.000Z"], "in de zomer ook om negen uur");
  db.prepare("INSERT INTO ticket_dienst_over (loket, van, tot, wie, door, gemaakt) VALUES (1,?,?,?,?,0)").run(MA + 5 * DAG, MA + 8 * DAG, E, E); assert.deepEqual(beurten(l, d, MA, MA + 14 * DAG).map((x) => [x.wie, (x.tot - x.van) / DAG]), [[S, 5], [E, 2], [E, 1], [T, 6]]);
  assert.deepEqual(volgorde(l, d, MA + 6 * DAG), [E, S, T], "eerst wie het overnam, dan de gewone volgorde"); assert.deepEqual(beurten(l, zet({ elke: "dag" }), MA, MA + 4 * DAG).map((x) => x.wie), [S, T, E, S]);
});

test("buiten werktijd krijgt wie dienst heeft een oproep; pakt niemand het op, dan de volgende en dan iedereen", () => {
  zet(); const nacht = U("2027-01-12T22:00Z"), t = stuk(nacht); dienstRonde(nacht); assert.deepEqual([oproepen(S), oproepen(T), oproepen(E)], [["Kassa stuk"], [], []]); dienstRonde(nacht + 14 * MIN); assert.equal(oproepen(T).length, 0);
  dienstRonde(nacht + 15 * MIN); assert.equal(oproepen(T).length, 1); dienstRonde(nacht + 30 * MIN); assert.equal(oproepen(E).length, 1); dienstRonde(nacht + 45 * MIN); assert.deepEqual([S, T, E].map((w) => oproepen(w).length), [2, 2, 2], "als laatste iedereen"); dienstRonde(nacht + 90 * MIN); assert.equal(oproepen(S).length, 2, "en dan houdt het op");
  const r = db.prepare("SELECT gegevens FROM ticket_regels WHERE ticket_id = ? ORDER BY id").pluck().all(t.id).map((g) => JSON.parse(g as string)); assert.deepEqual(r.map((x) => [x.veld, x.naar]), [["oproep", S], ["oproep", T], ["oproep", E], ["oproep", null]]);
  const tweede = stuk(nacht + DAG); dienstRonde(nacht + DAG); wijzig(S, tweede.id, { wie: S }, nacht + DAG + MIN); dienstRonde(nacht + DAG + 20 * MIN); assert.equal(oproepen(T).length, 2, "opgepakt: dan hoeft de volgende niet");
});

test("geen oproep onder werktijd, zonder haast, bij een vraag of bij spam; wel zodra het loket dichtgaat", () => {
  const d = zet(), dag = U("2027-01-12T10:00Z"); assert.deepEqual([luistert(d, dag), luistert(d, U("2027-01-16T10:00Z")), luistert(zet({ wanneer: "altijd" }), dag)], [false, true, true], "overdag niet, op zaterdag wel"); zet();
  const t = stuk(dag), later = U("2027-01-12T16:00Z"); dienstRonde(dag); assert.equal(oproepen(S).length, 0); stuk(later, { titel: "Kan wachten", haast: 3 }); maakTicket(E, { titel: "Een vraag", soort: "vraag", loket: 1, haast: 1 }, undefined, later); stuk(later, { titel: "Meer weten" }); db.prepare("UPDATE tickets SET hoort_bij = ? WHERE titel = 'Meer weten'").run(t.id);
  dienstRonde(later + MIN); assert.deepEqual(oproepen(S), ["Kassa stuk"], "nog van niemand als het loket sluit: dan alsnog");
  zet({ sinds: later + DAG }); stuk(later); dienstRonde(later + 2 * MIN); assert.equal(oproepen(S).length, 1, "wat er al was voordat het aanging telt niet");
});

test("van buiten: hooguit vijf oproepen per uur, nooit bij iets dat op spam lijkt, en uit te zetten", () => {
  const nacht = U("2027-01-12T22:00Z"), buiten = (nu: number, verdacht = false) => maakBuiten(loket(1)!, { naam: "Jan", mail: "", via: "link", verdacht }, { titel: "Site plat", tekst: "", soort: "storing", haast: 1 }, { nu });
  zet({ verder: 0 }); buiten(nacht, true); dienstRonde(nacht); assert.equal(oproepen(S).length, 0); for (let i = 0; i < 7; i++) buiten(nacht); dienstRonde(nacht + MIN); assert.equal(oproepen(S).length, 5); stuk(nacht); dienstRonde(nacht + 2 * MIN); assert.equal(oproepen(S).length, 6, "een collega komt er altijd door"); dienstRonde(nacht + 90 * MIN); assert.equal(oproepen(S).length, 8, "de rest later alsnog, als er dan nog niemand mee bezig is");
  zet({ buiten: 0 }); buiten(nacht + 3 * 36e5); dienstRonde(nacht + 3 * 36e5); assert.equal(oproepen(S).length, 8);
});

test("wie niet meer achter het loket zit slaan we over, en zonder iemand gaat het naar het hele loket", async () => {
  const d = zet({ mensen: [S, 9999, T] }), l = loket(1)!; assert.deepEqual(beurten(l, d, MA, MA + 21 * DAG).map((x) => x.wie), [S, T, T]); zet({ mensen: [9999] }); const nacht = U("2027-01-12T22:00Z"); stuk(nacht); dienstRonde(nacht); assert.equal(oproepen(T).length, 1);
});

test("waar we op wijzen: hooguit veertien dagen per vier weken, en genoeg vrije dagen ertussen", () => {
  const nu = MA; zet({ mensen: [S] }); assert.deepEqual(letOp([S], nu), [{ wie: S, wat: "veel", n: 28 }]); zet({ mensen: [S, T] }); assert.deepEqual(letOp([S, T], nu), [], "om de week mag precies"); zet({ mensen: [S, T], elke: "dag" }); assert.deepEqual(letOp([S, T], nu).map((x) => x.wat), ["vrij", "vrij"]); zet({ mensen: [S, T, E], elke: "dag" }); assert.deepEqual(letOp([S, T, E], nu), []);
  for (let i = 0; i < 16; i++) db.prepare("INSERT INTO ticket_oproepen (ticket_id, loket, wie, keer, plek, tijd) VALUES (?,1,?,0,0,?)").run(i + 1, S, nu - (i + 1) * DAG - 6 * 36e5); assert.deepEqual(letOp([S], nu), [{ wie: S, wat: "nacht", n: 16 }]);
});

test("instellen doet de eigenaar, overnemen kan iedereen achter het loket, en een ander inplannen wie de groep beheert", async () => {
  const w = { aan: true, mensen: [T, S], elke: "week", dag: 1, tijd: 540, wanneer: "buiten", vanaf: 2, verder: 30 }; await doe("PUT", "/loketten/1/dienst", w, sanne, 403); await doe("PUT", "/loketten/1/dienst", { ...w, mensen: [9999] }, baas, 400); await doe("PUT", "/loketten/1/dienst", w);
  const i = (await doe("GET", "/dienst/instellen")).loketten[0]; assert.deepEqual([i.aan, i.mensen, i.verder, i.kan.length], [true, [T, S], 30, 3]); const s = await doe("GET", "/stand", undefined, tim); assert.deepEqual([s.dienst[0].wie.id, s.dienst[0].naam], [T, "IT"]); assert.equal((await doe("GET", "/stand")).dienst.length, 0, "wie er niet achter zit heeft er niets mee te maken");
  const nu = Date.now(), over = { van: nu, tot: nu + DAG }; let r = (await doe("POST", "/loketten/1/dienst/over", over, eva)).diensten[0]; assert.deepEqual([r.beurten[0].wie.id, r.beurten[1].wie.id], [E, T]); assert.equal(db.prepare("SELECT titel FROM meldingen WHERE user_id = ? AND soort = 'team.dienst'").pluck().get(T), "Eva neemt storingsdienst van je over");
  await doe("POST", "/loketten/1/dienst/over", { ...over, wie: S }, eva, 403); r = (await doe("POST", "/loketten/1/dienst/over", { ...over, wie: S }, sanne)).diensten[0]; assert.equal(r.beurten[0].wie.id, S); await doe("DELETE", `/dienst/over/${r.beurten[0].over}`, undefined, tim, 403); assert.equal((await doe("DELETE", `/dienst/over/${r.beurten[0].over}`, undefined, sanne)).diensten[0].beurten[0].wie.id, E);
  await doe("POST", "/loketten/1/dienst/over", { van: nu + DAG, tot: nu }, eva, 400); const los = await doe("GET", "/dienst"); assert.deepEqual([los.diensten[0].mijn, los.diensten[0].plannen, los.diensten[0].oproepen], [false, true, []], "de eigenaar plant, maar leest niet mee");
  // In de agenda van wie dienst heeft, en weg te halen.
  const agenda = (wie: number) => db.prepare("SELECT COUNT(*) FROM events e JOIN agenda_volgen v ON v.calendar_id = e.calendar_id WHERE v.user_id = ? AND v.soort = 'oproep'").pluck().get(wie) as number; assert.ok(agenda(T) > 5); await doe("PUT", "/dienst/ik", { agenda: false }, tim); assert.equal(agenda(T), 0); await doe("PUT", "/loketten/1/dienst", w); assert.equal(agenda(T), 0, "wie hem weghaalt krijgt hem niet vanzelf terug"); assert.equal((await doe("PUT", "/dienst/ik", { agenda: true }, tim)).agenda, true); assert.ok(agenda(T) > 5);
});

test("op de telefoon gebeurt er niets tot iemand dat zelf aanzet; dan ook in stille uren", async () => {
  zet({ wanneer: "altijd", sinds: 0 }); await doe("POST", "", { titel: "Kassa stuk", soort: "storing", haast: 1 }, eva); await new Promise((k) => setTimeout(k, 50)); const er = () => db.prepare("SELECT telefoon, computer, wacht FROM meldingen WHERE soort = 'team.oproep' ORDER BY id DESC LIMIT 1").get(); assert.deepEqual(er(), { telefoon: 0, computer: 0, wacht: 0 }, "meteen, zonder op de ronde te wachten");
  const wie = db.prepare("SELECT user_id FROM meldingen WHERE soort = 'team.oproep'").pluck().get() as number, tok = wie === S ? sanne : wie === T ? tim : eva; await call("PUT", "/api/meldingen/instellingen", { stil: { aan: true, van: "00:00", tot: "23:59", dagen: [0, 1, 2, 3, 4, 5, 6] } }, tok); assert.equal((await doe("PUT", "/dienst/ik", { telefoon: true }, tok)).telefoon, true);
  await doe("POST", "", { titel: "Nog iets stuk", soort: "storing", haast: 1 }, eva); await new Promise((k) => setTimeout(k, 50)); assert.deepEqual(er(), { telefoon: 1, computer: 0, wacht: 0 }); await doe("PUT", "/dienst/ik", { telefoon: false }, tok); assert.deepEqual(lees(wie).soorten, {});
});
