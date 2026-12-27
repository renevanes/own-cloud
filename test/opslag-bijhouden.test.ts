/** Bestanden bijhouden van opslag met WebDAV: Nextcloud, een server die bijna niets vertelt, en een andere Eigen Cloud. De motor zelf staat in google-drive.test.ts. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepOpslag, type Knoop } from "./helpers/nep-opslag.js";
import { nepDav } from "./helpers/nep-dav.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opslagbij-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { DIENSTEN } = await import("../src/gdrive/webdav.js");
const { lezer } = await import("../src/gdrive/lezer.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { addFile, childByName, createFolder, trash } = await import("../src/bestanden/store.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { paths } = await import("../src/config.js");

type Opslag = Awaited<ReturnType<typeof nepOpslag>>;
let app: Awaited<ReturnType<typeof buildApp>>, token = "", nc: Opslag, kaal: Opslag, dav: Awaited<ReturnType<typeof nepDav>>, nr = 0; const k: Record<string, Knoop> = {};
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
const scherm = () => doe("GET", "/api/gdrive?dienst=opslag-server"), stand = async (id: string) => (await scherm()).bronnen.find((b: { id: string }) => b.id === id);
/** Een ronde alsof er een dag voorbij is (`dag`), of net genoeg tijd om weer te kijken. */
const ronde = async (dag = false) => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); if (dag) db.prepare(`UPDATE gdrive_bron SET token = json_set(token, '$.v', 1) WHERE fase = 'bij'`).run(); db.prepare("UPDATE gdrive_ding SET opnieuw = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
const koppel = (dienst: string, velden: Record<string, string>, code = 200) => doe("POST", "/api/koppelingen", { dienst, velden: { gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234", ...velden } }, code);
function boom(map: string): Record<string, string> {
  const uit: Record<string, string> = {}, loop = (ouder: number, pad: string) => { for (const f of db.prepare("SELECT id, name, is_folder, sha256 FROM files WHERE parent_id = ? AND deleted_at IS NULL ORDER BY name").all(ouder) as { id: number; name: string; is_folder: number; sha256: string }[]) if (f.is_folder) loop(f.id, `${pad}${f.name}/`); else uit[pad + f.name] = inhoud(f.sha256); };
  const top = childByName(1, null, map); if (top) loop(top.id, ""); return uit;
}
const inhoud = (sha: string) => fs.readFileSync(path.join(paths.files, sha.slice(0, 2), sha), "utf8");
const zoek = (...pad: string[]) => pad.reduce((f, p) => childByName(1, f?.id ?? null, p)!, undefined as ReturnType<typeof childByName>)!;
function legNeer(ouder: number, name: string, data: string, vervang = false) { const file = path.join(tmp, `los${++nr}`); fs.writeFileSync(file, data); return addFile(file, { owner: 1, parent: ouder, name, size: Buffer.byteLength(data), sha256: crypto.createHash("sha256").update(data).digest("hex") }, vervang).file; }

before(async () => {
  lokaalVoorTests(true); app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); nc = await nepOpslag("nextcloud", { basis: "/remote.php/dav/files/ik" }); dav = await nepDav("nextcloud", undefined, undefined, nc.antwoord); kaal = await nepOpslag("kaal");
  k.werk = nc.map("Werk & meer"); k.oud = nc.map("Oud 50%", k.werk); k.plan = nc.zet("Plan #1.txt", "plan", k.werk); k.akte = nc.zet("Akte.txt", "akte", k.oud); k.brief = nc.zet("Brief é.txt", "beste"); nc.zet(".DS_Store", "x"); nc.zet("Leeg.txt", "");
  k.kluis = nc.map("Kluis"); k.kluis.slot = true; nc.zet("abc123", "onleesbaar", k.kluis);
});
after(async () => { lokaalVoorTests(false); await app.close(); nc.dicht(); dav.dicht(); kaal.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke dienst heeft een vast adres of een adres dat je invult, en alleen leesvragen", () => {
  for (const d of DIENSTEN) { const v = { adres: "https://wolk.voorbeeld.nl/apps/files/files/12?dir=/", nummer: "https://ksuite.infomaniak.com/kdrive/app/drive/4567/files/1" }; for (const a of d.zoek(v)) assert.match(a, /^https:\/\/[^ ]+\/$/, a); assert.ok(lezer(d.id)); }
  const van = (id: string, v = {}) => DIENSTEN.find((d) => d.id === id)!.zoek(v); assert.deepEqual(van("opslag-kdrive", { nummer: " 4567 " }), ["https://4567.connect.kdrive.infomaniak.com/"]);
  assert.equal(van("dav-nextcloud", { adres: "https://huis.nl/wolk/index.php/apps/files/" })[0], "https://huis.nl/wolk/remote.php/dav/"); assert.equal(van("opslag-server", { adres: "https://huis.nl/mijn/map" })[0], "https://huis.nl/mijn/map/");
});

test("Nextcloud: met de aanmelding die er al is voor je agenda, en eerst alleen kijken", async () => {
  dav.map("personal", { naam: "Persoonlijk", soort: "calendar" }); const { id } = await koppel("dav-nextcloud", { adres: `${dav.adres}/apps/files/files/12?dir=/` });
  let s = await scherm(); assert.deepEqual([s.bronnen, s.gekoppeld], [[], [{ id, naam: "Nextcloud, ik@voorbeeld.test" }]]); assert.ok(s.diensten.some((d: { id: string }) => d.id === "opslag-stack")); assert.deepEqual((await doe("GET", "/api/gdrive")).gekoppeld, [], "niet bij Google Drive");
  await ronde(); assert.equal(nc.staat.vragen.length, 0, "niets lezen zolang niemand erom vraagt");
  assert.equal((await doe("POST", "/api/gdrive", { koppeling: id })).mapnaam, "Nextcloud"); await ronde(); s = await stand(id); assert.deepEqual([s.aan, s.lezen, s.aantal, s.binnen, s.fout, s.samen, s.lijsten.soort], [false, false, 4, 0, null, true, 1]); assert.equal(nc.staat.opgehaald.length, 0);
  const { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`); assert.deepEqual(mappen.map((m: { naam: string }) => m.naam), ["Kluis", "Werk & meer"]); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen?in=${mappen[1].id}`)).mappen, [{ id: `f${k.oud.nr}`, naam: "Oud 50%" }]);
  await doe("PUT", `/api/gdrive/${id}`, { aan: true }); await ronde(); assert.deepEqual(boom("Nextcloud"), { "Brief é.txt": "beste", "Leeg.txt": "", "Werk & meer/Plan #1.txt": "plan", "Werk & meer/Oud 50%/Akte.txt": "akte" });
  assert.equal(zoek("Nextcloud", "Brief é.txt").updated, k.brief.tijd); await doe("POST", "/api/gdrive", { koppeling: id }); assert.equal((await scherm()).bronnen.length, 1); assert.equal(nc.staat.anders, 0);
});

test("Nextcloud: één vraag als er niets veranderde, en anders alleen de mappen waar iets gebeurde", async () => {
  const { id } = (await scherm()).bronnen[0]; nc.staat.vragen.length = 0; nc.staat.opgehaald.length = 0; await ronde(); assert.deepEqual([...new Set(nc.staat.vragen)], ["0 /"]); assert.equal((await stand(id)).elke, 600_000);
  k.nieuw = nc.map("Nieuw"); k.diep = nc.map("Diep", k.nieuw); nc.zet("Lijst.txt", "lijst", k.diep); nc.zet("Plan #1.txt", "plan twee", k.werk); nc.staat.vragen.length = 0; await ronde();
  assert.deepEqual(boom("Nextcloud"), { "Brief é.txt": "beste", "Leeg.txt": "", "Werk & meer/Plan #1.txt": "plan twee", "Werk & meer/Oud 50%/Akte.txt": "akte", "Nieuw/Diep/Lijst.txt": "lijst" }); assert.ok(!nc.staat.vragen.includes("1 /Werk & meer/Oud 50%/"), "daar veranderde niets");
  assert.deepEqual(nc.staat.opgehaald.sort(), ["Lijst.txt", "Plan #1.txt"]); assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(zoek("Nextcloud", "Werk & meer", "Plan #1.txt").id), 1);
});

test("Nextcloud: hernoemd, verplaatst en weg, ook een hele map, zonder iets opnieuw op te halen", async () => {
  nc.staat.opgehaald.length = 0; const akte = zoek("Nextcloud", "Werk & meer", "Oud 50%", "Akte.txt").id;
  nc.naar(k.oud, { in: k.nieuw, naam: "Archief" }); nc.naar(k.brief, { naam: "Brief 2.txt", in: k.werk }); nc.weg([...nc.knopen].find((x) => x.naam === "Leeg.txt")!); await ronde();
  assert.deepEqual(boom("Nextcloud"), { "Leeg.txt": "", "Werk & meer/Plan #1.txt": "plan twee", "Werk & meer/Brief 2.txt": "beste", "Nieuw/Archief/Akte.txt": "akte", "Nieuw/Diep/Lijst.txt": "lijst" });
  assert.deepEqual(nc.staat.opgehaald, []); assert.equal(zoek("Nextcloud", "Nieuw", "Archief", "Akte.txt").id, akte); const { id } = (await scherm()).bronnen[0]; assert.equal((await stand(id)).lijsten.weg, 1);
  // Wat er na het verplaatsen in de map verandert, komt gewoon mee.
  nc.zet("Akte.txt", "akte 2", k.oud); await ronde(); assert.equal(boom("Nextcloud")["Nieuw/Archief/Akte.txt"], "akte 2");
});

test("Nextcloud: een map die op twee plekken staat springt niet heen en weer", async () => {
  nc.staat.ook.push({ knoop: k.diep, in: nc.top }); nc.zet("Los.txt", "los"); await ronde(); const eerst = boom("Nextcloud"); assert.deepEqual([eerst["Diep/Lijst.txt"], eerst["Nieuw/Diep/Lijst.txt"]], ["lijst", "lijst"]);
  nc.staat.opgehaald.length = 0; await ronde(true); await ronde(true); assert.deepEqual(boom("Nextcloud"), eerst); assert.deepEqual(nc.staat.opgehaald, []); nc.staat.ook.length = 0; nc.zet("Los.txt", "los 2"); await ronde(true); assert.equal(boom("Nextcloud")["Nieuw/Diep/Lijst.txt"], "lijst");
});

test("hier gewijzigd of weggegooid blijft zo", async () => {
  const f = zoek("Nextcloud", "Los.txt"); db.prepare("UPDATE files SET created = created - 60000 WHERE id = ?").run(f.id); legNeer(f.parent_id!, f.name, "van mij", true); nc.zet("Los.txt", "van daar"); trash(zoek("Nextcloud", "Nieuw", "Diep", "Lijst.txt")); await ronde();
  const b = boom("Nextcloud"); assert.deepEqual([b["Los.txt"], b["Los (Nextcloud).txt"], b["Nieuw/Diep/Lijst.txt"]], ["van mij", "van daar", undefined]);
});

test("storingen: één kapotte map of bestand houdt de rest niet tegen, en een half antwoord gooit niets weg", async () => {
  const { id } = (await scherm()).bronnen[0], voor = boom("Nextcloud"); k.werk.mis = 503; nc.zet("Extra.txt", "extra"); await ronde(true); let s = await stand(id); assert.deepEqual([s.fout, s.lijsten.soort], [null, 2]); assert.equal(boom("Nextcloud")["Extra.txt"], "extra"); assert.equal(boom("Nextcloud")["Werk & meer/Plan #1.txt"], voor["Werk & meer/Plan #1.txt"]);
  k.werk.mis = undefined; await ronde(true); assert.equal((await stand(id)).lijsten.soort, 1);
  const stuk = nc.zet("Stuk.txt", "stuk"); stuk.mis = 500; nc.zet("Goed.txt", "goed"); await ronde(); s = await stand(id); assert.deepEqual([s.fout, s.lijsten.mis], [null, 1]); assert.equal(boom("Nextcloud")["Goed.txt"], "goed"); stuk.mis = undefined; await ronde(); assert.equal(boom("Nextcloud")["Stuk.txt"], "stuk");
  const weg = (await stand(id)).lijsten.weg; nc.staat.half = true; await ronde(true); s = await stand(id); assert.match(s.fout, /geen leesbaar antwoord/); assert.equal(s.lijsten.weg, weg); nc.staat.half = false;
  nc.staat.status = 503; await ronde(); assert.match((await stand(id)).fout, /Nextcloud is nu niet bereikbaar/); nc.staat.status = 0; await ronde(); assert.equal((await stand(id)).fout, null);
  nc.staat.wachtwoord = "anders"; nc.zet("Los.txt", "weer"); await ronde(); assert.equal((await stand(id)).opnieuwAanmelden, true); assert.deepEqual((await stand(id)).fout?.length > 0, true); nc.staat.wachtwoord = "app-1234"; await doe("DELETE", `/api/koppelingen/${id}`); await ronde();
});

test("een server die alleen naam, grootte en tijd geeft: hernoemen en verplaatsen worden toch herkend", async () => {
  const m = kaal.map("Foto's 2026"), n = kaal.map("Nog een", m); for (let i = 0; i < 300; i++) kaal.zet(`Foto ${i}.jpg`, `foto-${i}`, m); const a = kaal.zet("A.txt", "aaa", n), b = kaal.zet("B.txt", "bbb"), c = kaal.zet("C.txt", "ccc", n);
  assert.match((await koppel("opslag-server", { adres: `${kaal.adres}/opslag`, wachtwoord: "fout" }, 400)).error, /app-wachtwoord/); assert.match((await koppel("opslag-server", { adres: `${kaal.adres}/ergens-anders` }, 400)).error, /Klopt het adres/);
  const { id, naam } = await koppel("opslag-server", { adres: `${kaal.adres}/opslag` }); assert.equal(naam, "127.0.0.1, ik@voorbeeld.test"); await ronde(); assert.equal((await stand(id)).mapnaam, "127.0.0.1"); await doe("PUT", `/api/gdrive/${id}`, { aan: true, mapnaam: "Schijf" }); await ronde();
  const s = await stand(id); assert.deepEqual([s.aantal, s.binnen, s.elke], [303, 303, 3_600_000]); assert.equal(db.prepare("SELECT titel FROM meldingen WHERE soort = 'cloud.opslagdienst' ORDER BY id DESC LIMIT 1").pluck().get(), "Je opslag is binnen"); assert.equal(boom("Schijf")["Foto's 2026/Foto 7.jpg"], "foto-7");
  kaal.staat.opgehaald.length = 0; const wasA = zoek("Schijf", "Foto's 2026", "Nog een", "A.txt").id, wasB = zoek("Schijf", "B.txt").id; await ronde(); assert.deepEqual(kaal.staat.opgehaald, []);
  kaal.naar(n, { naam: "Hernoemd" }); kaal.naar(a, { naam: "A nieuw.txt" }); kaal.naar(b, { in: m }); kaal.zet("C.txt", "cccc", n); kaal.zet("D.txt", "ddd"); await ronde();
  const na = boom("Schijf"); assert.deepEqual([na["Foto's 2026/Hernoemd/A nieuw.txt"], na["Foto's 2026/B.txt"], na["B.txt"], na["Foto's 2026/Hernoemd/C.txt"], na["D.txt"]], ["aaa", "bbb", undefined, "cccc", "ddd"]); assert.equal(Object.keys(na).length, 304);
  assert.deepEqual(kaal.staat.opgehaald.sort(), ["C.txt", "D.txt"]); assert.deepEqual([zoek("Schijf", "Foto's 2026", "Hernoemd", "A nieuw.txt").id, zoek("Schijf", "Foto's 2026", "B.txt").id], [wasA, wasB]);
  // Een kopie is geen verhuizing, en een map naar een andere map ook niet meer dan een verhuizing.
  const kopie = kaal.zet("B.txt", "bbb"); kopie.tijd = b.tijd; await ronde(); assert.deepEqual([boom("Schijf")["B.txt"], boom("Schijf")["Foto's 2026/B.txt"]], ["bbb", "bbb"]);
  kaal.staat.opgehaald.length = 0; kaal.naar(n, { in: kaal.top }); await ronde(); assert.deepEqual([boom("Schijf")["Hernoemd/A nieuw.txt"], boom("Schijf")["Foto's 2026/Hernoemd/A nieuw.txt"]], ["aaa", undefined]); assert.deepEqual(kaal.staat.opgehaald, []); assert.equal(zoek("Schijf", "Hernoemd", "A nieuw.txt").id, wasA);
  // Een nieuw bestand op een oude naam is een ander bestand.
  kaal.naar(a, { naam: "A.txt" }); kaal.zet("A nieuw.txt", "weer een ander", n); await ronde(); assert.deepEqual([boom("Schijf")["Hernoemd/A.txt"], boom("Schijf")["Hernoemd/A nieuw.txt"]], ["aaa", "weer een ander"]); assert.equal(c.data, "cccc");
  // Daar weggegooid blijft hier staan, ook als er later iets anders met dezelfde naam komt. Komt precies hetzelfde terug, dan is het hetzelfde.
  const d = [...kaal.knopen].find((x) => x.naam === "D.txt")!, los = () => Object.values(boom("Schijf")).filter((x) => /^ddd|^iets$/.test(x)).sort(); kaal.weg(d); await ronde(); kaal.knopen.add(d); await ronde(); assert.deepEqual(los(), ["ddd"]); kaal.weg(d); await ronde(); kaal.zet("D.txt", "iets"); await ronde(); assert.deepEqual(los(), ["ddd", "iets"]);
  db.prepare("UPDATE gdrive_bron SET token = json_set(token, '$.n', 1000)").run(); assert.equal((await stand(id)).elke, 6 * 3_600_000, "duizend mappen: elke zes uur"); assert.equal(kaal.staat.anders, 0); await doe("DELETE", `/api/koppelingen/${id}`); await ronde();
});

test("een map kiezen voordat alles gelezen is, en wat er al stond komt niet dubbel", async () => {
  const { id } = await koppel("opslag-server", { adres: `${kaal.adres}/opslag` }), top = createFolder(1, null, "Zelf gekopieerd"), h = createFolder(1, top.id, "Hernoemd"); legNeer(h.id, "A.txt", "aaa");
  const { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`), kies = mappen.find((m: { naam: string }) => m.naam === "Hernoemd"); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen?in=${kies.id}`)).mappen, []); await doe("GET", `/api/gdrive/${id}/mappen?in=pniets`, undefined, 404);
  await doe("PUT", `/api/gdrive/${id}`, { aan: true, mapnaam: "Zelf gekopieerd", keuze: { alles: false, mappen: [{ ...kies, aan: true, ouders: [] }], soorten: ["documenten", "fotos", "videos", "geluid", "overig"], vanaf: null, max: 0 } }); await ronde();
  assert.deepEqual(boom("Zelf gekopieerd"), { "Hernoemd/A.txt": "aaa", "Hernoemd/A nieuw.txt": "weer een ander", "Hernoemd/C.txt": "cccc" }); await doe("DELETE", `/api/koppelingen/${id}`); await ronde();
});

test("een andere Eigen Cloud, via zijn echte WebDAV", async () => {
  const adres = await app.listen({ port: 0, host: "127.0.0.1" }), w = await doe("POST", "/api/security/credentials", { password: "een-lang-wachtwoord", label: "Andere cloud", scopes: ["bestanden"] }); const deze = createFolder(1, null, "Deze map"); legNeer(deze.id, "Een.txt", "een");
  const { id } = await koppel("opslag-server", { adres, gebruiker: w.username ?? "rene@huis.test", wachtwoord: w.password ?? w.secret }), { mappen } = await doe("GET", `/api/gdrive/${id}/mappen`), kies = mappen.find((m: { naam: string }) => m.naam === "Deze map"); assert.ok(kies);
  await doe("PUT", `/api/gdrive/${id}`, { aan: true, mapnaam: "Van de ander", keuze: { alles: false, mappen: [{ ...kies, aan: true, ouders: [] }], soorten: ["documenten"], vanaf: null, max: 0 } }); await ronde(); assert.deepEqual(boom("Van de ander"), { "Deze map/Een.txt": "een" });
});

test("pas aan de slag als alle servers mee zijn", async () => {
  const echt = runtime.featureMissing; try { runtime.featureMissing = (f: string) => f === "opslag-bijhouden-v1"; assert.match((await scherm()).reden, /bijhouden kan zodra/); } finally { runtime.featureMissing = echt; }
});
