/** OneDrive bijhouden, tegen een nagebootste Microsoft: alleen lezen, niets dubbel en niets stil kwijt. De motor zelf staat in google-drive.test.ts. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepOneDrive } from "./helpers/onedrive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "onedrive-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MICROSOFT } = await import("../src/gdrive/onedrive.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { addFile, childByName, createFolder, trash } = await import("../src/bestanden/store.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { paths } = await import("../src/config.js");

let app: Awaited<ReturnType<typeof buildApp>>, m: Awaited<ReturnType<typeof nepOneDrive>>, token = "", id = "", nr = 0;
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async (i = id) => (await doe("GET", "/api/gdrive?dienst=onedrive")).bronnen.find((b: { id: string }) => b.id === i);
/** Een ronde alsof er tien minuten voorbij zijn. */
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); db.prepare("UPDATE gdrive_ding SET opnieuw = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
/** Wat er in een map staat, als pad: inhoud. */
function boom(map: string): Record<string, string> {
  const uit: Record<string, string> = {}, loop = (ouder: number, pad: string) => { for (const f of db.prepare("SELECT id, name, is_folder, sha256 FROM files WHERE parent_id = ? AND deleted_at IS NULL").all(ouder) as { id: number; name: string; is_folder: number; sha256: string }[]) { if (f.is_folder) loop(f.id, `${pad}${f.name}/`); else uit[pad + f.name] = fs.readFileSync(path.join(paths.files, f.sha256.slice(0, 2), f.sha256), "utf8"); } };
  const top = childByName(1, null, map); if (top) loop(top.id, ""); return uit;
}
const zoek = (...pad: string[]) => pad.reduce((f, p) => childByName(1, f?.id ?? null, p)!, undefined as ReturnType<typeof childByName>)!;
function legNeer(ouder: number, name: string, inhoud: string, updated?: number, vervang = false) {
  const file = path.join(tmp, `los${++nr}`); fs.writeFileSync(file, inhoud);
  return addFile(file, { owner: 1, parent: ouder, name, size: Buffer.byteLength(inhoud), sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), updated }, vervang).file;
}
async function koppel() {
  const k = await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1", geheim: m.staat.geheim } }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), p = await app.inject({ method: "GET", url: m.log(adres) });
  assert.equal(p.statusCode, 200, p.body);
  const af = await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] }); assert.equal(af.fout, null); return { ...af, adres };
}

before(async () => {
  m = await nepOneDrive(3); Object.assign(MICROSOFT, { aanmelden: `${m.basis}/auth`, token: `${m.basis}/token`, basis: m.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  m.map("werk", "Werk"); m.map("oud", "Oud", "werk"); m.zet("brief", { name: "Brief.txt", data: "beste" }); m.zet("plan", { name: "Plan.docx", mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", data: "plan", in: "werk" }); m.zet("akte", { name: "Akte.txt", data: "akte", in: "oud" });
  m.zet("nota", { name: "Notitieblok", soort: "pakket" }); m.zet("team", { name: "Map van een ander", soort: "elders" }); m.zet("virus", { name: "Virus.exe", data: "x", onveilig: true });
});
after(async () => { lokaalVoorTests(false); await app.close(); m.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen: alleen leesrecht, alleen voor jezelf, en eerst alleen kijken", async () => {
  const k = await koppel(), u = new URL(k.adres); id = k.id; assert.equal(k.naam, "OneDrive, ik@werk.test"); assert.equal(u.searchParams.get("scope"), "https://graph.microsoft.com/Files.Read offline_access");
  assert.match((await doe("PATCH", `/api/koppelingen/${id}`, { gedeeld: true }, 400)).error, /alleen voor jezelf/);
  await ronde(); const b = await stand(); assert.deepEqual([b.aan, b.lezen, b.aantal, b.binnen, b.mapnaam, b.fout], [false, false, 3, 0, "OneDrive", null]); assert.deepEqual([b.lijsten.soort, b.lijsten.dicht, b.lijsten.buiten], [2, 1, 0]);
  assert.equal(m.staat.opgehaald.length, 0); assert.deepEqual((await doe("GET", "/api/gdrive")).bronnen, [], "niet bij Google Drive"); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen`)).mappen, [{ id: "werk", naam: "Werk" }]);
});

test("ophalen in de gekozen omgeving; de sleutel gaat niet mee naar het tijdelijke adres", async () => {
  await doe("POST", "/api/omgevingen/begin"); const omg = (await doe("GET", "/api/gdrive?dienst=onedrive")).omgevingen as { id: number; naam: string }[]; assert.equal(omg.length, 2);
  await doe("PUT", `/api/gdrive/${id}`, { aan: true, omgeving: 999 }, 404); assert.equal(childByName(1, null, "OneDrive"), undefined);
  await doe("PUT", `/api/gdrive/${id}`, { aan: true, omgeving: omg[1].id }); await ronde();
  assert.deepEqual(boom("OneDrive"), { "Brief.txt": "beste", "Werk/Plan.docx": "plan", "Werk/Oud/Akte.txt": "akte" }); const b = await stand(); assert.deepEqual([b.binnen, b.omgeving], [3, omg[1].id]);
  assert.equal(zoek("OneDrive", "Brief.txt").updated, Date.parse(m.staat.items.get("brief")!.tijd)); assert.deepEqual([m.staat.anders, m.staat.sleutelMee], [0, 0]);
  assert.equal((await doe("PUT", `/api/gdrive/${id}`, { omgeving: omg[0].id })).omgeving, omg[0].id); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.onedrive'").pluck().get(), 1);
  const n = m.staat.opgehaald.length; await ronde(); assert.equal(m.staat.opgehaald.length, n, "niets twee keer ophalen");
});

test("bijhouden: nieuw, gewijzigd, hernoemd, verplaatst en weg", async () => {
  m.staat.meteen = true; // zoals het vanaf april 2027 gaat
  m.map("nieuw", "Nieuw"); m.zet("lijst", { name: "Lijst.txt", data: "lijst", in: "nieuw" }); m.zet("brief", { data: "beste lezer" }); m.zet("akte", { name: "Akte 2026.txt", in: "nieuw" }); m.map("werk", "Zaak"); m.weg("plan"); await ronde();
  assert.deepEqual(boom("OneDrive"), { "Brief.txt": "beste lezer", "Zaak/Plan.docx": "plan", "Nieuw/Lijst.txt": "lijst", "Nieuw/Akte 2026.txt": "akte" }); assert.equal((await stand()).lijsten.weg, 1);
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(zoek("OneDrive", "Brief.txt").id), 1); m.staat.meteen = false;
});

test("hier gewijzigd of weggegooid: dat blijft zo, de versie van OneDrive komt ernaast", async () => {
  const f = zoek("OneDrive", "Brief.txt"); db.prepare("UPDATE files SET created = created - 60000 WHERE id = ?").run(f.id); legNeer(f.parent_id!, f.name, "van mij", undefined, true); m.zet("brief", { data: "van onedrive" }); trash(zoek("OneDrive", "Nieuw", "Lijst.txt")); m.zet("lijst", { data: "langere lijst" }); await ronde();
  const b = boom("OneDrive"); assert.deepEqual([b["Brief.txt"], b["Brief (OneDrive).txt"], b["Nieuw/Lijst.txt"]], ["van mij", "van onedrive", undefined]); const s = await stand(); assert.deepEqual([s.lijsten.anders, s.lijsten.hierweg], [1, 1]);
});

test("fouten: druk, een geweigerd of half bestand, een verlopen plek en een verlopen aanmelding", async () => {
  m.staat.storing = "weigert"; m.zet("los", { name: "Los.txt", data: "heel" }); await ronde(); let s = await stand(); assert.deepEqual([s.fout, s.lijsten.mis, s.opnieuwAanmelden], [null, 1, false]); assert.match((await doe("GET", `/api/gdrive/${id}/lijst?wat=mis`)).items[0].mis, /Microsoft gaf dit bestand niet door/);
  m.staat.storing = "kapot"; await ronde(); assert.equal((await stand()).lijsten.mis, 1); assert.equal(boom("OneDrive")["Los.txt"], undefined);
  m.staat.storing = "druk"; await doe("POST", `/api/gdrive/${id}/nu`); await ronde(); assert.match((await stand()).fout, /Microsoft is nu niet bereikbaar/);
  m.staat.storing = "verlopen"; m.staat.items.delete("akte"); await ronde(); m.staat.storing = ""; await ronde(); s = await stand(); assert.deepEqual([s.fout, s.lijsten.mis, s.lijsten.weg], [null, 0, 2]); assert.equal(boom("OneDrive")["Los.txt"], "heel"); assert.equal(boom("OneDrive")["Nieuw/Akte 2026.txt"], "akte");
  const { dicht, veldenVan } = await import("../src/koppelingen/index.js"), loopAf = () => { const r = db.prepare("SELECT id, velden FROM koppelingen WHERE id = ?").get(id) as { id: string; velden: string }; db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(id, { ...veldenVan(r), _tot: "1" }), id); };
  loopAf(); await ronde(); assert.equal((await stand()).opnieuwAanmelden, false); m.staat.vernieuw.clear(); loopAf(); await ronde(); assert.equal((await stand()).opnieuwAanmelden, true); assert.deepEqual([m.staat.anders, m.staat.sleutelMee], [0, 0]);
});

test("een map die er al is: zelfde inhoud niet dubbel, iets anders met dezelfde naam blijft staan", async () => {
  const voor = boom("OneDrive"); await doe("DELETE", `/api/koppelingen/${id}`); await ronde(); assert.deepEqual(boom("OneDrive"), voor, "ontkoppelen laat alles staan"); assert.equal(db.prepare("SELECT COUNT(*) FROM gdrive_ding").pluck().get(), 0);
  m.staat.items.clear(); m.zet("a", { name: "A.txt", data: "zelfde" }); m.zet("b", { name: "B.txt", data: "van onedrive" }); const top = createFolder(1, null, "Zelf gekopieerd"); legNeer(top.id, "A.txt", "zelfde"); legNeer(top.id, "B.txt", "iets heel anders");
  id = (await koppel()).id; await doe("PUT", `/api/gdrive/${id}`, { mapnaam: "Zelf gekopieerd", aan: true }); await ronde(); assert.deepEqual(boom("Zelf gekopieerd"), { "A.txt": "zelfde", "B.txt": "iets heel anders", "B (OneDrive).txt": "van onedrive" });
});

test("geen OneDrive bij dit account, en pas aan de slag als alle servers mee zijn", async () => {
  m.staat.storing = "geen"; await ronde(); assert.match((await stand()).fout, /geen OneDrive/); m.staat.storing = "";
  const echt = runtime.featureMissing; try { runtime.featureMissing = (f: string) => f === "onedrive-v1"; assert.match((await doe("GET", "/api/gdrive?dienst=onedrive")).reden, /OneDrive bijhouden kan zodra/); assert.equal((await doe("GET", "/api/gdrive")).reden, null); await doe("PUT", `/api/gdrive/${id}`, { aan: false }, 409); } finally { runtime.featureMissing = echt; }
});
