/** Dropbox bijhouden, tegen een nagebootste Dropbox. Dropbox noemt alleen plekken; hier kijken we of de nummers en mappen dan toch kloppen. De motor zelf staat in google-drive.test.ts. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepDropbox } from "./helpers/dropbox.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "dropbox-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { DROPBOX } = await import("../src/gdrive/dropbox.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { childByName } = await import("../src/bestanden/store.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { paths } = await import("../src/config.js");

let app: Awaited<ReturnType<typeof buildApp>>, m: Awaited<ReturnType<typeof nepDropbox>>, token = "", id = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => (await doe("GET", "/api/gdrive?dienst=opslag-server")).bronnen.find((b: { id: string }) => b.id === id);
/** Een ronde alsof er tien minuten voorbij zijn. */
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); db.prepare("UPDATE gdrive_ding SET opnieuw = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
const inhoud = (sha: string) => fs.readFileSync(path.join(paths.files, sha.slice(0, 2), sha), "utf8");
function boom(): Record<string, string> {
  const uit: Record<string, string> = {}, loop = (ouder: number, pad: string) => { for (const f of db.prepare("SELECT id, name, is_folder, sha256 FROM files WHERE parent_id = ? AND deleted_at IS NULL ORDER BY name").all(ouder) as { id: number; name: string; is_folder: number; sha256: string }[]) { if (f.is_folder) loop(f.id, `${pad}${f.name}/`); else uit[pad + f.name] = inhoud(f.sha256); } };
  const top = childByName(1, null, "Dropbox"); if (top) loop(top.id, ""); return uit;
}
const versies = (...pad: string[]) => { const f = pad.reduce((o, p) => childByName(1, o?.id ?? null, p)!, undefined as ReturnType<typeof childByName>)!; return db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(f.id); };

before(async () => {
  m = await nepDropbox(4); Object.assign(DROPBOX, { aanmelden: `${m.basis}/auth`, token: `${m.basis}/token`, basis: m.basis, inhoud: m.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  m.map("/Werk"); m.map("/Werk/Oud"); m.zet("/Werk/Oud/Akte.txt", "akte"); m.zet("/Werk/Plan.docx", "plan"); m.zet("/Brief É.txt", "beste");
  m.zet("/Notulen.paper", "agenda", { als: { export_as: "html", export_options: ["html", "markdown"] } }); m.zet("/Begroting.gsheet", "cijfers", { als: { export_as: "xlsx" } }); m.zet("/Bord.ding", "x", { als: {} }); m.zet("/Werk/Lied.mp3", "la", { dicht: true });
  m.staat.omgekeerd = true;
});
after(async () => { lokaalVoorTests(false); await app.close(); m.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen: alleen leesrecht, op het scherm bij de andere opslag, en eerst alleen kijken", async () => {
  const s = await doe("GET", "/api/gdrive?dienst=opslag-server"); assert.deepEqual(s.diensten[0], { id: "dropbox", naam: "Dropbox" });
  id = (await doe("POST", "/api/koppelingen", { dienst: "dropbox", velden: { id: "sleutel-1" } })).id;
  const meldAan = async () => { const a = await doe("POST", `/api/koppelingen/${id}/aanmelden`); assert.equal(a.manier, "plak"); assert.match((await doe("POST", `/api/koppelingen/${id}/afronden`, { code: "zomaar" }, 400)).error, /klopt niet of is verlopen/); return doe("POST", `/api/koppelingen/${id}/afronden`, { code: ` ${m.log(a.adres)} ` }); };
  m.staat.storing = "scope"; assert.match((await meldAan()).fout, /mag nog niet lezen. Zet bij Permissions de vinkjes aan/); m.staat.storing = "";
  const af = await meldAan(), q = m.staat.adres!.searchParams;
  assert.deepEqual([af.fout, af.naam, q.get("scope"), q.get("token_access_type")], [null, "Dropbox, ik@voorbeeld.test", "account_info.read files.metadata.read files.content.read", "offline"]);
  await ronde(); const b = await stand(); assert.deepEqual([b.aan, b.lezen, b.aantal, b.binnen, b.mapnaam, b.fout, b.elke], [false, false, 6, 0, "Dropbox", null, 600_000]); assert.deepEqual([b.lijsten.soort, b.lijsten.buiten], [1, 0]); assert.equal(m.staat.opgehaald.length, 0);
  const { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`); assert.deepEqual(mappen.map((x: { naam: string }) => x.naam), ["Werk"]); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen?in=${encodeURIComponent(mappen[0].id)}`)).mappen.map((x: { naam: string }) => x.naam), ["Oud"]);
});

test("ophalen: ook documenten van Paper en Google, en een geweigerd bestand houdt de rest niet tegen", async () => {
  await doe("PUT", `/api/gdrive/${id}`, { aan: true }); await ronde();
  assert.deepEqual(boom(), { "Begroting.xlsx": "xlsx:cijfers", "Brief É.txt": "beste", "Notulen.md": "markdown:agenda", "Werk/Oud/Akte.txt": "akte", "Werk/Plan.docx": "plan" });
  assert.match((await doe("GET", `/api/gdrive/${id}/lijst?wat=mis`)).items[0].mis, /om de rechten van een ander/); m.weg("/Werk/Lied.mp3"); await ronde(); const s = await stand(); assert.deepEqual([s.aantal, s.binnen, s.lijsten.mis], [5, 5, 0]);
  const n = m.staat.opgehaald.length, v = m.staat.vragen.length; await ronde(); assert.equal(m.staat.opgehaald.length, n, "niets twee keer ophalen"); assert.equal(m.staat.vragen.length, v + 1, "één vraag als er niets veranderde"); assert.equal(m.staat.anders, 0);
});

test("bijhouden: nieuw, gewijzigd, hernoemd, een hele map verplaatst en weg", async () => {
  const n = m.staat.opgehaald.length; m.map("/Nieuw"); m.zet("/Nieuw/Lijst.txt", "lijst"); m.zet("/brief é.txt", "beste lezer"); m.naar("/Werk", "/Nieuw/Zaak"); m.naar("/Nieuw/Zaak/Plan.docx", "/Nieuw/Zaak/Plan 2026.docx"); m.weg("/Notulen.paper"); await ronde();
  assert.deepEqual(boom(), { "Begroting.xlsx": "xlsx:cijfers", "brief é.txt": "beste lezer", "Notulen.md": "markdown:agenda", "Nieuw/Lijst.txt": "lijst", "Nieuw/Zaak/Oud/Akte.txt": "akte", "Nieuw/Zaak/Plan 2026.docx": "plan" });
  assert.deepEqual(m.staat.opgehaald.slice(n).sort(), ["Lijst.txt", "brief é.txt"]); assert.equal(versies("Dropbox", "brief é.txt"), 1); assert.equal((await stand()).lijsten.weg, 1);
});

test("weggegooid en meteen opnieuw neergezet is hetzelfde bestand; na langere tijd is het iets anders", async () => {
  // Veel programma's bewaren zo: het oude weg, een nieuw bestand ervoor in de plaats.
  m.weg("/Nieuw/Lijst.txt"); m.zet("/Nieuw/Lijst.txt", "langere lijst"); await ronde(); let b = boom(); assert.deepEqual([b["Nieuw/Lijst.txt"], b["Nieuw/Lijst (2).txt"]], ["langere lijst", undefined]); assert.equal(versies("Dropbox", "Nieuw", "Lijst.txt"), 1);
  m.weg("/Nieuw/Lijst.txt"); await ronde(); assert.equal(boom()["Nieuw/Lijst.txt"], "langere lijst"); m.zet("/Nieuw/Lijst.txt", "heel iets anders"); await ronde(); b = boom(); assert.equal(b["Nieuw/Lijst.txt"], "langere lijst", "wat hier bewaard bleef, blijft"); assert.equal(Object.values(b).filter((x) => x === "heel iets anders").length, 1);
  // Ook een hele map, met een eigen keuze erbij.
  const { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`), nieuw = mappen.find((x: { naam: string }) => x.naam === "Nieuw"), k = (await stand()).keuze, zaak = (await doe("GET", `/api/gdrive/${id}/mappen?in=${encodeURIComponent(nieuw.id)}`)).mappen[0];
  await doe("PUT", `/api/gdrive/${id}`, { keuze: { ...k, mappen: [{ ...zaak, aan: false, ouders: [nieuw.id] }] } }); await ronde(); const n = m.staat.opgehaald.length;
  m.weg("/Nieuw"); m.map("/Nieuw"); m.map("/Nieuw/Zaak"); m.zet("/Nieuw/Zaak/Geheim.txt", "niet mee"); m.zet("/Nieuw/Wel.txt", "wel mee"); await ronde(); const na = (await stand()).keuze.mappen;
  assert.equal(childByName(1, childByName(1, null, "Dropbox")!.id, "Nieuw (2)"), undefined); assert.equal(boom()["Nieuw/Wel.txt"], "wel mee"); assert.deepEqual(m.staat.opgehaald.slice(n), ["Wel.txt"]); assert.equal(na[0].id, m.staat.items.get("/nieuw/zaak")!.id); assert.deepEqual(na[0].ouders, [m.staat.items.get("/nieuw")!.id]);
});

test("een bestand komt op de plek van een ander: beide blijven hier bestaan", async () => {
  m.zet("/A.txt", "a"); m.zet("/B.txt", "b"); await ronde(); m.weg("/B.txt"); m.naar("/A.txt", "/B.txt"); await ronde(); assert.deepEqual(Object.values(boom()).filter((x) => x === "a" || x === "b").sort(), ["a", "b"]);
});

test("fouten: druk, een verlopen plek, een half bestand en een verlopen aanmelding", async () => {
  m.staat.storing = "druk"; await doe("POST", `/api/gdrive/${id}/nu`); await ronde(); assert.match((await stand()).fout, /Dropbox is nu niet bereikbaar/);
  m.staat.storing = "kapot"; m.zet("/Los.txt", "heel"); await ronde(); assert.equal((await stand()).lijsten.mis, 1); assert.equal(boom()["Los.txt"], undefined);
  m.staat.storing = "verlopen"; m.weg("/Begroting.gsheet"); await ronde(); m.staat.storing = ""; await ronde(); const s = await stand(); assert.deepEqual([s.fout, s.lijsten.mis], [null, 0]); assert.equal(boom()["Los.txt"], "heel"); assert.equal(boom()["Begroting.xlsx"], "xlsx:cijfers");
  const { dicht, veldenVan } = await import("../src/koppelingen/basis.js"), loopAf = () => { const r = db.prepare("SELECT id, velden FROM koppelingen WHERE id = ?").get(id) as { id: string; velden: string }; db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(id, { ...veldenVan(r), _tot: "1" }), id); };
  loopAf(); await ronde(); assert.equal((await stand()).opnieuwAanmelden, false);
  m.staat.vernieuw.clear(); loopAf(); await ronde(); assert.equal((await stand()).opnieuwAanmelden, true); assert.equal(m.staat.anders, 0);
});

test("pas aan de slag als alle servers mee zijn", async () => {
  const echt = runtime.featureMissing; try { runtime.featureMissing = (f: string) => f === "dropbox-v1"; assert.match((await doe("PUT", `/api/gdrive/${id}`, { aan: false }, 409)).error, /Dropbox bijhouden kan zodra/); assert.equal((await doe("GET", "/api/gdrive?dienst=opslag-server")).reden, null); } finally { runtime.featureMissing = echt; }
});
