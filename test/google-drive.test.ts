/** Google Drive bijhouden, tegen een nagebootste Google: kiezen, ophalen, bijhouden, niets dubbel en niets stil kwijt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { nepDrive } from "./helpers/google-drive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gdrive-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { addFile, createFolder, childByName, trash, restore, change } = await import("../src/bestanden/store.js"), { getFile } = await import("../src/bestanden/basis.js");
const { config, paths } = await import("../src/config.js");

const G = "application/vnd.google-apps.";
let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, token = "", id = "";
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async (i = id) => (await doe("GET", "/api/gdrive")).bronnen.find((b: { id: string }) => b.id === i);
/** Een ronde alsof er tien minuten voorbij zijn. */
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); db.prepare("UPDATE gdrive_ding SET opnieuw = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
/** Wat er in een map staat, als pad: inhoud. */
function boom(map: string): Record<string, string> {
  const uit: Record<string, string> = {}, loop = (ouder: number | null, pad: string) => { for (const f of db.prepare("SELECT id, name, is_folder, sha256 FROM files WHERE COALESCE(parent_id, 0) = ? AND deleted_at IS NULL").all(ouder ?? 0) as { id: number; name: string; is_folder: number; sha256: string }[]) { if (f.is_folder) loop(f.id, `${pad}${f.name}/`); else uit[pad + f.name] = fs.readFileSync(path.join(paths.files, f.sha256.slice(0, 2), f.sha256), "utf8"); } };
  const top = childByName(1, null, map); if (top) loop(top.id, ""); return uit;
}
const zoek = (map: string, ...pad: string[]) => { let f = childByName(1, null, map)!; for (const p of pad) f = childByName(1, f.id, p)!; return f; };
let nr = 0;
/** Een bestand zoals een import van Takeout het neerzet, of (bewerkt) zoals iemand het hier wijzigt. */
function legNeer(ouder: number, name: string, inhoud: string, updated?: number, vervang = false) {
  const file = path.join(tmp, `los${++nr}`); fs.writeFileSync(file, inhoud);
  return addFile(file, { owner: 1, parent: ouder, name, size: Buffer.byteLength(inhoud), sha256: crypto.createHash("sha256").update(inhoud).digest("hex"), updated }, vervang).file;
}
/** Hier wijzigen gebeurt altijd later dan het binnenkomen. */
const wijzigHier = (f: { id: number; parent_id: number | null; name: string }, inhoud: string) => { db.prepare("UPDATE files SET created = created - 60000 WHERE id = ?").run(f.id); return legNeer(f.parent_id!, f.name, inhoud, undefined, true); };
async function koppel() {
  const k = await doe("POST", "/api/koppelingen", { dienst: "google-drive", velden: { id: "client-1", geheim: g.staat.geheim } }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), p = await app.inject({ method: "GET", url: g.log(adres) });
  assert.equal(p.statusCode, 200, p.body);
  const af = await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] }); assert.equal(af.fout, null); return { ...af, adres };
}
const ALLES = { alles: true, mappen: [], soorten: ["documenten", "fotos", "videos", "geluid", "overig"], vanaf: null, max: 0 };

before(async () => {
  g = await nepDrive(3); Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, intrekken: `${g.basis}/revoke`, info: `${g.basis}/tokeninfo`, basis: g.basis, mensen: g.basis, taken: g.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  g.map("huis", "Huis"); g.map("foto", "Foto's"); g.map("oud", "Oud", "huis");
  g.zet("brief", { name: "Brief.txt", data: "beste" }); g.zet("hyp", { name: "Hypotheek.txt", data: "rente", in: "huis" }); g.zet("akte", { name: "Akte.txt", data: "akte", in: "oud" });
  g.zet("kat", { name: "kat.jpg", mimeType: "image/jpeg", data: "miauw", in: "foto" }); g.zet("doc", { name: "Plan", mimeType: `${G}document`, data: "plan", in: "huis" });
  g.zet("form", { name: "Vragen", mimeType: `${G}form` }); g.zet("dicht", { name: "Geheim.pdf", mimeType: "application/pdf", data: "x", canDownload: false }); g.zet("ander", { name: "Van een ander.txt", data: "y", in: "" });
});
after(async () => { lokaalVoorTests(false); await app.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("koppelen: alleen leesrechten, alleen voor jezelf, en eerst alleen kijken", async () => {
  const k = await koppel(), u = new URL(k.adres); id = k.id; assert.equal(k.naam, "Google Drive, ik@voorbeeld.test");
  assert.deepEqual([u.searchParams.get("scope"), u.searchParams.get("access_type"), u.searchParams.get("prompt")], ["https://www.googleapis.com/auth/drive.readonly", "offline", "select_account consent"]);
  assert.match((await doe("PATCH", `/api/koppelingen/${id}`, { gedeeld: true }, 400)).error, /alleen voor jezelf/);
  await ronde(); const b = await stand();
  assert.deepEqual([b.aan, b.lezen, b.aantal, b.binnen, b.mapnaam], [false, false, 5, 0, "Google Drive"]); assert.deepEqual([b.lijsten.soort, b.lijsten.dicht, b.lijsten.buiten], [1, 1, 1]);
  assert.equal(g.staat.opgehaald.length, 0); assert.equal(childByName(1, null, "Google Drive"), undefined, "nog niets aangemaakt");
});

test("mappen en filters: de dichtstbijzijnde keuze telt", async () => {
  assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen`)).mappen.map((m: { naam: string }) => m.naam).sort(), ["Foto's", "Huis"]); assert.deepEqual((await doe("GET", `/api/gdrive/${id}/mappen?in=huis`)).mappen, [{ id: "oud", naam: "Oud" }]);
  const kies = async (k: object) => { await doe("PUT", `/api/gdrive/${id}`, { keuze: { ...ALLES, ...k } }); await ronde(); return (await stand()).aantal; };
  const huis = { id: "huis", naam: "Huis", ouders: [] }, oud = { id: "oud", naam: "Oud", ouders: ["huis"] };
  assert.equal(await kies({ alles: false, mappen: [{ ...huis, aan: true }] }), 3); assert.equal(await kies({ alles: false, mappen: [{ ...huis, aan: true }, { ...oud, aan: false }] }), 2);
  assert.equal(await kies({ mappen: [{ ...huis, aan: false }] }), 2); assert.equal(await kies({ mappen: [{ ...huis, aan: false }, { ...oud, aan: true }] }), 3);
  assert.equal(await kies({ soorten: ["fotos"] }), 1); assert.equal(await kies({ vanaf: "2027-01-01" }), 0); assert.equal(await kies({ max: 4 }), 2);
  await doe("PUT", `/api/gdrive/${id}`, { keuze: { ...ALLES, soorten: [] } }, 400); await doe("PUT", `/api/gdrive/${id}`, { keuze: { ...ALLES, vanaf: "morgen" } }, 400);
  assert.equal(await kies({ mappen: [{ ...oud, aan: false }] }), 4);
});

test("ophalen: mappen, inhoud en datum, en in Google verandert niets", async () => {
  await doe("PUT", `/api/gdrive/${id}`, { aan: true }); await ronde();
  const b = boom("Google Drive"); assert.deepEqual(Object.keys(b).sort(), ["Brief.txt", "Foto's/kat.jpg", "Huis/Hypotheek.txt", "Huis/Plan.docx"]); assert.equal(b["Huis/Hypotheek.txt"], "rente"); assert.match(b["Huis/Plan.docx"], /^plan/);
  assert.equal(zoek("Google Drive", "Brief.txt").updated, Date.parse(g.staat.bestanden.get("brief")!.modifiedTime)); assert.equal(g.staat.anders, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.googledrive'").pluck().get(), 1);
  const n = g.staat.opgehaald.length; await ronde(); assert.equal(g.staat.opgehaald.length, n, "niets twee keer ophalen");
  // De keuze verruimen haalt alleen het nieuwe op.
  await doe("PUT", `/api/gdrive/${id}`, { keuze: ALLES }); await ronde(); assert.equal(boom("Google Drive")["Huis/Oud/Akte.txt"], "akte"); assert.equal(g.staat.opgehaald.length, n + 1);
});

test("bijhouden: nieuw, gewijzigd, hernoemd en verplaatst", async () => {
  g.map("werk", "Werk"); g.zet("nota", { name: "Nota.txt", data: "nota", in: "werk" }); g.zet("brief", { data: "beste lezer" }); g.zet("hyp", { name: "Hypotheek 2026.txt", in: "werk" }); g.map("foto", "Plaatjes");
  await ronde(); const b = boom("Google Drive");
  assert.deepEqual(Object.keys(b).sort(), ["Brief.txt", "Huis/Oud/Akte.txt", "Huis/Plan.docx", "Plaatjes/kat.jpg", "Werk/Hypotheek 2026.txt", "Werk/Nota.txt"]); assert.equal(b["Brief.txt"], "beste lezer");
  assert.equal(db.prepare("SELECT COUNT(*) FROM file_versions WHERE file_id = ?").pluck().get(zoek("Google Drive", "Brief.txt").id), 1, "de vorige inhoud blijft bij Oude versies");
});

test("weg in Google blijft hier; een teruggezette map komt met inhoud", async () => {
  g.weg("nota"); g.zet("huis", { trashed: true }); await ronde(); let s = await stand();
  assert.equal(boom("Google Drive")["Werk/Nota.txt"], "nota"); assert.ok(boom("Google Drive")["Huis/Plan.docx"]); assert.equal(s.lijsten.weg, 3);
  g.staat.bestanden.set("nieuw", { id: "nieuw", name: "Nieuw.txt", mimeType: "text/plain", parents: ["huis"], modifiedTime: "2026-03-01T00:00:00Z", data: Buffer.from("n") }); g.zet("huis", { trashed: false });
  await ronde(); s = await stand(); assert.equal(s.lijsten.weg, 1); assert.equal(boom("Google Drive")["Huis/Nieuw.txt"], "n");
});

test("hier gewijzigd blijft staan; de nieuwe versie van Google komt ernaast en wordt daarna bijgehouden", async () => {
  wijzigHier(zoek("Google Drive", "Brief.txt"), "van mij"); await ronde(); assert.equal(boom("Google Drive")["Brief.txt"], "van mij");
  g.zet("brief", { data: "van google" }); await ronde(); let b = boom("Google Drive"); assert.equal(b["Brief.txt"], "van mij"); assert.equal(b["Brief (Google).txt"], "van google"); assert.equal((await stand()).lijsten.anders, 1);
  g.zet("brief", { data: "van google 2" }); await ronde(); b = boom("Google Drive"); assert.equal(b["Brief (Google).txt"], "van google 2"); assert.equal(Object.keys(b).filter((n) => n.startsWith("Brief")).length, 2);
  const l = await doe("GET", `/api/gdrive/${id}/lijst?wat=anders`); assert.equal(l.items[0].naam, "Brief.txt"); assert.equal(l.items[0].waar, "Google Drive");
});

test("hier weggegooid of verplaatst: dat respecteren we", async () => {
  trash(zoek("Google Drive", "Plaatjes", "kat.jpg")); g.zet("kat", { data: "miauw miauw" }); await ronde(); assert.equal(boom("Google Drive")["Plaatjes/kat.jpg"], undefined); assert.equal((await stand()).lijsten.hierweg, 1);
  await doe("POST", `/api/gdrive/${id}/terughalen`); await ronde(); assert.equal(boom("Google Drive")["Plaatjes/kat.jpg"], "miauw miauw");
  // Terug uit de prullenbak: dan houden we hem weer bij.
  const w = zoek("Google Drive", "Werk"); trash(w); g.zet("hyp", { data: "rente 3" }); await ronde(); assert.equal((await stand()).lijsten.hierweg, 1);
  restore(getFile(w.id)!); await ronde(); assert.equal(boom("Google Drive")["Werk/Hypotheek 2026.txt"], "rente 3");
  // Hier zelf hernoemd: een andere naam in Google verandert dat niet, nieuwe inhoud komt er wel in.
  change(zoek("Google Drive", "Werk", "Hypotheek 2026.txt"), { name: "Mijn hypotheek.txt" }); g.zet("hyp", { name: "Iets anders.txt", data: "rente 4" }); await ronde(); assert.equal(boom("Google Drive")["Werk/Mijn hypotheek.txt"], "rente 4");
});

test("fouten: een bestand houdt de rest niet op, Google druk, en een verlopen plek", async () => {
  g.staat.storing = "kapot"; g.zet("stuk", { name: "Stuk.txt", data: "heel" }); await ronde(); let s = await stand(); assert.equal(s.lijsten.mis, 1); assert.equal(boom("Google Drive")["Stuk.txt"], undefined);
  g.staat.storing = "druk"; await doe("POST", `/api/gdrive/${id}/nu`); await ronde(); assert.match((await stand()).fout, /nu niet bereikbaar/);
  g.staat.storing = "api"; await ronde(); assert.match((await stand()).fout, /Google Drive API staat nog niet aan/);
  g.staat.storing = "tokens"; g.staat.bestanden.delete("akte"); await ronde(); g.staat.storing = ""; await ronde(); s = await stand(); assert.deepEqual([s.fout, s.lijsten.mis], [null, 0]); assert.equal(boom("Google Drive")["Stuk.txt"], "heel"); assert.equal(boom("Google Drive")["Huis/Oud/Akte.txt"], "akte"); assert.equal(s.lijsten.weg, 2, "ook na een nieuwe lijst weten we wat er weg is");
  // De toegang loopt af: Google geeft geen nieuwe vernieuwcode, de oude blijft gelden.
  const { dicht, veldenVan } = await import("../src/koppelingen/basis.js"), r = db.prepare("SELECT id, velden FROM koppelingen WHERE id = ?").get(id) as { id: string; velden: string };
  for (let i = 0; i < 2; i++) { db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(id, { ...veldenVan(db.prepare("SELECT id, velden FROM koppelingen WHERE id = ?").get(id) as typeof r), _tot: "1" }), id); await ronde(); assert.equal((await stand()).opnieuwAanmelden, false); }
  g.staat.vernieuw.clear(); db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(id, { ...veldenVan(r), _tot: "1" }), id); await ronde(); assert.equal((await stand()).opnieuwAanmelden, true);
  assert.equal(g.staat.anders, 0); assert.ok(!fs.readdirSync(path.join(config.dataDir, "tmp")).some((x) => x.startsWith("bestand-")), "geen resten");
});

test("na Takeout niets dubbel; ontkoppelen laat alles staan", async () => {
  const voor = boom("Google Drive"); await doe("DELETE", `/api/koppelingen/${id}`); await ronde(); assert.deepEqual(boom("Google Drive"), voor); assert.equal(db.prepare("SELECT COUNT(*) FROM gdrive_ding").pluck().get(), 0);
  // Zoals een import het neerzet: een vreemd teken in een naam werd een streepje, en een document werd net anders omgezet.
  const T = (n: string) => Date.parse(g.staat.bestanden.get(n)!.modifiedTime), top = createFolder(1, null, "Van Takeout"), huis = createFolder(1, top.id, "Huis_tuin"), dub = createFolder(1, top.id, "Werk");
  g.staat.bestanden.clear(); g.map("huis", "Huis/tuin"); g.map("werk", "Werk"); g.zet("vraag", { name: "Wat nu?.txt", data: "vraag", in: "huis" }); g.zet("doc", { name: "Plan", mimeType: `${G}document`, data: "plan", in: "huis" }); g.zet("eigen", { name: "Bewerkt", mimeType: `${G}document`, data: "oud", in: "huis" }); g.zet("later", { name: "Later.txt", data: "nieuw", in: "huis" });
  g.zet("a", { name: "Zelfde.txt", data: "een", in: "werk" }); g.zet("b", { name: "Zelfde.txt", data: "twee", in: "werk" });
  legNeer(huis.id, "Wat nu_.txt", "vraag", T("vraag")); legNeer(huis.id, "Plan.docx", "plan via takeout", T("doc")); wijzigHier(legNeer(huis.id, "Bewerkt.docx", "via takeout", T("eigen")), "hier bewerkt"); legNeer(huis.id, "Later.txt", "oud", T("later") - 60_000); legNeer(dub.id, "Zelfde.txt", "een", T("a")); legNeer(dub.id, "Zelfde (2).txt", "twee", T("b"));
  const voorTakeout = Object.keys(boom("Van Takeout")).sort(); g.staat.opgehaald = [];
  id = (await koppel()).id; await doe("PUT", `/api/gdrive/${id}`, { mapnaam: "Van Takeout", aan: true }); await ronde();
  const b = boom("Van Takeout"); assert.deepEqual(Object.keys(b).sort(), voorTakeout); assert.deepEqual(g.staat.opgehaald, ["Later.txt"], "alleen wat echt nieuwer is"); assert.equal(b["Huis_tuin/Later.txt"], "nieuw"); assert.equal(b["Huis_tuin/Bewerkt.docx"], "hier bewerkt");
  // Iets eigens met dezelfde naam blijft staan.
  legNeer(huis.id, "Lijst.txt", "mijn lijst"); g.zet("lijst", { name: "Lijst.txt", data: "lijst van google", in: "huis" }); await ronde(); const c = boom("Van Takeout"); assert.equal(c["Huis_tuin/Lijst.txt"], "mijn lijst"); assert.equal(c["Huis_tuin/Lijst (Google).txt"], "lijst van google");
});

test("tweede account: een eigen map, en een ander kan er niet bij", async () => {
  const twee = (await koppel()).id; await ronde(); assert.equal((await stand(twee)).mapnaam, "Google Drive ik@voorbeeld.test");
  await doe("POST", "/api/users", { name: "Anna", localpart: "anna", password: "lang-wachtwoord-2" }); const mij = token; token = createToken({ id: 2, sessionGen: 0 });
  assert.deepEqual((await doe("GET", "/api/gdrive")).bronnen, []); await doe("PUT", `/api/gdrive/${twee}`, { aan: true }, 404); await doe("GET", `/api/gdrive/${twee}/mappen`, undefined, 404); token = mij;
  // De map hier weggegooid: niet stil opnieuw beginnen.
  trash(zoek("Van Takeout")); g.zet("nog", { name: "Nog een.txt", data: "z" }); await ronde(); const s = await stand(); assert.equal(s.mapWeg, true); assert.match(s.fout, /weggegooid/); await doe("PUT", `/api/gdrive/${id}`, { aan: true }); await ronde(); assert.equal(boom("Van Takeout")["Nog een.txt"], "z");
});
