/** Automatisch: als dit gebeurt, doe dan dat. Elke regel doet zijn werk één keer, zet geen andere in gang en stuurt niets naar buiten. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-automatisch-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "auto.test"; process.env.MAIL_FROM = "owner@auto.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { automatischRonde, moment, PER_DAG } = await import("../src/automatisch/uitvoeren.js");
const { wallToUtc } = await import("../src/calendar/recurrence.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const call = async (method: string, url: string, payload?: unknown, code = 200, t = token) => { const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.body ? r.json() : null; };
const regel = (naam: string, als: unknown, dan: unknown[], code = 200) => call("POST", "/api/automatisch", { naam, als, dan }, code);
const weg = async () => { for (const r of (await call("GET", "/api/automatisch")).regels) await call("DELETE", `/api/automatisch/${r.id}`); };
let teller = 0;
const mail = (onderwerp: string, o: { van?: string; bijlagen?: [string, string][]; folder?: string; datum?: number } = {}) => storeRawMessage(Buffer.from([`From: ${o.van ?? "KPN <factuur@kpn.test>"}`, "To: owner@auto.test", `Subject: ${onderwerp}`, `Message-ID: <a${++teller}@auto.test>`, `Date: ${new Date(o.datum ?? Date.now()).toUTCString()}`, "MIME-Version: 1.0", 'Content-Type: multipart/mixed; boundary="g"', "", "--g", "Content-Type: text/plain", "", "Dag", ...(o.bijlagen ?? []).flatMap(([naam, inhoud]) => ["--g", `Content-Type: application/octet-stream; name="${naam}"`, `Content-Disposition: attachment; filename="${naam}"`, "", inhoud]), "--g--", ""].join("\r\n")), { folder: o.folder } as never) as Promise<number>;
const titels = () => db.prepare("SELECT title FROM tasks WHERE done_at IS NULL ORDER BY id").pluck().all();
const inMap = (map: string) => db.prepare("SELECT f.name FROM files f JOIN files m ON m.id = f.parent_id WHERE m.name = ? AND f.deleted_at IS NULL ORDER BY f.name").pluck().all(map);
const MIN = 60_000, UUR = 60 * MIN, DAG = 24 * UUR, KPN = { soort: "mail", voorwaarden: [{ field: "from", pattern: "kpn" }] };

before(async () => { app = await buildApp(); setPassword("long-test-password"); token = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een factuur uit de mail: pdf in de map en een taak, precies één keer", async () => {
  const jaar = new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }).slice(0, 4);
  await regel("Facturen", { soort: "mail", voorwaarden: [{ field: "subject", pattern: "factuur" }, { field: "attachment", pattern: "1" }] }, [{ soort: "bijlagen", map: "Facturen/{jaar}", pdf: true }, { soort: "taak", titel: "Betalen: {naam}", dagen: 7 }]);
  await mail("Factuur maart", { bijlagen: [["maart.pdf", "pdf"], ["logo.png", "png"]] });
  await mail("Factuur zonder iets"); await mail("Factuur oud", { bijlagen: [["oud.pdf", "x"]], datum: Date.now() - 3 * DAG }); await mail("Factuur spam", { bijlagen: [["spam.pdf", "y"]], folder: "spam" });
  await mail("Factuur april", { bijlagen: [["april.pdf", "pdf2"]], folder: "archive" });
  await automatischRonde(); await automatischRonde();
  assert.deepEqual(inMap(jaar), ["april.pdf", "maart.pdf"]); assert.deepEqual(titels(), ["Betalen: Factuur maart", "Betalen: Factuur april"]);
  assert.equal((Date.parse(db.prepare("SELECT due FROM tasks").pluck().get() as string) - Date.parse(new Date().toLocaleDateString("sv-SE", { timeZone: "Europe/Amsterdam" }))) / DAG, 7);
  const [r] = (await call("GET", "/api/automatisch")).regels, g = await call("GET", `/api/automatisch/${r.id}/gedaan`);
  assert.equal(g.length, 2); assert.deepEqual(g[1].gemaakt.map((x: any) => [x.soort, x.naam]), [["bijlagen", "maart.pdf"], ["taak", "Betalen: Factuur maart"]]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM automatisch_rij").pluck().get(), 0); await weg(); assert.equal(db.prepare("SELECT COUNT(*) FROM automatisch_gedaan").pluck().get(), 0);
});

test("een afzender kan geen eigen mappen maken, en een vaste tekst blijft staan", async () => {
  await regel("Post", KPN, [{ soort: "bijlagen", map: "Post/{van}" }, { soort: "notitie", titel: "Lijst {onbekend}", tekst: "{naam}", erbij: true }]);
  await mail("Een", { van: '"../../Geheim/kpn" <a@kpn.test>', bijlagen: [["a.txt", "a"]] }); await mail("Twee", { van: '"../../Geheim/kpn" <a@kpn.test>' }); await automatischRonde();
  assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE name = 'Geheim'").pluck().get(), 0); assert.equal(db.prepare("SELECT COUNT(*) FROM files WHERE parent_id = (SELECT id FROM files WHERE name = 'Post')").pluck().get(), 1);
  assert.deepEqual(db.prepare("SELECT title, body FROM user_notes").all(), [{ title: "Lijst {onbekend}", body: "Een\nTwee" }]); await weg();
});

test("een ticket uit een mail: met de tekst en de mail eraan, en alleen als Tickets aan staat", async () => {
  await call("PUT", "/api/gebruik", { onderdelen: { tickets: false } }); await regel("Hulp", KPN, [{ soort: "ticket", titel: "Storing: {naam}" }], 409); await call("PUT", "/api/gebruik", { onderdelen: { tickets: true } });
  await regel("Hulp", KPN, [{ soort: "ticket", titel: "x", loket: 999 }], 400); await regel("Hulp", KPN, [{ soort: "ticket", titel: "Storing: {naam}" }]);
  await mail("Internet weg"); await automatischRonde(); await automatischRonde();
  const { items } = await call("GET", "/api/tickets?van=mij"); assert.deepEqual(items.map((t: any) => t.titel), ["Storing: Internet weg"]);
  const t = await call("GET", `/api/tickets/${items[0].id}`); assert.match(t.tekst, /KPN.*: Internet weg/); assert.deepEqual(t.dingen.map((d: any) => [d.soort, d.titel]), [["mail", "Internet weg"]]);
  const [r] = (await call("GET", "/api/automatisch")).regels; assert.equal((await call("GET", `/api/automatisch/${r.id}/gedaan`))[0].gemaakt[0].link, `deel/tickets/${t.id}`); await weg();
});

test("een regel zet geen andere regel in gang, ook niet zichzelf", async () => {
  const lijst = (await call("POST", "/api/taken/lijsten", { naam: "Klus" })).id;
  await regel("Volgende", { soort: "taak", naam: "offerte", lijst }, [{ soort: "taak", titel: "Bellen over {naam}", lijst, dagen: null }]);
  await regel("Opruimen", { soort: "bestand", naam: "bon" }, [{ soort: "verplaats", map: "Bonnen" }]); await regel("Kijk", { soort: "bestand", map: "bonnen" }, [{ soort: "taak", titel: "Zag {naam}" }]);
  const ander = await call("POST", "/api/taken", { titel: "Offerte elders" }), t = await call("POST", "/api/taken", { titel: "Offerte sturen", lijst });
  for (const x of [ander, t]) await call("POST", `/api/taken/${x.id}/klaar`, { klaar: true });
  const zet = db.prepare("INSERT INTO files (user_id, parent_id, name, size, created, updated) VALUES (1,NULL,?,1,?,?)"), nu = Date.now(); const id = Number(zet.run("bon 1.pdf", nu, nu).lastInsertRowid); zet.run("brief.pdf", nu, nu);
  await automatischRonde(); assert.ok(titels().includes("Bellen over Offerte sturen")); assert.ok(!titels().includes("Bellen over Offerte elders")); assert.deepEqual(inMap("Bonnen"), [], "een nieuw bestand wacht even");
  await automatischRonde(Date.now() + MIN); assert.deepEqual(inMap("Bonnen"), ["bon 1.pdf"]); await automatischRonde(Date.now() + 2 * MIN); assert.ok(!titels().includes("Zag bon 1.pdf"));
  // Zelf in de map zetten telt wel.
  await call("PATCH", `/api/bestanden/${id}`, { map: null }); await call("PATCH", `/api/bestanden/${id}`, { map: db.prepare("SELECT id FROM files WHERE name = 'Bonnen'").pluck().get() }); await automatischRonde(Date.now() + 2 * MIN); assert.ok(titels().includes("Zag bon 1.pdf")); await weg();
});

test("voor en na een afspraak, ook bij een reeks en een hele dag", async () => {
  const nu = Date.now(), uur = Math.ceil(nu / UUR) * UUR;
  await regel("Vooraf", { soort: "afspraak", wanneer: "voor", minuten: 60, naam: "tandarts" }, [{ soort: "melding", titel: "Straks {naam}" }]); await regel("Achteraf", { soort: "afspraak", wanneer: "na", minuten: 0, naam: "overleg" }, [{ soort: "notitie", titel: "{naam}", tekst: "Besproken:" }]);
  await call("POST", "/api/events", { title: "Tandarts", start: uur + 3 * UUR, end: uur + 4 * UUR }); await call("POST", "/api/events", { title: "Overleg", start: uur - 7 * DAG, end: uur - 7 * DAG + UUR, rrule: "FREQ=WEEKLY", tz: "Europe/Amsterdam" });
  const meldingen = () => db.prepare("SELECT titel FROM meldingen WHERE soort = 'automatisch.melding'").pluck().all(), notities = () => db.prepare("SELECT COUNT(*) FROM user_notes WHERE title = 'Overleg'").pluck().get();
  await automatischRonde(uur + 2 * UUR - MIN); assert.deepEqual(meldingen(), []); assert.equal(notities(), 1, "alleen deze keer van de reeks, niet die van vorige week");
  await automatischRonde(uur + 2 * UUR); await automatischRonde(uur + 2 * UUR + MIN); assert.deepEqual(meldingen(), ["Straks Tandarts"]); assert.equal(notities(), 1);
  await weg();
  const dag = Math.floor(nu / DAG) * DAG + 5 * DAG; await call("POST", "/api/events", { title: "Verjaardag", start: dag, end: dag + DAG, all_day: true });
  const p = await call("POST", "/api/automatisch/proef", { als: { soort: "afspraak", wanneer: "voor", minuten: 1440, naam: "verjaardag" } });
  assert.equal(p.items[0].op, wallToUtc(dag - DAG + 8 * UUR, "Europe/Amsterdam"));
});

test("een vast moment: op de kloktijd van de gebruiker, en de 31e is ook de laatste dag van een korte maand", async () => {
  const tz = "Europe/Amsterdam", w = (s: string) => wallToUtc(Date.parse(`${s}:00Z`), tz);
  assert.equal(moment({ soort: "tijd", elke: "maand", dag: 31, om: "09:00" }, w("2027-02-10T12:00"), tz, 1), w("2027-02-28T09:00")); assert.equal(moment({ soort: "tijd", elke: "week", dag: 1, om: "08:00" }, w("2027-03-29T07:00"), tz, 1), w("2027-03-29T08:00"), "de dag na de zomertijd");
  assert.equal(moment({ soort: "tijd", elke: "werkdag", om: "08:00" }, w("2027-01-03T12:00"), tz, -1), w("2027-01-01T08:00"));
  await regel("Weekplan", { soort: "tijd", elke: "dag", om: "08:00" }, [{ soort: "agenda", titel: "Plan", dagen: 1 }]); const n = () => db.prepare("SELECT COUNT(*) FROM events WHERE title = 'Plan' AND all_day = 1").pluck().get();
  await automatischRonde(); assert.equal(n(), 0, "wat voor het maken was telt niet"); const op = moment({ soort: "tijd", elke: "dag", om: "08:00" }, Date.now(), tz, 1);
  await automatischRonde(op + MIN); await automatischRonde(op + 2 * MIN); assert.equal(n(), 1); await weg();
});

test("wat niet lukt verandert niets, wordt opnieuw geprobeerd en dan gemeld", async () => {
  await call("POST", "/api/bestanden/map", { naam: "Vol" }); const nu = Date.now(); db.prepare("INSERT INTO files (user_id, parent_id, name, size, created, updated) VALUES (1,(SELECT id FROM files WHERE name='Vol'),'Hier',1,?,?)").run(nu, nu);
  const r = await regel("Kapot", KPN, [{ soort: "taak", titel: "Half werk" }, { soort: "bijlagen", map: "Vol/Hier" }]); await mail("X", { bijlagen: [["x.pdf", "x"]] });
  for (const t of [0, 2 * MIN, 15 * MIN, 3 * UUR]) await automatischRonde(Date.now() + t);
  assert.ok(!titels().includes("Half werk")); assert.match((await call("GET", "/api/automatisch")).regels[0].fout, /naam van deze map/); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'automatisch.mislukt'").pluck().get(), 1);
  const goed = await call("PUT", `/api/automatisch/${r.id}`, { naam: "Heel", als: KPN, dan: [{ soort: "taak", titel: "Nu wel" }] }); assert.equal(goed.fout, null); await mail("Y"); await automatischRonde(); assert.ok(titels().includes("Nu wel")); await weg();
});

test("te vaak op één dag: de regel stopt en je hoort het; uitzetten laat niets meer gebeuren", async () => {
  const r = await regel("Druk", { soort: "taak" }, [{ soort: "notitie", titel: "Druk", tekst: "{naam}", erbij: true }]);
  const zet = db.prepare("INSERT INTO tasks (user_id, title, note, repeat, tz, created, updated) VALUES (1,'d','','','Europe/Amsterdam',0,0)"); db.transaction(() => { for (let i = 0; i < PER_DAG + 5; i++) zet.run(); })(); db.prepare("UPDATE tasks SET done_at = 5 WHERE title = 'd'").run();
  for (let i = 0; i < 4; i++) await automatischRonde();
  const [nu] = (await call("GET", "/api/automatisch")).regels; assert.equal(nu.aan, false); assert.match(nu.fout, /Gestopt/); assert.equal((db.prepare("SELECT body FROM user_notes WHERE title = 'Druk'").pluck().get() as string).split("\n").length, PER_DAG);
  const t = await call("POST", "/api/taken", { titel: "Later" }); await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true }); assert.equal((await call("PATCH", `/api/automatisch/${r.id}`, { aan: true })).fout, null); assert.equal(db.prepare("SELECT COUNT(*) FROM automatisch_rij").pluck().get(), 0); await weg();
});

test("vooraf kijken verandert niets, onzin wordt geweigerd en een ander komt er niet bij", async () => {
  const p = await call("POST", "/api/automatisch/proef", { als: KPN }); assert.equal(p.items.length, 3); assert.equal(p.items[0].naam, "Y");
  await regel("a", { soort: "bestand" }, [{ soort: "taak", titel: "x" }], 400); await regel("a", { soort: "taak" }, [{ soort: "bijlagen", map: "x" }], 400); await regel("a", { soort: "taak" }, [{ soort: "taak", titel: "x", lijst: 999 }], 400);
  await regel("a", { soort: "taak" }, [{ soort: "mail", aan: "x@y.nl" }], 400); await regel("a", { soort: "tijd", elke: "week", om: "08:00" }, [{ soort: "taak", titel: "x" }], 400);
  const r = await regel("Van mij", { soort: "taak" }, [{ soort: "taak", titel: "x" }]);
  const { user } = await call("POST", "/api/users", { name: "Noor", localpart: "noor", password: "noor-password-1", invite: false }), noor = createToken({ id: user.id, sessionGen: db.prepare("SELECT session_gen FROM users WHERE id = ?").pluck().get(user.id) as number });
  assert.deepEqual((await call("GET", "/api/automatisch", undefined, 200, noor)).regels, []); for (const [m, u] of [["DELETE", ""], ["GET", "/gedaan"]]) await call(m, `/api/automatisch/${r.id}${u}`, undefined, 404, noor); await call("PATCH", `/api/automatisch/${r.id}`, { aan: false }, 404, noor);
});

test("EN en OF in dezelfde proef en in de echte ronde", async () => {
  await weg();
  const als = { soort: "mail", voorwaarden: [{ field: "from", pattern: "vreemd.test" }, { field: "subject", pattern: "olifant" }] };
  const sjabloon = { naam: "Olifant", als: { ...als, eenVan: true }, dan: [{ soort: "taak", titel: "Gevonden olifant" }] };
  await call("POST", "/api/automatisch/nakijken", sjabloon);
  assert.equal((await call("GET", "/api/automatisch")).regels.length, 0);
  await call("POST", "/api/automatisch", sjabloon);
  await mail("Mijn olifant");
  assert.equal((await call("POST", "/api/automatisch/proef", { als })).items.length, 0);
  assert.equal((await call("POST", "/api/automatisch/proef", { als: sjabloon.als })).items.length, 1);
  await automatischRonde();
  assert.ok(titels().includes("Gevonden olifant"));
});

test("mail wacht na de ingestelde tijd op een afzonderlijk akkoord, ook bij opnieuw proberen", async () => {
  await weg();
  const r = await regel("Nakijken", { ...KPN, wacht: 5, akkoord: true }, [{ soort: "taak", titel: "Na akkoord {naam}" }]);
  const vraag = async () => (await call("GET", "/api/automatisch")).regels[0].wacht;
  await mail("links"); await mail("rechts");
  const nu = Date.now(); await automatischRonde(nu);
  assert.deepEqual(await vraag(), []); await automatischRonde(nu + 6 * MIN);
  const l = await vraag(); assert.equal(l.length, 2);
  const url = `/api/automatisch/${r.id}/akkoord`;
  for (const b of l) await call("POST", url, { aanvraag: b.id, ja: b.naam === "links" });
  await call("POST", url, { aanvraag: l[0].id, ja: true }, 409);
  assert.deepEqual(await vraag(), []); assert.ok(!titels().includes("Na akkoord links"));
  await automatischRonde(nu + 7 * MIN); await automatischRonde(nu + 8 * MIN);
  assert.equal(titels().filter((t) => t === "Na akkoord links").length, 1);
  assert.ok(!titels().includes("Na akkoord rechts"));
  await mail("verlopen"); await automatischRonde(Date.now() + 6 * MIN); assert.equal((await vraag()).length, 1);
  await automatischRonde(Date.now() + 8 * DAG); assert.deepEqual(await vraag(), []);
  await weg();
});
