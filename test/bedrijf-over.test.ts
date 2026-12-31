/** Een heel bedrijf overzetten van Microsoft 365, tegen een nagebootst bedrijf: alleen lezen, niets dubbel, niets stil kwijt, en na afloop kan de cloud er niet meer bij. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { APP, GEHEIM, nepBedrijf, TENANT } from "./helpers/bedrijf.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bedrijf-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "zaak.test", MAIL_FROM: "rene@zaak.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MICROSOFT } = await import("../src/gdrive/onedrive.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { bijhoudenRonde } = await import("../src/bijhouden/index.js");
const { INLOG, BEDRIJF, PERSOON } = await import("../src/bedrijfover/toegang.js");
const { bedrijfRonde, GEDULD } = await import("../src/bedrijfover/index.js");
const { childByName } = await import("../src/bestanden/store.js");

let app: Awaited<ReturnType<typeof buildApp>>, b: Awaited<ReturnType<typeof nepBedrijf>>, token = "";
type P = Awaited<ReturnType<Awaited<ReturnType<typeof nepBedrijf>>["persoon"]>>;
let rene: P, jan: P, info: P, oud: P;
const doe = async (method: string, url: string, body?: unknown, code = 200, wie = token) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${wie}`, host: "cloud.zaak.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => (await doe("GET", "/api/bedrijfover")).stand;
/** Rondes alsof er steeds tien minuten voorbij zijn. */
const rondes = async (n = 4) => {
  for (let i = 0; i < n; i++) {
    db.prepare("UPDATE bedrijf_over SET wacht = 0").run(); db.prepare("UPDATE bedrijf_over_mens SET gekeken = CASE WHEN gekeken IS NULL THEN NULL ELSE MIN(gekeken, ?) END, wacht = 0").run(Date.now() - 11 * 60_000);
    db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); db.prepare("UPDATE bijhouden_bron SET wacht = 0").run(); db.prepare("UPDATE bijhouden_plek SET gekeken = NULL WHERE aan = 1").run();
    await bedrijfRonde(); await gdriveRonde(); await bijhoudenRonde();
  }
  await bedrijfRonde();
};
const mail = (userId: number) => (db.prepare("SELECT subject, folder, labels, is_read, is_starred FROM messages WHERE user_id = ? ORDER BY subject").all(userId) as { subject: string; folder: string; labels: string; is_read: number; is_starred: number }[]).map((m) => `${m.subject}|${m.folder}${m.labels === "[]" ? "" : m.labels}${m.is_read ? "|gelezen" : ""}${m.is_starred ? "|ster" : ""}`);
const idVan = (local: string) => db.prepare("SELECT id FROM users WHERE localpart = ?").pluck().get(local) as number;
const mensen = async (q = "") => (await doe("GET", `/api/bedrijfover/mensen${q}`)).mensen as { id: number; naam: string; adres: string; uit: boolean; doel: string; hier: { id: number; naam: string } | null; stand: string; fout: string | null; mail: { hier: number; nog: number; mis: number }; bestanden: { hier: number; nog: number } | null }[];
const eigen = { tenant: TENANT, id: APP, geheim: GEHEIM };

before(async () => {
  b = await nepBedrijf(); INLOG.basis = b.basis; MICROSOFT.basis = b.basis; lokaalVoorTests(true); GEDULD.ms = 0;
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  rene = await b.persoon("Rene van Es", "rene@bedrijf.test"); jan = await b.persoon("Jan Smit", "jan@bedrijf.test"); info = await b.persoon("Info", "info@bedrijf.test", { uit: true, spullen: false }); oud = await b.persoon("Oud Collega", "oud@bedrijf.test", { uit: true, spullen: false });
  await b.persoon("Een gast", "gast@elders.test", { gast: true, spullen: false, mail: false }); await b.persoon("Zonder adres", null, { spullen: false });
  rene.bericht("inbox", "Welkom", { gelezen: true }); rene.bericht("sentitems", "Offerte", { gelezen: true });
  const klanten = jan.map("Klanten"), jansen = jan.map("Jansen", klanten); const [postvakIn] = ["inbox"];
  jan.bericht(postvakIn, "Vraag"); jan.bericht(postvakIn, "Belangrijk", { ster: true, gelezen: true }); jan.bericht(postvakIn, "Derde"); jan.bericht("sentitems", "Antwoord", { gelezen: true }); jan.bericht("archive", "Oud", { gelezen: true, datum: "2020-01-01T10:00:00Z" });
  jan.bericht(jansen, "Bestelling", { gelezen: true }); jan.bericht("drafts", "Concept", { concept: true }); jan.bericht("deleteditems", "Weggegooid"); jan.bericht("junkemail", "Reclame");
  jan.spul.afspraak(jan.agenda, "Overleg", "2026-12-28T10:00:00Z", "2026-12-28T11:00:00Z"); jan.spul.contact({ displayName: "Klaas Klant", givenName: "Klaas", surname: "Klant", emailAddresses: [{ address: "klaas@klant.test", name: "Klaas" }] });
  jan.spul.taak(jan.spul.lijst("Taken"), "Bellen"); jan.spul.zet("plan", { name: "Plan.txt", data: "het plan" });
  info.bericht("inbox", "Aanvraag");
});
after(async () => { lokaalVoorTests(false); await app.close(); b.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen de eigenaar, en niemand maakt zelf een koppeling naar een collega", async () => {
  assert.equal((await doe("GET", "/api/bedrijfover")).stand, null);
  for (const dienst of [BEDRIJF, PERSOON]) await doe("POST", "/api/koppelingen", { dienst, velden: { bedrijf: "x", gebruiker: jan.id, tenant: TENANT } }, dienst === BEDRIJF ? 400 : 409);
  assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0);
  assert.match((await doe("POST", "/api/bedrijfover/aanmelden", {}, 409)).error, /aanbieder/);
});

test("een eigen aanmelding: elke fout in gewone taal, en het geheim komt nooit terug", async () => {
  assert.match((await doe("POST", "/api/bedrijfover/eigen", { ...eigen, tenant: "bedrijf.nl" }, 400)).error, /precies over/);
  assert.match((await doe("POST", "/api/bedrijfover/eigen", { ...eigen, tenant: APP }, 400)).error, /kent dit bedrijf niet/);
  assert.match((await doe("POST", "/api/bedrijfover/eigen", { ...eigen, geheim: "fout" }, 400)).error, /geheim van de aanmelding/);
  b.staat.akkoord = false; assert.match((await doe("POST", "/api/bedrijfover/eigen", eigen, 400)).error, /geen akkoord/); b.staat.akkoord = true;
  assert.equal(await stand(), null); const r = await doe("POST", "/api/bedrijfover/eigen", eigen); assert.equal(r.stand.stand, "lezen"); assert.equal(r.stand.via, "eigen");
  assert.ok(!JSON.stringify([r, await doe("GET", "/api/koppelingen")]).includes(GEHEIM)); assert.ok(!(db.prepare("SELECT velden FROM koppelingen").pluck().get() as string).includes(GEHEIM));
});

test("de lijst: wie er al is, wie nieuw is, en wie daar niet kan inloggen", async () => {
  const team = await b.schijf("Verkoop", [jan.id]); team.map("lijsten", "Lijsten"); team.zet("prijs", { name: "Prijzen.txt", data: "tien euro", in: "lijsten" }); const direct = await b.schijf("Directie", null); direct.zet("geheim", { name: "Cijfers.txt", data: "omzet" });
  await rondes(1); const s = await stand(); assert.deepEqual([s.stand, s.naam, s.mist, s.mensen.alle, s.mensen.mee, s.schijven.alle, s.schijven.mee, s.fout], ["kiezen", "bedrijf.test", [], 4, 2, 2, 0, null]);
  assert.deepEqual((await mensen()).map((m) => [m.naam, m.doel, m.hier?.naam ?? null, m.uit]), [["Jan Smit", "nieuw", null, false], ["Rene van Es", "bestaand", "Rene", false], ["Info", "niet", null, true], ["Oud Collega", "niet", null, true]]);
  assert.deepEqual((await mensen("?zoek=SMIT")).map((m) => m.naam), ["Jan Smit"]); assert.deepEqual((await doe("GET", "/api/bedrijfover/schijven")).schijven.map((x: { naam: string; leden: number }) => [x.naam, x.leden]), [["Directie", 0], ["Verkoop", 1]]);
  assert.equal(b.staat.opgehaald.length, 0, "er is nog niets opgehaald"); assert.equal(db.prepare("SELECT COUNT(*) FROM users").pluck().get(), 0);
});

test("eerst één persoon proberen", async () => {
  const ik = (await mensen()).find((m) => m.hier)!; const r = await doe("POST", "/api/bedrijfover/begin", { proef: ik.id }); assert.deepEqual(r.nieuw, []); await rondes();
  assert.deepEqual(mail(1), ["Offerte|sent|gelezen", "Welkom|inbox|gelezen"]); const s = await stand(); assert.deepEqual([s.stand, s.mensen.bezig, s.mensen.wacht], ["loopt", 1, 1]); assert.equal(idVan("jan"), undefined);
});

test("iedereen: mail met mappen als label, agenda, contacten, taken, bestanden en gedeelde schijven", async () => {
  const l = await mensen(), sch = (await doe("GET", "/api/bedrijfover/schijven")).schijven as { id: number; naam: string }[];
  await doe("PUT", "/api/bedrijfover/kies", { mensen: [{ id: l.find((m) => m.naam === "Info")!.id, doel: "postvak" }], schijven: sch.map((x) => ({ id: x.id, doel: "nieuw" })) });
  const r = await doe("POST", "/api/bedrijfover/begin", {}); assert.equal(r.nieuw.length, 1); assert.match(r.nieuw[0].inviteUrl, /uitnodiging=/); assert.equal(r.nieuw[0].address, "jan@zaak.test"); await rondes();
  const id = idVan("jan"); assert.deepEqual(mail(id), ["Antwoord|sent|gelezen", "Belangrijk|inbox|gelezen|ster", "Bestelling|archive[\"Klanten/Jansen\"]|gelezen", "Derde|inbox", "Oud|archive|gelezen", "Vraag|inbox"]);
  assert.deepEqual(mail(idVan("info")), ["Aanvraag|inbox"]); assert.equal(db.prepare("SELECT kind FROM postvakken WHERE user_id = ?").pluck().get(idVan("info")), "adres");
  assert.deepEqual(db.prepare("SELECT title FROM events WHERE user_id = ?").pluck().all(id), ["Overleg"]); assert.deepEqual(db.prepare("SELECT title FROM tasks WHERE user_id = ?").pluck().all(id), ["Bellen"]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM contacts WHERE user_id = ? AND name = 'Klaas Klant'").pluck().get(id), 1);
  const map = childByName(id, null, "OneDrive")!; assert.ok(childByName(id, map.id, "Plan.txt"));
  // De schijf van het team is van een groep met Jan erin; van de andere weten we niet wie erbij hoort, dus die is alleen van de eigenaar.
  const groep = (naam: string) => db.prepare("SELECT u.id FROM users u JOIN groepen g ON g.user_id = u.id WHERE u.name = ?").pluck().get(naam) as number, leden = (g: number) => db.prepare("SELECT user_id FROM groep_leden WHERE groep_id = ?").pluck().all(g);
  assert.deepEqual([leden(groep("Verkoop")), leden(groep("Directie"))], [[id], [1]]); const v = childByName(groep("Verkoop"), null, "Verkoop")!, li = childByName(groep("Verkoop"), v.id, "Lijsten")!; assert.ok(childByName(groep("Verkoop"), li.id, "Prijzen.txt"));
  const s = await stand(); assert.deepEqual([s.mail, s.bestanden, s.fout], [{ hier: 9, nog: 0, mis: 0 }, { hier: 3, nog: 0, mis: 0 }, null]); assert.ok(s.binnen); assert.equal(b.staat.anders, 0); assert.ok(b.staat.meest <= 3, `hooguit drie tegelijk (${b.staat.meest})`);
  assert.ok(!b.staat.opgehaald.some((x) => ["Concept", "Weggegooid", "Reclame"].includes(x)));
  assert.deepEqual(db.prepare("SELECT titel FROM meldingen WHERE soort = 'cloud.bedrijfover'").pluck().all(), ["Alles van je bedrijf is binnen"]);
});

test("bijhouden: nieuw, gelezen, verplaatst en weggegooid, zonder iets dubbel op te halen", async () => {
  const id = idVan("jan"), n = b.staat.opgehaald.length, box = jan; const nieuw = box.bericht("inbox", "Zesde"); void nieuw; await rondes(1); assert.equal(b.staat.opgehaald.length, n + 1);
  const berichten = db.prepare("SELECT subject FROM messages WHERE user_id = ?").pluck().all(id) as string[]; assert.equal(berichten.length, 7);
  const vraag = box.bericht("inbox", "Zevende"); await rondes(1); box.gelezen(vraag); await rondes(1); assert.ok(mail(id).includes("Zevende|inbox|gelezen")); assert.equal(b.staat.opgehaald.length, n + 2, "gelezen is geen nieuw bericht");
  const kl = box.map("Archief 2026"); box.verplaats(vraag, kl); await rondes(1); assert.ok(mail(id).includes("Zevende|archive[\"Archief 2026\"]|gelezen"), mail(id).join()); assert.equal(b.staat.opgehaald.length, n + 2, "verplaatst is geen nieuw bericht");
  box.wegDoen(vraag); await rondes(1); assert.equal(mail(id).length, 8, "daar weggegooid blijft hier");
  // Hier gelezen blijft hier gelezen.
  db.prepare("UPDATE messages SET is_read = 1 WHERE user_id = ? AND subject = 'Derde'").run(id); b.staat.storing = "verlopen"; box.bericht("inbox", "Achtste"); await rondes(1); b.staat.storing = ""; await rondes(1); assert.ok(mail(id).includes("Derde|inbox|gelezen") && mail(id).includes("Achtste|inbox")); assert.equal(b.staat.opgehaald.length, n + 3);
});

test("iedereen ziet dat zijn mail is overgezet, en alleen dat van zichzelf", async () => {
  const id = idVan("jan"); db.prepare("UPDATE users SET status = 'active' WHERE id = ?").run(id); await rondes(1); const zijn = createToken({ id, sessionGen: 0 });
  assert.deepEqual(db.prepare("SELECT titel, telefoon FROM meldingen WHERE user_id = ? AND soort = 'cloud.overgezet'").all(id), [{ titel: "Je mail en bestanden van Microsoft 365 komen hierheen", telefoon: 0 }]);
  const mij = await doe("GET", "/api/bedrijfover/mij", undefined, 200, zijn); assert.deepEqual([mij.van.length, mij.van[0].adres, mij.van[0].bedrijf, mij.van[0].mail.hier], [1, "jan@bedrijf.test", "bedrijf.test", 9]); assert.equal((await doe("GET", "/api/me", undefined, 200, zijn)).user.overgezet, true);
  for (const [m, u] of [["GET", ""], ["GET", "/mensen"], ["POST", "/begin"], ["POST", "/stop"]]) await doe(m, `/api/bedrijfover${u}`, m === "POST" ? {} : undefined, 403, zijn);
  assert.deepEqual((db.prepare("SELECT soort, COUNT(*) AS n FROM cloud_log WHERE soort LIKE 'overzet%' GROUP BY soort ORDER BY soort").all() as { soort: string; n: number }[]).map((r) => [r.soort, r.n]), [["overzet", 3], ["overzet-begin", 1]]);
});

test("Microsoft neemt de toegang niet meer aan: alleen de eigenaar hoort het, en daarna gaat het gewoon verder", async () => {
  b.staat.toegang.clear(); jan.bericht("inbox", "Negende"); await rondes(2); assert.ok(mail(idVan("jan")).includes("Negende|inbox"), "een nieuwe toegang halen we zelf"); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen WHERE fout IS NOT NULL").pluck().get(), 0);
  b.staat.akkoord = false; b.staat.toegang.clear(); await rondes(3); const s = await stand(); assert.match(s.fout, /geen akkoord/); assert.equal(s.opnieuw, true); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen WHERE fout IS NOT NULL").pluck().get(), 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.koppeling'").pluck().get(), 0); b.staat.akkoord = true; await doe("POST", "/api/bedrijfover/nu", {}); await rondes(1); assert.equal((await stand()).fout, null);
});

test("druk bij Microsoft: even wachten, niets kwijt", async () => {
  b.staat.storing = "druk"; jan.bericht("inbox", "Tiende"); await bedrijfRonde(); await rondes(1); assert.ok(!mail(idVan("jan")).includes("Tiende|inbox")); b.staat.storing = ""; await rondes(1); assert.ok(mail(idVan("jan")).includes("Tiende|inbox"));
});

test("afronden: nog één keer kijken, agenda's worden gewoon, en de cloud kan er niet meer bij", async () => {
  jan.bericht("inbox", "Op het laatst"); jan.spul.zet("laatste", { name: "Laatste.txt", data: "nog net" }); await doe("POST", "/api/bedrijfover/afronden", {}); await rondes(4); const id = idVan("jan"), s = await stand();
  assert.deepEqual([s.stand, s.mensen.klaar, s.schijven.klaar, s.bestanden.hier, s.mail.nog], ["klaar", 3, 2, 4, 0]); assert.ok(mail(id).includes("Op het laatst|inbox")); assert.ok(childByName(id, childByName(id, null, "OneDrive")!.id, "Laatste.txt"));
  assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0); await rondes(1); assert.equal(db.prepare("SELECT COUNT(*) FROM agenda_volgen").pluck().get(), 0, "een gewone agenda"); assert.deepEqual(db.prepare("SELECT title FROM events WHERE user_id = ?").pluck().all(id), ["Overleg"]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM contacts WHERE user_id = ? AND name = 'Klaas Klant'").pluck().get(id), 1); for (const t of ["bedrijf_over_mail", "bedrijf_over_map", "gdrive_ding", "bijhouden_plek"]) assert.equal(db.prepare(`SELECT COUNT(*) FROM ${t}`).pluck().get(), 0, t);
  const n = b.staat.vragen.length; await rondes(2); assert.equal(b.staat.vragen.length, n, "er wordt niets meer gevraagd"); assert.equal(b.staat.anders, 0); assert.equal(oud.adres && idVan("oud"), undefined);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = ? AND soort = 'cloud.overgezet'").pluck().get(id), 2);
});

test("nog een keer beginnen haalt mail niet dubbel, en een kortere periode en een ontbrekende toestemming werken", async () => {
  b.staat.rechten.delete("Calendars.Read"); await doe("POST", "/api/bedrijfover/eigen", eigen); await rondes(1); let s = await stand(); assert.deepEqual([s.stand, s.mist, s.kan.agenda, s.kan.mail], ["kiezen", ["agenda"], false, true]);
  const id = idVan("jan"), n = mail(id).length, op = b.staat.opgehaald.length; await doe("PUT", "/api/bedrijfover/kies", { delen: { vanaf: "2025-01-01", bestanden: false } }); await doe("POST", "/api/bedrijfover/begin", {}); await rondes(3);
  assert.equal(mail(id).length, n); assert.equal(b.staat.opgehaald.length, op, "wat er al is wordt niet opgehaald"); s = await stand(); assert.ok(s.binnen, JSON.stringify(s));
  const m = db.prepare("SELECT id FROM bedrijf_over_mens WHERE user_id = ? AND stand='bezig'").pluck().get(id);
  db.prepare("INSERT INTO bedrijf_over_mail (mens_id,extern,user_id,map,keer,opnieuw,mis) VALUES (?, 'nietbinnen', ?, 'inbox', 6, 9e15, 'te groot')").run(m,id);
  assert.equal((await stand()).mail.mis, 1);
  assert.ok((await stand()).uitzonderingen);
  await doe("POST", "/api/bedrijfover/afronden", {}, 409);
  await doe("POST", "/api/bedrijfover/stop", {}); assert.equal((await stand()).stand, "gestopt");
  assert.equal((await stand()).mail.mis, 1); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0); await doe("POST", "/api/bedrijfover/nu", {}, 409); b.staat.rechten.add("Calendars.Read");
});
