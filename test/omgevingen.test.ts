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

type O = { id: number; naam: string; vast: boolean; uren: { aan: boolean; van: string } }; type Stand = { id: number; lijst: O[]; dingen: Record<string, { id: number; omgeving: number }[]> };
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
  const wie = () => wachtOpAntwoord(1, nu).map((x) => x.klant);
  mail("inbox", "nieuws@winkel.test", "rene@huis.test", nu - 2 * dag); mail("inbox", "els@els.test", "rene@huis.test", nu - 36e5); assert.deepEqual(wie(), []);
  const id = mail("inbox", "Els@els.test", "rene@huis.test", nu - 2 * dag); assert.deepEqual(wie(), ["Els"]);
  mail("sent", "rene@huis.test", "els@els.test", nu - 3 * dag); assert.deepEqual(wie(), ["Els"]); const terug = mail("sent", "rene@huis.test", "ELS@els.test", nu - dag); assert.deepEqual(wie(), []);
  db.prepare("DELETE FROM messages WHERE id = ?").run(terug); db.prepare("UPDATE messages SET folder = 'archive' WHERE id = ?").run(id); assert.deepEqual(wie(), []);
});
