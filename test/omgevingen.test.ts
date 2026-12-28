/** Omgevingen (src/omgevingen): maken, vullen, wisselen, weghalen, en wat van de oude keuze Werk of Privé meekomt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omgevingen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { voorstellenUren } = await import("../src/werk/uren.js");

type O = { id: number; naam: string; vast: boolean; uren: { aan: boolean; van: string } }; type Stand = { id: number; lijst: O[]; dingen: Record<string, { id: number | string; omgeving: number }[]> };
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const doe = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const fout = async (method: string, url: string, payload: unknown, code: number) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, code, r.body); };
const stand = () => doe("GET", "/api/omgevingen") as Promise<Stand>;
before(async () => { app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("zonder omgevingen verandert er niets", async () => {
  const s = await stand(); assert.deepEqual(s.lijst, []); assert.equal(s.dingen.agenda[0].omgeving, null);
  assert.equal((await doe("GET", "/api/taken?omgeving=5")).items.length, 0);
});

test("de oude keuze gaat mee, en privé telt niet mee in Werk, tenzij zelf gekoppeld", async () => {
  const zaak = (await doe("GET", "/api/calendars"))[0].id, thuis = (await doe("POST", "/api/calendars", { name: "Thuis", color: "#10b981" })).id;
  setSetting("werk-prive:1", JSON.stringify([thuis])); setSetting("werktijd:1", JSON.stringify({ uren: { aan: true, van: "09:00" } })); await doe("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const s = await stand(), [prive, werk] = s.lijst; assert.deepEqual(s.lijst.map((o) => [o.naam, o.vast]), [["Privé", true], ["Werk", false]]);
  assert.deepEqual([werk.uren.aan, werk.uren.van, prive.uren.aan], [true, "09:00", false]); assert.equal(db.prepare("SELECT COUNT(*) FROM settings WHERE key LIKE 'werk-prive%' OR key LIKE 'werktijd%'").pluck().get(), 0);
  assert.deepEqual(s.dingen.agenda.map((a) => [a.id, a.omgeving]), [[zaak, werk.id], [thuis, prive.id]]);
  const klant = (await doe("POST", "/api/klanten", { naam: "Bakker Jansen" })).id, begin = Date.parse("2026-03-04T10:00:00Z");
  const e = Number(db.prepare("INSERT INTO events (calendar_id, user_id, uid, title, start, end, updated) VALUES (?,1,'a@x','Bakker Jansen bellen',?,?,1)").run(thuis, begin, begin + 36e5).lastInsertRowid);
  const n = () => voorstellenUren(1, "2026-03-02", "2026-03-08", "Europe/Amsterdam").length;
  assert.equal(n(), 0); await doe("PUT", `/api/omgevingen/${werk.id}/dingen`, { soort: "agenda", ids: [thuis] }); assert.equal(n(), 1);
  await doe("PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "agenda", ids: [thuis] }); assert.equal(n(), 0);
  db.prepare("INSERT INTO klant_koppelingen (user_id, klant_id, soort, ding) VALUES (1,?,'agenda',?)").run(klant, e); assert.equal(n(), 1);
});

test("taken en mail per omgeving, en iets nieuws krijgt daar een plek", async () => {
  const [prive, werk] = (await stand()).lijst, titels = async (o: number) => (await doe("GET", `/api/taken?omgeving=${o}`)).items.map((t: { titel: string }) => t.titel);
  const { id: lijst } = await doe("POST", `/api/omgevingen/${werk.id}/thuis`, { soort: "takenlijst" }); assert.equal((await doe("POST", `/api/omgevingen/${werk.id}/thuis`, { soort: "takenlijst" })).id, lijst);
  assert.equal((await doe("POST", `/api/omgevingen/${prive.id}/thuis`, { soort: "takenlijst" })).id, 0); await fout("POST", `/api/omgevingen/${prive.id}/thuis`, { soort: "postvak" }, 400);
  await doe("POST", "/api/taken", { titel: "Offerte", lijst }); await doe("POST", "/api/taken", { titel: "Ramen lappen" });
  assert.deepEqual(await titels(werk.id), ["Offerte"]); assert.deepEqual(await titels(prive.id), ["Ramen lappen"]); assert.equal((await doe("GET", "/api/taken")).items.length, 2);
  db.prepare("INSERT INTO messages (user_id, message_id, thread_key, folder, from_addr, to_addrs, subject, date) VALUES (1,'m1','t','inbox','a@b.test','[]','Hoi',1)").run();
  const mail = async (o: number) => (await doe("GET", `/api/mail/messages?folder=inbox&omgeving=${o}`)).length; assert.deepEqual([await mail(prive.id), await mail(werk.id)], [1, 0]); await doe("GET", `/api/mail/folders?omgeving=${werk.id}`);
});

test("bestanden, notities, contacten en foto's per omgeving", async () => {
  const [prive, werk] = (await stand()).lijst, open = (id: number | "") => ({ authorization: `Bearer ${token}`, cookie: `omgeving=${id}` });
  const in_ = async (id: number | "", method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: open(id) }); assert.equal(r.statusCode, 200, r.body); return r.json(); };
  const map = (id: number | "", naam: string, extra = {}) => in_(id, "POST", "/api/bestanden/map", { naam, ...extra }), namen = async (q: string) => (await doe("GET", `/api/bestanden?${q}`)).items.map((f: { naam: string }) => f.naam);
  const facturen = await map(werk.id, "Facturen"); await map("", "Recepten"); await map(prive.id, "2026", { map: facturen.id });
  assert.deepEqual(await namen(`omgeving=${werk.id}`), ["Facturen"]); assert.deepEqual(await namen(`omgeving=${prive.id}`), ["Recepten"]); assert.deepEqual(await namen("omgeving=0"), ["Facturen", "Recepten"]);
  assert.equal((await doe("GET", "/api/bestanden")).items[0].omgeving, werk.id);
  // Wat in een map zit, hoort waar de map hoort; haal je het eruit, dan blijft dat zo.
  assert.deepEqual(await namen(`q=2026&omgeving=${werk.id}`), ["2026"]); assert.deepEqual(await namen(`q=2026&omgeving=${prive.id}`), []);
  const jaar = (await doe("GET", `/api/bestanden?map=${facturen.id}`)).items[0].id; await doe("PATCH", `/api/bestanden/${jaar}`, { map: null }); assert.deepEqual(await namen(`omgeving=${werk.id}`), ["2026", "Facturen"]);
  // Dezelfde naam in een andere omgeving: zeg waar het staat, en meng nooit twee mappen.
  const r = await app.inject({ method: "POST", url: "/api/bestanden/map", payload: { naam: "Facturen" }, headers: open(prive.id) }); assert.equal(r.statusCode, 409); assert.match(r.json().error, /in Werk/);
  const los = await map(prive.id, "Facturen", { hergebruik: true, hier: true }); assert.equal(los.naam, "Facturen (2)"); assert.equal((await map(prive.id, "Facturen", { hergebruik: true, hier: true })).id, los.id); assert.equal((await map(prive.id, "Facturen", { hergebruik: true })).id, facturen.id);
  await doe("PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "bestand", ids: [facturen.id] }); assert.ok((await namen(`omgeving=${prive.id}`)).includes("Facturen"));
  await doe("DELETE", `/api/bestanden/${facturen.id}`); await doe("DELETE", `/api/bestanden/${facturen.id}`); assert.equal(db.prepare("SELECT COUNT(*) FROM omgeving_plek WHERE soort = 'bestand' AND ding = ?").pluck().get(String(facturen.id)), 0);

  await in_(werk.id, "POST", "/api/notities", { titel: "Overleg" }); await in_("", "POST", "/api/notities", { titel: "Boodschappen" });
  const notities = async (o: number) => (await doe("GET", `/api/notities?omgeving=${o}`)).items.map((n: { titel: string }) => n.titel); assert.deepEqual([await notities(werk.id), await notities(prive.id)], [["Overleg"], ["Boodschappen"]]);

  const boek = (await doe("POST", `/api/omgevingen/${werk.id}/thuis`, { soort: "adresboek" })).id; assert.equal((await doe("GET", "/api/adresboeken"))[0].id, boek); assert.equal((await stand()).dingen.adresboek.find((b) => b.id === boek)!.omgeving, werk.id);

  const foto = (id: number, dag: number) => db.prepare("INSERT INTO photos (id, user_id, filename, mime, size, sha256, path, taken_at, added) VALUES (?,1,?,'image/jpeg',1,?,?,?,1)").run(id, `${id}.jpg`, `s${id}`, `p${id}`, dag); foto(901, 2); foto(902, 1);
  const album = await in_(werk.id, "POST", "/api/albums", { name: "Bouwplaats" }); await doe("POST", `/api/albums/${album.id}/photos`, { photo_ids: [901] });
  const fotos = async (o: number) => (await doe("GET", `/api/photos?omgeving=${o}`)).map((p: { id: number }) => p.id); assert.deepEqual([await fotos(werk.id), await fotos(prive.id)], [[], [901, 902]]);
  await doe("PUT", `/api/omgevingen/${werk.id}/dingen`, { soort: "album", ids: [album.id] }); assert.deepEqual([await fotos(werk.id), await fotos(prive.id)], [[901], [902]]); // de foto's uit het album gaan mee
  assert.deepEqual((await doe("GET", `/api/albums?omgeving=${prive.id}`)), []); await doe("GET", `/api/photos/map?omgeving=${werk.id}`); await doe("GET", `/api/photos/summary?omgeving=${werk.id}`); await doe("GET", `/api/photos/herinneringen?dag=2026-01-01&omgeving=${werk.id}`);
  await doe("PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "foto", ids: [901] }); await fout("PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "foto", ids: [999] }, 404); assert.deepEqual(await fotos(werk.id), []);
});

test("foto's uit een map op je telefoon", async () => {
  const sharp = (await import("sharp")).default, [prive, werk] = (await stand()).lijst;
  const stuur = async (kleur: string, telefoonmap: string) => {
    const vorm = new FormData(); vorm.append("file", new Blob([new Uint8Array(await sharp({ create: { width: 8, height: 8, channels: 3, background: kleur } }).jpeg().toBuffer())], { type: "image/jpeg" }), `${kleur}.jpg`); const uit = new Response(vorm);
    const r = await app.inject({ method: "POST", url: "/api/photos/upload", payload: Buffer.from(await uit.arrayBuffer()), headers: { authorization: `Bearer ${token}`, "x-telefoonmap": telefoonmap, "content-type": uit.headers.get("content-type")! } }); assert.equal(r.statusCode, 200, r.body); return r.json()[0].id as number;
  };
  const plek = async (id: number) => (await doe("GET", `/api/photos/${id}`)).omgeving; assert.equal(await plek(await stuur("red", "WhatsApp%20Images")), prive.id);
  assert.deepEqual((await stand()).dingen.telefoonmap, [{ id: "WhatsApp Images", naam: "WhatsApp Images", eigenaar: 1, omgeving: prive.id }]);
  await doe("PUT", `/api/omgevingen/${werk.id}/dingen`, { soort: "telefoonmap", ids: ["WhatsApp Images"] }); assert.equal(await plek(await stuur("blue", "WhatsApp%20Images")), werk.id);
});

test("zoeken en de assistent kijken in de open omgeving", async () => {
  const { opstellen } = await import("../src/assistent/index.js"), [prive, werk] = (await stand()).lijst;
  const agendas = (await stand()).dingen.agenda, bij = (o: O) => agendas.find((a) => a.omgeving === o.id)!.id, morgen = Date.now() + 864e5;
  for (const o of [prive, werk]) {
    db.prepare("INSERT INTO events (calendar_id, user_id, uid, title, start, end, updated) VALUES (?,1,?,?,?,?,1)").run(bij(o), `z${o.id}`, `Zandbak ${o.naam}`, morgen, morgen + 36e5);
    const lijst = (await doe("POST", `/api/omgevingen/${o.id}/thuis`, { soort: "takenlijst" })).id; await doe("POST", "/api/taken", { titel: `Zandbak taak ${o.naam}`, lijst: lijst || null });
    for (const [url, payload] of [["/api/notities", { titel: `Zandbak notitie ${o.naam}` }], ["/api/bestanden/map", { naam: `Zandbak ${o.naam}` }]] as const) assert.equal((await app.inject({ method: "POST", url, payload, headers: { authorization: `Bearer ${token}`, cookie: `omgeving=${o.id}` } })).statusCode, 200);
    await doe("POST", "/api/contacts", { name: `Zandbak ${o.naam}`, boek: (await doe("POST", `/api/omgevingen/${o.id}/thuis`, { soort: "adresboek" })).id || null });
  }
  const zoek = async (o?: number) => Object.fromEntries((await doe("GET", `/api/zoeken?q=zandbak${o ? `&omgeving=${o}` : ""}`)).groepen.filter((g: { totaal: number }) => g.totaal).map((g: { soort: string; totaal: number; items: { titel: string }[] }) => { assert.equal(g.totaal, g.items.length); return [g.soort, g.items.map((x) => x.titel)]; }));
  const alles = await zoek(), alleenWerk = await zoek(werk.id);
  for (const soort of ["agenda", "taken", "notities", "bestanden", "contacten"]) { assert.equal(alles[soort].length, 2, soort); assert.equal(alleenWerk[soort].length, 1, soort); assert.match(alleenWerk[soort][0], /Werk$/); }
  await doe("POST", "/api/klanten", { naam: "Zandbak BV" }); assert.equal((await zoek(werk.id)).klanten.length, 1); assert.equal((await zoek(prive.id)).klanten, undefined);
  const leest = async (o?: number) => JSON.stringify(await opstellen(1, { vraag: "Welke afspraken en taken heb ik morgen over de zandbak?" } as never, 4000, undefined, "nl", false, [], o));
  assert.match(await leest(), /Zandbak Privé/); assert.doesNotMatch(await leest(werk.id), /Privé/); assert.match(await leest(werk.id), /Zandbak taak Werk/); assert.doesNotMatch(await leest(prive.id), /Zandbak (BV|taak Werk)/);
});

test("de afzender: een zakelijk contact vanuit je privépostvak", async () => {
  const [prive, werk] = (await stand()).lijst, vraag = async (aan: string[]) => (await doe("POST", "/api/omgevingen/afzender", { postvak: 1, aan })).anders;
  const boek = (await stand()).dingen.adresboek.find((b) => b.omgeving === werk.id)!.id; await doe("POST", "/api/contacts", { name: "Piet", email: "Piet@bouw.test", boek }); await doe("POST", "/api/contacts", { name: "Oma", email: "oma@thuis.test" }); await doe("POST", "/api/klanten", { naam: "Grond", adressen: ["@grond.test"] });
  assert.equal(await vraag(["oma@thuis.test", "vreemd@x.test"]), null); assert.deepEqual(await vraag(["oma@thuis.test", "piet@bouw.test"]), { wie: "piet@bouw.test", omgeving: werk.id }); assert.deepEqual(await vraag(["wie@grond.test"]), { wie: "wie@grond.test", omgeving: werk.id });
  await doe("PUT", `/api/omgevingen/${werk.id}/dingen`, { soort: "postvak", ids: [1] }); assert.equal(await vraag(["piet@bouw.test"]), null); await doe("PUT", `/api/omgevingen/${prive.id}/dingen`, { soort: "postvak", ids: [1] });
  assert.ok((await doe("GET", "/api/omgevingen/ruimte"))[werk.id] > 0);
});

test("maken, wijzigen en weghalen: er gaat niets verloren", async () => {
  const kleur = "#a73528", s: Stand = await doe("POST", "/api/omgevingen", { naam: " Bedrijf  B ", soort: "bedrijf", kleur }); assert.equal(s.lijst.at(-1)!.naam, "Bedrijf B");
  await fout("POST", "/api/omgevingen", { naam: "bedrijf b", soort: "bedrijf", kleur }, 409); await fout("POST", "/api/omgevingen", { naam: "Alles", soort: "prive", kleur }, 409); await fout("PATCH", "/api/omgevingen/999", { naam: "x" }, 404);
  await fout("PUT", `/api/omgevingen/${s.id}/dingen`, { soort: "agenda", ids: [999] }, 404); await fout("DELETE", `/api/omgevingen/${s.id}`, { naar: s.id }, 400);
  const agenda = s.dingen.agenda[0].id; await doe("PUT", `/api/omgevingen/${s.id}/dingen`, { soort: "agenda", ids: [agenda] });
  const [prive, werk] = s.lijst; let na: Stand = await doe("DELETE", `/api/omgevingen/${s.id}`, { naar: werk.id }); assert.equal(na.dingen.agenda[0].omgeving, werk.id);
  // Haal je je vaste weg, dan wordt de andere de vaste en gaat alles mee.
  na = await doe("DELETE", `/api/omgevingen/${prive.id}`, { naar: werk.id }); assert.deepEqual(na.lijst.map((o) => [o.id, o.vast]), [[werk.id, true]]); assert.ok(Object.values(na.dingen).flat().every((d) => d.omgeving === werk.id));
  assert.equal(db.prepare("SELECT COUNT(*) FROM calendars WHERE user_id = 1").pluck().get(), 2);
});

test("meldingen van een omgeving alleen op vaste tijden, de rest daarna in één bericht", async () => {
  const { meld } = await import("../src/meldingen/index.js"), { meldRonde } = await import("../src/meldingen/rondes.js"), werk = (await stand()).lijst[0].id;
  const wo = (uur: string) => Date.parse(`2026-03-04T${uur}:00+01:00`), rij = (s: string) => db.prepare("SELECT telefoon, wacht FROM meldingen WHERE sleutel = ?").get(s) as { telefoon: number; wacht: number };
  const m = (sleutel: string, nu: number, extra = {}) => meld(1, "werk.offerte", { titel: "Akkoord", sleutel, ...extra }, nu), uren = (aan: boolean) => doe("PATCH", `/api/omgevingen/${werk}`, { uren: { aan, van: "08:00" } });
  await uren(false); m("uit", wo("22:00")); assert.equal(rij("uit").wacht, 0); await uren(true);
  m("overdag", wo("10:00")); m("avond", wo("22:00")); m("zaterdag", wo("10:00") + 3 * 864e5); m("toch", wo("22:00"), { buitenWerktijd: true }); meld(1, "agenda.boeking", { titel: "Kapper", sleutel: "thuis" }, wo("22:00"));
  assert.deepEqual(["overdag", "avond", "zaterdag", "toch", "thuis"].map((s) => rij(s).wacht), [0, 1, 1, 0, 0]);
  meldRonde(wo("23:00")); assert.equal(rij("avond").wacht, 1); meldRonde(wo("08:01") + 864e5); assert.equal(rij("avond").wacht, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.samenvatting'").pluck().get(), 1);
});

test("mail van een klant wacht op antwoord tot je terugschrijft of archiveert", async () => {
  const { wachtOpAntwoord } = await import("../src/werk/week.js"), nu = Date.now(), dag = 864e5;
  await doe("POST", "/api/klanten", { naam: "Els", adressen: ["els@els.test"] });
  const mail = (folder: string, van: string, naar: string, date: number) => Number(db.prepare("INSERT INTO messages (user_id, message_id, thread_key, folder, from_addr, to_addrs, subject, date) VALUES (1,?,?,?,?,?,'Vraag',?)").run(`${van}${date}`, "t", folder, van, JSON.stringify([{ address: naar }]), date).lastInsertRowid);
  const wie = async () => (await wachtOpAntwoord(1, nu)).map((x) => x.klant);
  mail("inbox", "nieuws@winkel.test", "rene@huis.test", nu - 2 * dag); mail("inbox", "els@els.test", "rene@huis.test", nu - 36e5); assert.deepEqual(await wie(), []);
  const id = mail("inbox", "Els@els.test", "rene@huis.test", nu - 2 * dag); assert.deepEqual(await wie(), ["Els"]);
  mail("sent", "rene@huis.test", "els@els.test", nu - 3 * dag); assert.deepEqual(await wie(), ["Els"]); const terug = mail("sent", "rene@huis.test", "ELS@els.test", nu - dag); assert.deepEqual(await wie(), []);
  db.prepare("DELETE FROM messages WHERE id = ?").run(terug); db.prepare("UPDATE messages SET folder = 'archive' WHERE id = ?").run(id); assert.deepEqual(await wie(), []);
});
