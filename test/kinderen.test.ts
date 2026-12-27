/** Kinderaccounts: afspraken van ouders over mail, delen buiten de cloud en stille uren, zonder dat een ouder iets leest. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kinderen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { enqueueMail } = await import("../src/mail/outbox.js");
const { kindRonde, leeftijd } = await import("../src/gezin/kinderen.js"), { kindStil, regelsVan } = await import("../src/gezin/stil.js");

const { registreerOnderdeel, vastgezet } = await import("../src/gebruik/index.js");

let app: Awaited<ReturnType<typeof buildApp>>, eigenaar = "", noor = "", noorId = 0, buur = "", buurId = 0, sam = "", groep = 0, nr = 0;
const call = (method: string, url: string, payload?: unknown, token = eigenaar) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const doe = async (method: string, url: string, body?: unknown, token = eigenaar, code = 200) => { const r = await call(method, url, body, token); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const persoon = async (naam: string): Promise<[number, string]> => { const l = naam.toLowerCase(); const id = (await doe("POST", "/api/users", { name: naam, localpart: l, password: `${l}-wachtwoord-1`, invite: false })).user.id; return [id, (await doe("POST", "/api/login", { user: l, password: `${l}-wachtwoord-1` })).token]; };
const post = (van: string, onderwerp: string, aan = "noor@huis.test") => deliverInbound(withEnvelope(Buffer.from(`From: Opa <${van}>\r\nTo: ${aan}\r\nSubject: ${onderwerp}\r\nMessage-ID: <k${++nr}@test>\r\nDate: ${new Date().toUTCString()}\r\n\r\nGeheime tekst\r\n`), [aan]), { local: true });
const inbox = () => db.prepare("SELECT subject FROM messages WHERE user_id=? AND folder='inbox' ORDER BY id").pluck().all(noorId);
const wacht = () => db.prepare("SELECT COUNT(*) FROM mail_wacht").pluck().get();
const afspraak = (b: object) => doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, b);
const meldingen = (wie: number) => db.prepare("SELECT soort FROM meldingen WHERE user_id=? ORDER BY id").pluck().all(wie) as string[];
const vragen = async () => (await doe("GET", "/api/gezin/leden")).leden.find((l: any) => l.id === noorId).vragen;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); eigenaar = createToken(); await doe("PUT", "/api/gebruik", { soort: "gezin" });
  [noorId, noor] = await persoon("Noor"); [buurId, buur] = await persoon("Buur"); const [samId, s] = await persoon("Sam"); sam = s;
  groep = (await doe("POST", "/api/groepen", { naam: "Thuis", adres: "thuis", soort: "gezin", leden: [{ id: 1, beheer: true }, { id: noorId }, { id: samId }], delen: ["calendar"] })).id;
});
beforeEach(() => { for (const t of ["kinderen", "kind_vragen", "kind_onderdelen", "mail_wacht", "messages", "meldingen", "mail_outbox"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen een ouder zet afspraken, en alleen voor een kind in het eigen gezin", async () => {
  for (const t of [noor, sam]) await doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "opgroeiend", mail: "iedereen" }, t, 403);
  await doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "jong" }, buur, 404);
  await doe("PUT", "/api/gezin/leden/1/afspraken", { niveau: "jong" }, eigenaar, 404); await doe("PUT", `/api/gezin/leden/${buurId}/afspraken`, { niveau: "jong" }, eigenaar, 404);
  assert.deepEqual(await afspraak({ niveau: "jong" }), { niveau: "jong", mail: "goed", buiten: "vragen", stil: { van: "19:30", tot: "07:00" }, geboren: null });
  assert.deepEqual((await afspraak({ niveau: "jong", stil: null, geboren: "2016-03" })).stil, null); assert.deepEqual((await afspraak({ niveau: "jong" })).stil, null); // blijft zoals het was
  // Het kind ziet de eigen afspraken; broer Sam ziet ze niet.
  const van = async (t: string) => (await doe("GET", "/api/gezin/leden", undefined, t)).leden.find((l: any) => l.id === noorId); assert.equal((await van(noor)).afspraken.niveau, "jong"); assert.equal((await van(sam)).afspraken, undefined);
  await doe("GET", `/api/gezin/leden/${noorId}/adressen`, undefined, sam, 403);
  await doe("DELETE", `/api/gezin/leden/${noorId}/afspraken`, undefined, noor, 403);
});

test("mail van een onbekende wacht buiten het postvak tot een ouder ja zegt", async () => {
  await post("opa@buiten.test", "Voor de afspraken"); await afspraak({ niveau: "jong" });
  await post("opa@buiten.test", "Hoi Noor"); await post("opa@buiten.test", "Nog een"); await post("rene@huis.test", "Van thuis"); await post("buur@huis.test", "Van de buren");
  assert.deepEqual(inbox(), ["Voor de afspraken", "Van thuis"]); assert.equal(wacht(), 3);
  const v = await vragen(); assert.deepEqual(v.map((x: any) => [x.wat, x.naam, x.wacht]).sort(), [["buur@huis.test", "Opa", 1], ["opa@buiten.test", "Opa", 2]]); assert.equal(JSON.stringify(v).includes("Hoi"), false); // geen onderwerp of tekst
  assert.equal((await doe("GET", "/api/gezin")).vragen, 2); assert.equal((await doe("GET", "/api/gezin", undefined, noor)).vragen, 0); assert.deepEqual(meldingen(1), ["gezin.vraag", "gezin.vraag"]);
  const opa = v.find((x: any) => x.wat.startsWith("opa")).id, buurV = v.find((x: any) => x.wat.startsWith("buur")).id;
  await doe("POST", `/api/gezin/vragen/${opa}`, { goed: true }, noor, 403);
  await doe("POST", `/api/gezin/vragen/${opa}`, { goed: true }); assert.deepEqual(inbox(), ["Voor de afspraken", "Van thuis", "Hoi Noor", "Nog een"]);
  await doe("POST", `/api/gezin/vragen/${buurV}`, { goed: false }); assert.equal(wacht(), 0); assert.equal(fs.readdirSync(path.join(tmp, "mail", "wacht")).length, 0);
  await post("opa@buiten.test", "Meteen"); assert.equal(inbox().at(-1), "Meteen"); await post("buur@huis.test", "Weer ik"); assert.equal(wacht(), 1); assert.deepEqual(await vragen(), []); // na een nee niet meteen opnieuw
  assert.deepEqual(await post("x@buiten.test", "Voor Sam", "sam@huis.test").then((r) => r.length), 1); // een ander merkt er niets van
});

test("een kind stuurt pas mail naar een nieuw adres als een ouder ja zei", async () => {
  await afspraak({ niveau: "jong" }); const stuur = (aan: string, by?: number, van = noorId) => enqueueMail({ to: [aan], subject: "Hoi", text: "Dag", by } as never, van);
  await stuur("rene@huis.test"); await assert.rejects(stuur("buur@huis.test"), /eerst een ouder/); await assert.rejects(stuur("Buur <buur@huis.test>"), /eerst een ouder/); assert.equal((await vragen()).length, 1);
  await assert.rejects(stuur("buur@huis.test", noorId, groep), /eerst een ouder/); // ook niet via het postvak van het gezin
  await doe("POST", `/api/gezin/leden/${noorId}/adressen`, { adres: "BUUR@huis.test" }); await stuur("buur@huis.test");
  assert.equal((await call("POST", "/api/mail/send", { to: ["sam2@huis.test"], subject: "x", text: "x" }, noor)).statusCode, 403);
  await afspraak({ niveau: "opgroeiend" }); await stuur("buur@huis.test");
});

test("een link voor iemand van buiten: één keer vragen, daarna mag het voor dat ene ding", async () => {
  await doe("POST", "/api/security/file-links", { open: true, password: "een-lang-wachtwoord" }); await afspraak({ niveau: "opgroeiend" }); const map = async (n: string) => (await doe("POST", "/api/bestanden/map", { naam: n }, noor)).id, a = await map("Werkstuk"), b = await map("Anders");
  await doe("POST", `/api/bestanden/${a}/links`, {}, noor, 403); await doe("POST", `/api/bestanden/${a}/links`, {}, noor, 403);
  const v = await vragen(); assert.deepEqual(v.map((x: any) => [x.soort, x.wat, x.naam]), [["delen", "bestand", "Werkstuk"]]); await doe("POST", `/api/gezin/vragen/${v[0].id}`, { goed: true });
  await doe("POST", `/api/bestanden/${a}/links`, {}, noor); await doe("POST", `/api/bestanden/${b}/links`, {}, noor, 403); await doe("POST", `/api/bestanden/${a}/ontvangen`, {}, noor, 403);
  await afspraak({ niveau: "opgroeiend", buiten: "mag" }); await doe("POST", `/api/bestanden/${b}/links`, {}, noor);
});

test("een kind koppelt geen programma of dienst van buiten, tot een ouder dat goed vindt", async () => {
  const s = { naam: "Spel", rechten: ["calendar:read"], password: "fout" }, code = async () => (await call("POST", "/api/sleutels", s, noor)).statusCode;
  await afspraak({ niveau: "opgroeiend" });
  for (const [pad, body] of [["sleutels", s], ["seintjes", { naam: "x", adres: "https://x.test", soorten: ["event.created"] }], ["koppelingen", { dienst: "x", velden: {} }], ["apps", { pakket: "x", rechten: [] }], ["verbonden/link", {}], ["verbonden", { link: "https://x.test/ocm/x" }], ["verbonden/nextcloud", { adres: "anna@x.test" }]] as const) { const r = await call("POST", `/api/${pad}`, body, noor); assert.equal(r.statusCode, 403, `${pad} ${r.body}`); assert.match(r.body, /afspraken/); }
  await afspraak({ niveau: "opgroeiend", buiten: "mag" }); assert.equal(await code(), 400); // mag weer; alleen het wachtwoord klopt niet
});

test("een ouder zet een onderdeel uit voor een kind; het kind kan het niet zelf aanzetten", async () => {
  registreerOnderdeel({ id: "proefdeel", naam: "Proefdeel", uitleg: "x", voor: ["gezin"], pakket: "luisteren" } as never);
  const aan = async (t: string) => JSON.stringify(await doe("GET", "/api/me", undefined, t)).includes("proefdeel"); assert.equal(await aan(noor), true);
  await afspraak({ niveau: "opgroeiend", delen: { proefdeel: false } }); assert.equal(await aan(noor), false); assert.equal(await aan(sam), true); assert.equal(await aan(eigenaar), true);
  assert.equal(vastgezet("proefdeel", noorId), true); assert.deepEqual((await doe("GET", "/api/gezin/leden")).leden.find((l: any) => l.id === noorId).delen.find((d: any) => d.id === "proefdeel").mag, false);
  await doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "opgroeiend", delen: { thuis: false } }, eigenaar, 400);
  await doe("DELETE", `/api/gezin/leden/${noorId}/afspraken`); assert.equal(await aan(noor), true);
});

test("een ouder die niet de eigenaar is past afspraken aan, maar maakt van niemand voor het eerst een kind", async () => {
  db.prepare("UPDATE groep_leden SET beheer=1 WHERE groep_id=? AND user_id=(SELECT id FROM users WHERE localpart='sam@huis.test' OR name='Sam')").run(groep);
  try {
    await doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "jong" }, sam, 403);
    await afspraak({ niveau: "jong" }); await doe("PUT", `/api/gezin/leden/${noorId}/afspraken`, { niveau: "opgroeiend" }, sam);
  } finally { db.prepare("UPDATE groep_leden SET beheer=0 WHERE groep_id=? AND user_id<>1").run(groep); }
});

test("stil op de afgesproken uren, ook als het kind zelf iets anders koos", async () => {
  await afspraak({ niveau: "jong" }); const om = (t: string) => Date.parse(`2026-12-25T${t}:00+01:00`);
  assert.deepEqual(["19:29", "19:30", "23:59", "06:59", "07:00"].map((t) => kindStil(noorId, om(t))), [false, true, true, true, false]); assert.equal(kindStil(1, om("23:00")), false);
});

test("loslaten: alles wat wachtte komt alsnog, en bij 12 en 16 krijgt een ouder één seintje", async () => {
  assert.deepEqual([leeftijd("2010-12", Date.parse("2026-12-25T12:00Z")), leeftijd("2011-01", Date.parse("2026-12-25T12:00Z"))], [16, 15]);
  await afspraak({ niveau: "jong", geboren: "2010-01" }); await post("opa@buiten.test", "Wacht"); db.prepare("DELETE FROM meldingen").run();
  await kindRonde(); await kindRonde(); assert.deepEqual(meldingen(1), ["gezin.vraag"]); assert.equal(wacht(), 1);
  await doe("DELETE", `/api/gezin/leden/${noorId}/afspraken`); assert.equal(regelsVan(noorId), null); assert.deepEqual(inbox(), ["Wacht"]);
  await afspraak({ niveau: "jong" }); await post("spam@buiten.test", "Oud"); await kindRonde(Date.now() + 31 * 864e5); assert.equal(wacht(), 0);
});

test("zonder ouders gelden er geen afspraken, en wie weggaat laat niets achter", async () => {
  await afspraak({ niveau: "jong" }); await post("opa@buiten.test", "Wacht"); db.prepare("UPDATE groep_leden SET beheer=0 WHERE groep_id=?").run(groep);
  assert.equal(regelsVan(noorId), null); await kindRonde(); assert.deepEqual(inbox(), ["Wacht"]); db.prepare("UPDATE groep_leden SET beheer=1 WHERE groep_id=? AND user_id=1").run(groep);
  await post("ander@buiten.test", "Nog"); assert.equal(wacht(), 1); deleteUserData(noorId); assert.equal(wacht(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM kinderen").pluck().get(), 0);
});
