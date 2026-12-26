/** Wat er nieuw bij komt, hoort in de omgeving die open staat of die je bij het importeren koos: ook wat niet één voor één wordt gemaakt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "omg-binnen-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { newProgress, processTakeout } = await import("../src/import/takeout.js");
const { ZipArchive } = await import("archiver");
const sharp = (await import("sharp")).default;

type Stand = { lijst: { id: number; naam: string; soort: string }[]; dingen: Record<string, { id: number; naam: string; omgeving: number }[]> };
let app: Awaited<ReturnType<typeof buildApp>>, prive = 0, werk = 0;
const doe = async (method: string, url: string, payload?: unknown, kop: Record<string, string> = {}) => {
  const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${createToken()}`, "x-omgeving": String(werk), ...kop } });
  assert.equal(r.statusCode, 200, r.body); return r.json();
};
const plek = async (soort: string, naam: string) => ((await doe("GET", "/api/omgevingen")) as Stand).dingen[soort].find((d) => d.naam === naam)?.omgeving;
before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); await doe("PUT", "/api/gebruik", { soort: "bedrijf" });
  const { lijst } = await doe("POST", "/api/omgevingen/begin", {}) as Stand; prive = lijst[0].id; werk = lijst[1].id;
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een nieuwe agenda, lijst of adresboek, een agenda die je volgt en een set komen in de open omgeving", async () => {
  await doe("POST", "/api/calendars", { name: "Planning" }); assert.equal(await plek("agenda", "Planning"), werk);
  await doe("POST", "/api/taken/lijsten", { naam: "Klus" }); assert.equal(await plek("takenlijst", "Klus"), werk);
  await doe("POST", "/api/adresboeken", { naam: "Relaties" }); assert.equal(await plek("adresboek", "Relaties"), werk);
  await doe("POST", "/api/agenda-volgen", { soort: "feestdagen" }); assert.equal(await plek("agenda", "Feestdagen"), werk);
  await doe("POST", "/api/sets/salon", { delen: ["agendas", "lijsten", "mappen"] });
  assert.deepEqual([await plek("agenda", "Rooster"), await plek("takenlijst", "Openen en sluiten"), await plek("bestand", "Salon")], [werk, werk, werk]);
  await doe("POST", "/api/calendars", { name: "Thuis" }, { "x-omgeving": "0" }); assert.equal(await plek("agenda", "Thuis"), prive);
});

test("de map van een klant staat bij het bedrijf van die klant", async () => {
  const map = async (naam: string, omgeving: number) => { const k = await doe("POST", "/api/klanten", { naam }, { "x-omgeving": String(omgeving) }); await doe("POST", `/api/klanten/${k.id}/map`, {}, { "x-omgeving": "0" }); };
  await map("Bakker", werk); assert.equal(await plek("bestand", "Klanten"), werk);
  const { id } = await doe("POST", "/api/omgevingen", { naam: "Studio Zuid", soort: "bedrijf", kleur: "#b3392f" });
  await map("Visser", id); assert.equal(await plek("bestand", "Klanten Studio Zuid"), id); assert.equal(await plek("bestand", "Klanten"), werk);
  await map("Slager", werk); assert.deepEqual(db.prepare("SELECT p.name FROM files f JOIN files p ON p.id = f.parent_id WHERE f.name IN ('Bakker', 'Visser', 'Slager') ORDER BY f.name").pluck().all(), ["Klanten", "Klanten", "Klanten Studio Zuid"]);
});

test("een import komt in de gekozen omgeving; wat er al stond blijft waar het is", async () => {
  await doe("POST", "/api/calendars", { name: "Sport" }, { "x-omgeving": "0" });
  const jpg = (r: number) => sharp({ create: { width: 40, height: 30, channels: 3, background: { r, g: 90, b: 20 } } }).jpeg().toBuffer();
  const z = new ZipArchive(), file = path.join(tmp, "takeout.zip"), ics = (uid: string) => `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART:20260105T100000Z\r\nDTEND:20260105T110000Z\r\nSUMMARY:x\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
  const inhoud: [string, string | Buffer][] = [["Takeout/Drive/plan.txt", "plan"], ["Takeout/Agenda/Zaak.ics", ics("a")], ["Takeout/Agenda/Sport.ics", ics("b")], ["Takeout/Contacten/Alle.vcf", "BEGIN:VCARD\r\nVERSION:3.0\r\nFN:Piet Pers\r\nEMAIL:piet@pers.test\r\nEND:VCARD\r\n"],
    ["Takeout/Keep/idee.json", JSON.stringify({ title: "Idee", textContent: "bellen", createdTimestampUsec: 1700000000000000 })], ["Takeout/Tasks/Tasks.json", JSON.stringify({ items: [{ title: "My Tasks", items: [{ title: "Factuur", status: "needsAction", created: "2026-01-01T10:00:00Z" }] }, { title: "Beurs", items: [{ title: "Stand huren", status: "needsAction", created: "2026-01-02T10:00:00Z" }] }] })],
    ["Takeout/Google Foto's/2024/pand.jpg", await jpg(200)]];
  for (const [name, x] of inhoud) z.append(Buffer.from(x as string), { name, date: new Date("2024-03-01T12:00:00Z") });
  await new Promise<void>((r) => { z.pipe(fs.createWriteStream(file)).on("close", () => r()); void z.finalize(); });
  const p = { ...newProgress(), omgeving: werk }; await processTakeout([{ path: file, name: "takeout.zip" }], tmp, p, () => {}); assert.deepEqual(p.mislukt, []);
  assert.deepEqual([await plek("bestand", "Google Drive"), await plek("agenda", "Zaak"), await plek("agenda", "Sport"), await plek("takenlijst", "Beurs")], [werk, werk, prive, werk]);
  const titels = (await doe("GET", `/api/taken?omgeving=${werk}&aantal=200`)).items.map((t: { titel: string }) => t.titel); assert.ok(titels.includes("Factuur") && titels.includes("Stand huren"));
  assert.equal(db.prepare("SELECT omgeving_id FROM omgeving_plek p JOIN photos f ON p.soort = 'foto' AND p.ding = CAST(f.id AS TEXT) WHERE f.filename = 'pand.jpg'").pluck().get(), werk);
  assert.equal(db.prepare("SELECT omgeving_id FROM omgeving_plek p JOIN user_notes n ON p.soort = 'notitie' AND p.ding = CAST(n.id AS TEXT) WHERE n.title = 'Idee'").pluck().get(), werk);
  assert.equal(db.prepare("SELECT omgeving_id FROM omgeving_plek p JOIN contact_boek b ON p.soort = 'adresboek' AND p.ding = CAST(b.boek_id AS TEXT) JOIN contacts c ON c.id = b.contact_id WHERE c.name = 'Piet Pers'").pluck().get(), werk);
  const r = await app.inject({ method: "POST", url: "/api/import/start", payload: { omgeving: 999 }, headers: { authorization: `Bearer ${createToken()}` } }); assert.ok([400, 404].includes(r.statusCode));
});

test("Personen toont alleen wie er in de open omgeving op de foto staat", async () => {
  await doe("PUT", "/api/faces/settings", { enabled: true });
  const foto = db.prepare("SELECT id FROM photos WHERE filename = 'pand.jpg'").pluck().get() as number, wie = Number(db.prepare("INSERT INTO face_people (user_id, name, created) VALUES (1, 'Anna', 0)").run().lastInsertRowid);
  db.prepare("INSERT INTO faces (photo_id, user_id, x, y, w, h, score, embedding, person_id, created) VALUES (?,1,0.1,0.1,0.3,0.3,0.9,'',?,0)").run(foto, wie);
  const namen = async (o: number) => (await doe("GET", `/api/faces?omgeving=${o}`)).people.map((x: { name: string }) => x.name);
  assert.deepEqual(await namen(werk), ["Anna"]); assert.deepEqual(await namen(prive), []); assert.deepEqual((await doe("GET", "/api/faces")).people.length, 1);
});

test("Regels en Wat moet er nog staan helemaal in het Engels", async () => {
  const en = { "accept-language": "en" }, regels = (await doe("GET", "/api/beleid", undefined, en)).instellingen as { naam: string; keuzes: [unknown, string][] | null }[];
  assert.ok(regels.some((i) => i.naam === "How long things stay in the trash" && i.keuzes!.some(([k, n]) => k === 180 && n === "Half a year")));
  assert.ok((await doe("GET", "/api/doen", undefined, en)).items.some((d: { titel: string }) => d.titel === "Set up your workspace"));
});
