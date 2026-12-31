/** De assistent: alleen je eigen gegevens, nooit een vraag opslaan, een gecontroleerd model, en één antwoord tegelijk. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "assistent-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", EIGEN_AI_MOTOR: path.resolve("test/helpers/nep-motor.mjs") });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { periode, stuk, verzamel, zoekwoorden, SOORTEN } = await import("../src/assistent/gegevens.js");
const { aanrader, drainModel, gekozen, klaar, modelPad, MODELLEN, stand } = await import("../src/assistent/modellen.js");
const { opstellen } = await import("../src/assistent/index.js");

const NU = Date.parse("2026-12-23T12:40:00+01:00"), tz = "Europe/Amsterdam"; // een woensdag
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0, basis = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const vind = (vraag: string, me = 1, ruimte = 3600) => verzamel(me, vraag, { tz, ruimte, soorten: [...SOORTEN], nu: NU });
const mail = (van: string, onderwerp: string, tekst: string, dag: string) => storeRawMessage(Buffer.from(`From: ${van}\r\nTo: rene@huis.test\r\nSubject: ${onderwerp}\r\nDate: ${dag}\r\nMessage-ID: <${crypto.randomUUID()}@x.test>\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${tekst}\r\n`));
/** Leest een antwoord als stroom; geeft alle berichten. `tot` breekt de verbinding eerder af. */
async function stroom(vraag: string, token = owner, tot?: (o: any) => boolean) {
  const stop = new AbortController(), r = await fetch(`${basis}/api/assistent/antwoord`, { method: "POST", signal: stop.signal, headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify({ vraag, tz }) });
  if (!r.ok) return { status: r.status, uit: [await r.json()] as any[] };
  assert.match(r.headers.get("content-type")!, /^text\/event-stream/);
  const uit: any[] = []; let buf = "";
  try { for await (const b of r.body as any) {
    buf += Buffer.from(b).toString();
    for (let i; (i = buf.indexOf("\n\n")) >= 0; buf = buf.slice(i + 2)) if (buf.startsWith("data: ")) { const o = JSON.parse(buf.slice(6, i)); uit.push(o); if (tot?.(o)) { stop.abort(); return { status: 200, uit }; } }
  } } catch (e) { if (!stop.signal.aborted) throw e; }
  return { status: 200, uit };
}

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  basis = await app.listen({ port: 0, host: "127.0.0.1" });
  lidId = ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  const op = (s: string) => Date.parse(s);
  ok(await call("POST", "/api/events", { title: "Tandarts", location: "Kerkstraat 12", start: op("2026-12-23T15:00:00+01:00"), end: op("2026-12-23T15:30:00+01:00"), tz }));
  ok(await call("POST", "/api/events", { title: "Eten bij oma", start: op("2026-12-24T19:00:00+01:00"), end: op("2026-12-24T22:00:00+01:00"), tz }));
  ok(await call("POST", "/api/events", { title: "Tweede kerstdag", start: op("2026-12-26T00:00:00Z"), end: op("2026-12-27T00:00:00Z"), all_day: true }));
  ok(await call("POST", "/api/events", { title: "Sporten", start: op("2026-12-01T18:00:00+01:00"), end: op("2026-12-01T19:00:00+01:00"), tz, rrule: "FREQ=WEEKLY" }));
  ok(await call("POST", "/api/taken", { titel: "Vuilnis buiten zetten", datum: "2026-12-23" }));
  ok(await call("POST", "/api/taken", { titel: "Belasting nakijken", datum: "2026-12-20" }));
  ok(await call("POST", "/api/taken", { titel: "Cadeau voor Sam kopen" }));
  ok(await call("POST", "/api/notities", { titel: "Wifi vakantiehuis", tekst: "Het netwerk heet Duinzicht, code zeester42" }));
  ok(await call("POST", "/api/notities", { titel: "Geheim van Lid", tekst: "De kluiscode is 9911" }, lid));
  await mail("Installatiebedrijf Jansen <info@jansen.test>", "Afspraak cv-ketel", "Wij komen dinsdag 5 januari tussen 8 en 10 uur voor het onderhoud van uw cv-ketel. De kosten zijn 129 euro. https://volg.test/x?id=1", "Tue, 22 Dec 2026 10:00:00 +0100");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("welke woorden en welke dagen", () => {
  assert.deepEqual(zoekwoorden("Wanneer komt de monteur voor de cv-ketel?"), ["monteur", "cv-ketel"]);
  assert.deepEqual(zoekwoorden("Wat staat er vandaag op het programma?"), ["programma"]);
  const p = (v: string) => periode(v, 3);
  assert.deepEqual(p("wat doe ik vandaag"), [0, 1]); assert.deepEqual(p("en morgenavond?"), [1, 2]);
  assert.deepEqual(p("heb ik zaterdag iets"), [3, 4]); assert.deepEqual(p("plannen dit weekend"), [3, 5]);
  assert.deepEqual(p("agenda volgende week"), [5, 12]); assert.equal(p("wie is Anna"), null); assert.equal(p("goedemorgen"), null);
  assert.equal(stuk("a ".repeat(500) + "naald in de hooiberg", ["naald"], 60).includes("naald"), true);
});

test("de vraag krijgt de gegevens die erbij passen", async () => {
  const vandaag = (await vind("Wat staat er vandaag op het programma?")).tekst;
  assert.match(vandaag, /^Nu: woensdag 23 december 2026, 12:40\./);
  assert.match(vandaag, /vandaag, woensdag 23 december 15:00 tot 15:30: Tandarts \(Kerkstraat 12\)/);
  assert.match(vandaag, /Vuilnis buiten zetten \(vandaag/); assert.match(vandaag, /Belasting nakijken \(te laat, zondag 20 december\)/);
  assert.doesNotMatch(vandaag, /oma|kerstdag|Sporten/);
  assert.match((await vind("Heb ik zaterdag plannen?")).tekst, /zaterdag 26 december, hele dag: Tweede kerstdag/);
  assert.match((await vind("wat doe ik volgende week")).tekst, /dinsdag 29 december 18:00 tot 19:00: Sporten/, "een herhaling wordt uitgerekend");
  const ketel = await vind("Wanneer komt de monteur voor de cv-ketel?");
  assert.match(ketel.tekst, /van Installatiebedrijf Jansen.*tussen 8 en 10 uur.*129 euro/); assert.doesNotMatch(ketel.tekst, /https?:/, "links blijven eruit");
  assert.equal(ketel.bronnen[0].soort, "mail");
  assert.match((await vind("wat is de wificode van het vakantiehuis")).tekst, /zeester42/);
  assert.match((await vind("hoe laat vertrekt de trein naar Parijs")).tekst, /^Nu: /);
  assert.ok((await vind("wat staat er vandaag, morgen en dit weekend", 1, 300)).tekst.length < 420, "past in de ruimte");
});

test("nooit iets van een ander", async () => {
  assert.doesNotMatch((await vind("wat is de kluiscode")).tekst, /9911/);
  assert.match((await vind("wat is de kluiscode", lidId)).tekst, /9911/);
  assert.doesNotMatch((await vind("wat staat er vandaag in mijn agenda, taken en mail", lidId)).tekst, /Tandarts|Vuilnis|Jansen/);
});

test("je kiest zelf wat hij mag lezen, en hoe hij antwoordt", async () => {
  ok(await call("PUT", "/api/assistent/mijn", { soorten: ["agenda"], over: "  Ik woon in\nUtrecht ", lengte: "kort" }));
  const v = ok(await call("POST", "/api/assistent/vraag", { vraag: "Wat is de wificode van het vakantiehuis en wat doe ik vandaag?", tz }));
  assert.doesNotMatch(JSON.stringify(v), /zeester42/); assert.match(v.berichten[0].content, /Ik woon in Utrecht/); assert.match(v.berichten[0].content, /één of twee zinnen/);
  assert.deepEqual(ok(await call("GET", "/api/assistent", undefined, lid)).mijn.soorten, ["agenda", "taken", "mail", "notities", "contacten", "bestanden", "fotos", "werk"], "extra bronnen vragen een eigen keuze");
  ok(await call("PUT", "/api/assistent/mijn", { soorten: ["geheim"] }), 400);
  ok(await call("PUT", "/api/assistent/mijn", { soorten: [...SOORTEN], over: "", lengte: "normaal" }));
});

test("een vervolgvraag zoekt ook op de vraag ervoor", async () => {
  const v = await opstellen(1, { vraag: "En wat kost dat?", tz, gesprek: [{ rol: "ik", tekst: "Wanneer komt de monteur voor de cv-ketel?" }, { rol: "assistent", tekst: "Dinsdag 5 januari." }] }, 3600, NU);
  assert.match(v.berichten.at(-1)!.content, /129 euro/); assert.equal(v.berichten.length, 4);
});

test("het model: alleen de eigenaar kiest, en alleen het goede bestand telt", async () => {
  ok(await call("PUT", "/api/assistent/model", { model: "mini" }, lid), 403);
  ok(await call("PUT", "/api/assistent/model", { model: "bestaat-niet" }), 400);
  assert.equal(aanrader(2000, 1)?.id, "mini"); assert.equal(aanrader(16_000, 1)?.id, "mini"); assert.equal(aanrader(4000, 2)?.id, "midden"); assert.equal(aanrader(1000, 1), null);
  assert.equal((await stroom("hallo")).status, 409);

  // Een klein nagemaakt model van een nep-server die halverwege een keer afbreekt.
  const inhoud = crypto.randomBytes(300_000), m = MODELLEN[0], echt = { ...m }; let verzoeken: (string | undefined)[] = [], kapot = false;
  Object.assign(m, { grootte: inhoud.length, sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), geheugen: 1, totaal: 1 });
  const srv = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, undefined); assert.equal(req.headers.cookie, undefined);
    verzoeken.push(req.headers.range); const van = Number(/bytes=(\d+)/.exec(req.headers.range ?? "")?.[1] ?? 0);
    const data = kapot ? crypto.randomBytes(inhoud.length) : inhoud;
    res.writeHead(van ? 206 : 200, { "content-length": inhoud.length - van });
    if (verzoeken.length === 1) { res.write(data.subarray(0, 100_000)); setTimeout(() => res.destroy(), 50); } else res.end(data.subarray(van));
  });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r));
  process.env.EIGEN_AI_BRON = `http://127.0.0.1:${(srv.address() as any).port}`;
  try {
    ok(await call("PUT", "/api/assistent/model", { model: "mini" }));
    const wacht = async (s: string) => { for (let i = 0; i < 100 && stand().stand !== s; i++) await new Promise((r) => setTimeout(r, 20)); assert.equal(stand().stand, s, JSON.stringify(stand())); };
    await wacht("fout"); assert.equal(klaar(m), false); assert.match((stand() as any).fout, /verbinding viel weg/);
    await drainModel(); assert.equal(verzoeken.length, 1, "niet meteen weer proberen");
    await drainModel(Date.now() + 11 * 60_000); await wacht("klaar");
    assert.match(verzoeken[1]!, /^bytes=\d{4,}-$/, "gaat verder waar hij was"); assert.deepEqual(fs.readFileSync(modelPad(m)), inhoud);

    ok(await call("PUT", "/api/assistent/model", { model: null })); await drainModel();
    assert.equal(gekozen(), null); assert.deepEqual(fs.readdirSync(path.dirname(modelPad(m))), [], "uitzetten maakt de ruimte vrij");
    kapot = true; ok(await call("PUT", "/api/assistent/model", { model: "mini" })); await wacht("fout");
    assert.equal(klaar(m), false); assert.match((stand() as any).fout, /niet het goede bestand/);
    kapot = false; await drainModel(Date.now() + 11 * 60_000); await wacht("klaar");
  } finally { srv.close(); Object.assign(m, { geheugen: echt.geheugen, totaal: echt.totaal }); }
});

test("antwoorden komen stukje voor stukje, en er blijft niets van bewaard", async () => {
  MODELLEN[0].geheugen = 1;
  const ops = () => db.prepare("SELECT COUNT(*) FROM api_operations").pluck().get(), eerst = ops();
  const { uit } = await stroom("Wat is de wificode van het vakantiehuis?");
  assert.equal(uit[0].bronnen[0].soort, "notities"); assert.match(uit.filter((o) => o.t).map((o) => o.t).join(""), /zeester42/); assert.equal(uit.at(-1).klaar, true);
  assert.equal(ops(), eerst);
  const alles = (db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '%fts%'").pluck().all() as string[]).map((t) => JSON.stringify(db.prepare(`SELECT * FROM "${t}"`).all())).join();
  assert.doesNotMatch(alles, /wificode van het/i);
});

test("één antwoord tegelijk; weggaan stopt het antwoord", async () => {
  let dubbel: Promise<{ status: number }> | undefined;
  const { uit } = await stroom("traag graag", owner, (o) => { if (o.t) dubbel ??= stroom("nog een"); return uitTel(o) > 5; });
  assert.ok(uit.length > 5); assert.equal((await dubbel!).status, 429);
  const begin = Date.now(); let na: Awaited<ReturnType<typeof stroom>>;
  do { na = await stroom("wat is de wificode"); } while (na.status === 429 && Date.now() - begin < 3000 && await new Promise((r) => setTimeout(() => r(true), 50)));
  assert.equal(na.uit.at(-1).klaar, true); assert.ok(Date.now() - begin < 5000, "de trage vraag houdt de rest niet op");
});
let teller = 0; const uitTel = (o: any) => (o.t ? ++teller : teller);

test("stopt de motor, dan een nette melding en daarna gewoon weer een antwoord", async () => {
  assert.match((await stroom("crash")).uit.at(-1).fout, /onverwacht/);
  assert.equal((await stroom("wat doe ik vandaag")).uit.at(-1).klaar, true);
});

test("te weinig geheugen: niet starten", async () => {
  await app.inject({ method: "PUT", url: "/api/assistent/model", payload: { model: "mini" }, headers: { authorization: `Bearer ${owner}` } });
  MODELLEN[0].geheugen = 1e9;
  assert.match((await stroom("hallo")).uit.at(-1).fout, /te weinig vrij geheugen/);
  assert.ok(getSetting("assistent_model"));
});
