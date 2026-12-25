/** Een melding als iemand iets toevoegt aan iets gedeelds, albums als zoekresultaat, en bewerkte foto's in de export. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import yauzl from "yauzl";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-erbij-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "huis.test"; process.env.MAIL_FROM = "rene@huis.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { erbijRonde } = await import("../src/delen/erbij.js");

let app: Awaited<ReturnType<typeof buildApp>>, ik: string, anna: string, bram: string;
const MIN = 60_000;
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: { statusCode: number; body: string; json: () => any }, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const meldingen = async (token: string) => (ok(await call("GET", "/api/meldingen", undefined, token)).items as any[]).filter((m) => m.soort.endsWith(".erbij")).map((m) => [m.titel, m.tekst]);
const links = () => db.prepare("SELECT link FROM meldingen WHERE soort LIKE '%.erbij' ORDER BY id").pluck().all();
const deel = async (kind: string, resourceId: number, wie: "anna" | "bram", role = "write") => {
  const { id } = ok(await call("POST", "/api/sharing", { kind, resourceId, member: wie, role }));
  ok(await call("POST", `/api/sharing/${id}/respond`, { accept: true }, wie === "anna" ? anna : bram));
};
/** Alsof het daarna lang genoeg rustig was. */
const rustig = () => erbijRonde(Date.now() + 3 * MIN);
const plaatje = (kleur: string, breed = 40) => sharp({ create: { width: breed, height: 30, channels: 3, background: kleur } }).jpeg().toBuffer();
async function stuur(url: string, bestanden: [string, Buffer][], token: string) {
  const f = new FormData(); for (const [naam, inhoud] of bestanden) f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
  const r = new Response(f);
  return ok(await app.inject({ method: "POST", url, payload: Buffer.from(await r.arrayBuffer()), headers: { authorization: `Bearer ${token}`, "content-type": r.headers.get("content-type")! } })) as { id: number }[];
}
const map = async (naam: string, in_: number | null = null) => ok(await call("POST", "/api/bestanden/map", { naam, map: in_ })).id as number;

before(async () => {
  app = await buildApp(); setPassword("lang-testwachtwoord"); ik = createToken();
  for (const wie of ["Anna", "Bram"]) ok(await call("POST", "/api/users", { name: wie, localpart: wie.toLowerCase(), password: "fiets-lamp-wolk-tafel", invite: false }));
  [anna, bram] = await Promise.all(["anna", "bram"].map(async (user) => ok(await call("POST", "/api/login", { user, password: "fiets-lamp-wolk-tafel" })).token as string));
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { for (const t of ["meldingen", "deel_erbij"]) db.prepare(`DELETE FROM ${t}`).run(); });

test("foto's in een gedeeld album: één melding voor alles samen, ook voor de eigenaar, niet voor wie het deed", async () => {
  const album = ok(await call("POST", "/api/albums", { name: "Zeeland" })).id;
  await stuur(`/api/photos/upload?album=${album}`, [["voor.jpg", await plaatje("#111")]], ik); rustig();
  assert.equal(db.prepare("SELECT COUNT(*) FROM deel_erbij").pluck().get(), 0, "nog niet gedeeld");
  await deel("album", album, "anna"); await deel("album", album, "bram", "read");
  const erin = await stuur(`/api/photos/upload?album=${album}`, [["a.jpg", await plaatje("#a00")], ["b.jpg", await plaatje("#0a0")], ["c.jpg", await plaatje("#00a")]], anna);
  erbijRonde(); assert.deepEqual(await meldingen(ik), [], "nog even wachten of er meer komt");
  ok(await call("DELETE", `/api/photos/${erin[2].id}`, undefined, anna));
  rustig(); rustig();
  for (const wie of [ik, bram]) assert.deepEqual(await meldingen(wie), [["Anna zette 2 foto's in een gedeeld album", "Zeeland"]]);
  assert.deepEqual(await meldingen(anna), []); assert.deepEqual(links(), [`fotos/album/${album}`, `fotos/album/${album}`]);
  // Nog eens dezelfde foto erin zetten is niets nieuws.
  ok(await call("POST", `/api/albums/${album}/photos`, { photo_ids: [erin[0].id] }, anna)); rustig(); assert.equal((await meldingen(ik)).length, 1);
});

test("een lange upload wacht niet eindeloos, en wat ongedaan is gemaakt geeft geen melding", async () => {
  const lijst = ok(await call("POST", "/api/taken/lijsten", { naam: "Klussen" })).id; await deel("tasklist", lijst, "anna");
  const nu = Date.now(), t = ok(await call("POST", "/api/taken", { titel: "Verven", lijst }));
  db.prepare("INSERT INTO deel_erbij VALUES ('tasklist', ?, '999999', 1, ?)").run(lijst, nu + 31 * MIN);
  erbijRonde(nu + 31 * MIN); assert.deepEqual(await meldingen(anna), [["Rene zette een taak in een gedeelde lijst", "Klussen · Verven"]]);
  assert.deepEqual(links(), [`taken/${t.id}`]);
  const weg = ok(await call("POST", "/api/taken", { titel: "Toch niet", lijst })); ok(await call("DELETE", `/api/taken/${weg.id}`)); rustig();
  assert.equal((await meldingen(anna)).length, 1);
  // Uit een eigen lijst naar de gedeelde: dat is wel nieuw voor de ander.
  const los = ok(await call("POST", "/api/taken", { titel: "Behang" })); ok(await call("PATCH", `/api/taken/${los.id}`, { lijst })); rustig(); assert.equal((await meldingen(anna)).length, 2);
  ok(await call("PATCH", `/api/taken/${los.id}`, { titel: "Behangen" })); rustig(); assert.equal((await meldingen(anna)).length, 2, "wijzigen is niet toevoegen");
});

test("agenda en adresboek: los, uit een bestand en verplaatst", async () => {
  const cal = ok(await call("POST", "/api/calendars", { name: "Thuis" })).id; await deel("calendar", cal, "anna");
  const start = Date.now() + 864e5, een = ok(await call("POST", "/api/events", { calendar_id: cal, title: "Tandarts", start, end: start + 36e5 }, anna));
  rustig(); assert.deepEqual(await meldingen(ik), [["Anna zette een afspraak in een gedeelde agenda", "Thuis · Tandarts"]]); assert.deepEqual(links(), [`agenda/${een.id}`]);
  const ics = ["BEGIN:VCALENDAR", "VERSION:2.0", ...[1, 2].flatMap((n) => ["BEGIN:VEVENT", `UID:u${n}@x`, `DTSTART:2027010${n}T100000Z`, `DTEND:2027010${n}T110000Z`, `SUMMARY:Les ${n}`, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  for (let i = 0; i < 2; i++) { ok(await call("POST", "/api/calendar/import", { ics, calendar_id: cal }, anna)); rustig(); }
  assert.deepEqual((await meldingen(ik)).map((m) => m[0]).filter((t) => t.includes("2")), ["Anna zette 2 afspraken in een gedeelde agenda"], "een tweede keer inlezen is niets nieuws");

  const boek = ok(await call("POST", "/api/adresboeken", { naam: "Familie" })).id; await deel("addressbook", boek, "bram");
  const c = ok(await call("POST", "/api/contacts", { name: "Tante Jo", boek })); rustig();
  assert.equal((await meldingen(bram))[0][1], "Familie · Tante Jo");
  const weg = ok(await call("DELETE", `/api/contacts/${c.id}`)); ok(await call("POST", "/api/contacts/terugzetten", { kaart: weg.kaart, boek })); rustig();
  assert.equal((await meldingen(bram)).length, 1, "terugzetten is niets nieuws");
});

test("bestanden: ook diep in een gedeelde map, ieder hoort het één keer, en niemand hoort van wat hij niet mag zien", async () => {
  const top = await map("Huis"), sub = await map("Tuin", top), prive = await map("Geheim");
  await deel("file", top, "anna"); await deel("file", sub, "anna", "read"); await deel("file", sub, "bram");
  await stuur(`/api/bestanden/upload?map=${sub}`, [["plan.txt", Buffer.from("plan")], ["~$plan.docx", Buffer.from("slot")]], ik); rustig();
  for (const wie of [anna, bram]) assert.equal((await meldingen(wie)).length, 1);
  assert.equal((await meldingen(anna))[0][1], "Huis · plan.txt"); assert.equal((await meldingen(bram))[0][1], "Tuin · plan.txt"); assert.deepEqual(links(), [`bestanden/${sub}`, `bestanden/${sub}`]);
  await stuur(`/api/bestanden/upload?map=${sub}`, [["gras.txt", Buffer.from("gras")]], bram); rustig();
  assert.deepEqual(await meldingen(ik), [["Bram zette een bestand in een gedeelde map", "Huis · gras.txt"]]);
  // Van de bovenste map naar Tuin: nieuw voor Bram, niet voor Anna. En iets buiten de gedeelde map hoort niemand.
  const [los] = await stuur(`/api/bestanden/upload?map=${top}`, [["los.txt", Buffer.from("los")]], ik); await stuur(`/api/bestanden/upload?map=${prive}`, [["x.txt", Buffer.from("x")]], ik); rustig();
  assert.deepEqual([(await meldingen(anna)).length, (await meldingen(bram)).length], [3, 1]);
  ok(await call("PATCH", `/api/bestanden/${los.id}`, { map: sub })); rustig();
  assert.deepEqual([(await meldingen(anna)).length, (await meldingen(bram)).length], [3, 2]);
  // Een hele map erin schuiven telt de bestanden, en uitzetten geldt.
  await stuur(`/api/bestanden/upload?map=${prive}`, [["y.txt", Buffer.from("y")]], ik); ok(await call("PATCH", `/api/bestanden/${prive}`, { map: sub })); rustig();
  assert.equal((await meldingen(bram))[0][0].replace(/^.* zette/, "zette"), "zette 2 bestanden in een gedeelde map");
});

test("een album is zelf een zoekresultaat, ook als een ander het met je deelt", async () => {
  const album = ok(await call("POST", "/api/albums", { name: "Café Zürich" })).id;
  const zoek = async (token: string) => (ok(await call("GET", "/api/zoeken?q=cafe%20zurich&soort=albums", undefined, token)).groepen[0].items as any[]).map(({ id, titel, sub, naar, beeld }) => ({ id, titel, sub, naar, beeld }));
  assert.deepEqual(await zoek(ik), [{ id: album, titel: "Café Zürich", sub: "0 foto's", naar: `#fotos/album/${album}`, beeld: null }]); assert.deepEqual(await zoek(anna), []);
  const [p] = await stuur(`/api/photos/upload?album=${album}`, [["z.jpg", await plaatje("#0cc")]], ik); await deel("album", album, "anna", "read");
  const [r] = await zoek(anna); assert.equal(r.beeld, p.id); assert.match(r.sub, /^1 foto · /); assert.equal((await call("GET", `/api/photos/${r.beeld}/thumb`, undefined, anna)).statusCode, 200);
});

test("de export heeft een bewerkte foto twee keer: het origineel en zoals jij hem maakte", async () => {
  const [p, q, stuk] = await stuur("/api/photos/upload", [["bewerkt.jpg", await plaatje("#c80", 80)], ["gewoon.jpg", await plaatje("#08c", 80)], ["stuk.jpg", await plaatje("#80c", 80)]], ik);
  for (const id of [p.id, stuk.id]) ok(await call("PUT", `/api/photos/${id}/bewerking`, { snij: [0, 0, 0.5, 1], draai: 90 }));
  const heel = await plaatje("#80c", 80), bestand = path.join(process.env.DATA_DIR!, db.prepare("SELECT path FROM photos WHERE id=?").pluck().get(stuk.id) as string); assert.ok(fs.existsSync(bestand)); fs.writeFileSync(bestand, Buffer.from("geen foto"));
  const r = await call("GET", "/api/export/download"); assert.equal(r.statusCode, 200); fs.writeFileSync(bestand, heel);
  const uit = new Map<string, Buffer>();
  await new Promise<void>((klaar, mis) => yauzl.fromBuffer(r.rawPayload, { lazyEntries: true }, (e, z) => { if (e) return mis(e); z.on("end", () => klaar()); z.on("error", mis); z.on("entry", (en) => z.openReadStream(en, async (_e, s) => { const c: Buffer[] = []; for await (const b of s!) c.push(b as Buffer); uit.set(en.fileName, Buffer.concat(c)); z.readEntry(); })); z.readEntry(); }));
  const maat = async (n: string) => { const m = await sharp(uit.get(n)!).metadata(); return [m.width, m.height]; };
  assert.deepEqual(await maat(`fotos/${p.id}.jpg`), [80, 30]); assert.deepEqual(await maat(`fotos-bewerkt/${p.id}.jpg`), [30, 40]);
  assert.ok(!uit.has(`fotos-bewerkt/${q.id}.jpg`)); assert.ok(uit.has(`fotos/${stuk.id}.jpg`));
  const lijst = JSON.parse(uit.get("manifest.json")!.toString()); assert.deepEqual(lijst.notMade, [`fotos-bewerkt/${stuk.id}.jpg`]); assert.ok(lijst.files.some((f: any) => f.name === `fotos-bewerkt/${p.id}.jpg` && f.bytes === uit.get(f.name)!.length));
});
