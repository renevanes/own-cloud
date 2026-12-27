/** Bestanden die bij de dienst blijven staan: hier te zien, te zoeken en te openen, zonder dat er iets wordt opgehaald. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { nepDrive } from "./helpers/google-drive.js";
import { wachtOpInlog } from "./helpers/inlog.js";
import { nepOneDrive } from "./helpers/onedrive.js";
import { nepDropbox } from "./helpers/dropbox.js";
import { nepOpslag } from "./helpers/nep-opslag.js";
import { nepDav } from "./helpers/nep-dav.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "elders-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js"), { MICROSOFT } = await import("../src/gdrive/onedrive.js"), { DROPBOX } = await import("../src/gdrive/dropbox.js");
const { gdriveRonde } = await import("../src/gdrive/index.js"), { GRENS, veegElders } = await import("../src/gdrive/elders.js"), { WACHT } = await import("../src/gdrive/eldersRoutes.js");
const { childByName, createFolder } = await import("../src/bestanden/store.js"), { schijfmeter } = await import("../src/schijfruimte.js"), { runtime } = await import("../src/cluster/runtime.js");

const G = "application/vnd.google-apps.", CACHE = path.join(tmp, "tmp", "elders");
let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, token = "", id = "";
type Ding = { id: string; ding: string; naam: string; isMap: boolean; adres?: string; beeldAdres?: string; soort: string | null; dicht: boolean; grootte: number; in?: string };
const vraag = (method: string, url: string, body?: unknown, kop: Record<string, string> = {}) => app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test", ...kop } });
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await vraag(method, url, body); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.json(); };
/** Loopt er al een ronde, dan sluiten we daarbij aan: wachten tot alles bekeken is. */
const NOG = "SELECT 1 FROM gdrive_bron WHERE fase = 'lijst' OR rekenen = 1 OR (gekeken = 1 AND (aan = 1 OR koppeling_id IN (SELECT koppeling_id FROM gdrive_elders)))";
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); for (let i = 0; i < 100 && (i < 3 || db.prepare(NOG).get()); i++) { await gdriveRonde(); if (i > 2) await new Promise((k) => setTimeout(k, 20)); } };
const lijst = async (in_ = "", i = id, extra = "") => (await doe("GET", `/api/elders/${i}?${in_ ? `in=${encodeURIComponent(in_)}` : ""}${extra}`)) as { items: Ding[]; pad: { id: string; name: string }[]; totaal: number; bron: { naam: string; fout: string | null } };
const namen = (l: { items: Ding[] }) => l.items.map((x) => x.naam);
const pak = async (naam: string, in_ = "", i = id) => (await lijst(in_, i)).items.find((x) => x.naam === naam)!;
const inCache = () => (fs.existsSync(CACHE) ? fs.readdirSync(CACHE).length : 0);
async function meldAan(dienst: string, velden: Record<string, string>, log: (adres: string) => string) {
  const k = await doe("POST", "/api/koppelingen", { dienst, velden }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), p = await app.inject({ method: "GET", url: log(adres) });
  const af = await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code: /<h2>([\d ]+)<\/h2>/.exec(p.body)![1] }); assert.equal(af.fout, null); return k.id as string;
}
const ALLES = { alles: true, mappen: [], soorten: ["documenten", "fotos", "videos", "geluid", "overig"], vanaf: null, max: 0 };
const FILM = Buffer.from(Array.from({ length: 5000 }, (_, i) => i % 251));

before(async () => {
  g = await nepDrive(4); Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, info: `${g.basis}/tokeninfo`, basis: g.basis, mensen: g.basis, taken: g.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  g.map("huis", "Huis"); g.map("oud", "Oud", "huis"); g.zet("brief", { name: "Brief.txt", data: "beste" }); g.zet("akte", { name: "Akte van Café.txt", data: "akte", in: "oud" }); g.zet("hyp", { name: "Hypotheek.txt", data: "rente", in: "huis" });
  g.zet("plan", { name: "Plan", mimeType: `${G}document`, data: "plan", in: "huis" }); g.zet("form", { name: "Vragen", mimeType: `${G}form` }); g.zet("dicht", { name: "Geheim.pdf", mimeType: "application/pdf", data: "x", canDownload: false });
  g.zet("film", { name: "Film.mp4", mimeType: "video/mp4", data: FILM }); g.zet("site", { name: "site.html", mimeType: "text/html", data: "<script>1</script>" });
  g.zet("scan", { name: "Scan.tiff", mimeType: "image/tiff", data: await sharp({ create: { width: 40, height: 20, channels: 3, background: "#c33" } }).tiff().toBuffer() });
  id = await meldAan("google-drive", { id: "client-1", geheim: g.staat.geheim }, g.log); await ronde();
});
after(async () => { lokaalVoorTests(false); await app.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("daar laten staan: alles is te zien, niets wordt opgehaald en niets telt mee", async () => {
  assert.deepEqual((await doe("GET", "/api/elders")).bronnen, [], "pas als iemand het kiest"); await doe("GET", `/api/elders/${id}`, undefined, 404);
  const b = await doe("PUT", `/api/gdrive/${id}`, { wijze: "laten" }); assert.deepEqual([b.wijze, b.aan, b.map], ["laten", false, null]); await ronde();
  assert.deepEqual(db.prepare("SELECT aan FROM gdrive_bron").pluck().all(), [0], "ook een oudere versie begint niet met ophalen"); assert.equal(db.prepare("SELECT COUNT(*) FROM files").pluck().get(), 0);
  const [bron] = (await doe("GET", "/api/elders")).bronnen; assert.deepEqual([bron.naam, bron.account, bron.lezen, bron.fout], ["Google Drive", "ik@voorbeeld.test", false, null]);
  const top = await lijst(); assert.deepEqual(namen(top), ["Huis", "Brief.txt", "Film.mp4", "Geheim.pdf", "Scan.tiff", "site.html", "Vragen"]); assert.deepEqual(top.pad, [{ id: `elders/${id}`, name: "Google Drive" }]);
  const huis = await lijst("huis"); assert.deepEqual(namen(huis), ["Oud", "Hypotheek.txt", "Plan.docx"]); assert.deepEqual((await lijst("oud")).pad.map((p) => p.name), ["Google Drive", "Huis", "Oud"]); assert.equal((await lijst("oud")).pad[1].id, `elders/${id}/huis`);
  assert.deepEqual(namen(await lijst("", id, "&aantal=2&vanaf=1")), ["Brief.txt", "Film.mp4"]); assert.equal(namen(await lijst("", id, "&sorteer=groot"))[1], "Film.mp4"); assert.equal(g.staat.opgehaald.length, 0); await doe("GET", `/api/elders/${id}?in=bestaatniet`, undefined, 404);
});

test("openen: een kleine komt één keer langs, veilig, en een gewijzigde opnieuw", async () => {
  const f = await pak("Brief.txt"), r = await vraag("GET", f.adres!); assert.deepEqual([r.statusCode, r.body, r.headers["content-type"], r.headers["cache-control"]], [200, "beste", "text/plain; charset=utf-8", "no-store"]); assert.match(String(r.headers["content-security-policy"]), /sandbox/);
  const s = await vraag("GET", f.adres!, undefined, { range: "bytes=1-2" }); assert.deepEqual([s.statusCode, s.body, s.headers["content-range"]], [206, "es", "bytes 1-2/5"]); assert.deepEqual(g.staat.opgehaald, ["Brief.txt"]); assert.equal(inCache(), 1);
  assert.match(String((await vraag("GET", `${f.adres}&download=1`)).headers["content-disposition"]), /^attachment; filename\*=UTF-8''Brief\.txt$/);
  const h = await pak("site.html"), html = await vraag("GET", h.adres!); assert.equal(h.soort, null); assert.equal(html.headers["content-type"], "application/octet-stream"); assert.match(String(html.headers["content-disposition"]), /^attachment/, "een webpagina opent nooit binnen je cloud");
  g.zet("brief", { data: "beste lezer" }); await ronde(); const na = await pak("Brief.txt"); assert.notEqual(na.adres, f.adres); assert.equal((await vraag("GET", na.adres!)).body, "beste lezer");
  const plan = await pak("Plan.docx", "huis"); assert.equal(plan.grootte, 0); assert.match((await vraag("GET", plan.adres!)).body, /^plan\nexport/); const beeld = await vraag("GET", (await pak("Scan.tiff")).beeldAdres!); assert.deepEqual([beeld.statusCode, beeld.headers["content-type"]], [200, "image/webp"]);
});

test("een grote film gaat rechtstreeks door, alleen in de stukken waar om gevraagd wordt", async () => {
  GRENS.heel = 1000; const n = inCache(), f = await pak("Film.mp4"); g.staat.stukken.length = 0;
  try {
    assert.deepEqual(await doe("GET", `/api/elders/${id}/klaar?ding=film`), { ok: true });
    const r = await vraag("GET", f.adres!, undefined, { range: "bytes=4000-4099" }); assert.deepEqual([r.statusCode, r.headers["content-range"], r.headers["content-length"], r.headers["content-type"]], [206, "bytes 4000-4099/5000", "100", "video/mp4"]); assert.deepEqual(r.rawPayload, FILM.subarray(4000, 4100));
    const eind = await vraag("GET", f.adres!, undefined, { range: "bytes=-10" }); assert.deepEqual(eind.rawPayload, FILM.subarray(4990)); assert.deepEqual(g.staat.stukken, ["bytes=0-0", "bytes=4000-4099", "bytes=-10"]);
    const buiten = await vraag("GET", f.adres!, undefined, { range: "bytes=9000-" }); assert.deepEqual([buiten.statusCode, buiten.headers["content-range"]], [416, "bytes */5000"]); assert.deepEqual((await vraag("GET", f.adres!)).rawPayload, FILM); assert.equal(inCache(), n, "er blijft niets achter");
  } finally { GRENS.heel = 64 * 1024 ** 2; }
  // Weinig ruimte op de schijf: dan bewaren we ook van een klein bestand niets.
  const was = schijfmeter.ruimte; schijfmeter.ruimte = () => ({ totaal: 10e9, vrij: 3e8 }); try { assert.equal((await vraag("GET", (await pak("Hypotheek.txt", "huis")).adres!)).body, "rente"); assert.equal(inCache(), n); } finally { schijfmeter.ruimte = was; }
});

test("wat alleen bij de dienst te openen is, en waar", async () => {
  for (const [naam, ding] of [["Vragen", "form"], ["Geheim.pdf", "dicht"]]) { const f = await pak(naam); assert.deepEqual([f.dicht, f.adres], [true, undefined]); await doe("GET", `/api/elders/${id}/klaar?ding=${ding}`, undefined, 400); }
  assert.equal((await doe("GET", `/api/elders/${id}/bij?ding=form`)).adres, "https://drive.google.com/open?id=form&authuser=ik%40voorbeeld.test");
});

test("mappen en filters gelden ook hier, en een map erboven blijft te zien", async () => {
  const kies = async (k: object) => { await doe("PUT", `/api/gdrive/${id}`, { keuze: { ...ALLES, ...k } }); await ronde(); };
  await kies({ alles: false, mappen: [{ id: "oud", naam: "Oud", aan: true, ouders: ["huis"] }] }); assert.deepEqual([namen(await lijst()), namen(await lijst("huis")), namen(await lijst("oud"))], [["Huis"], ["Oud"], ["Akte van Café.txt"]]); await doe("GET", `/api/elders/${id}/klaar?ding=brief`, undefined, 404);
  await kies({ soorten: ["documenten"] }); assert.deepEqual(namen(await lijst()), ["Huis", "Brief.txt", "site.html"]); await kies({}); const b = (await doe("GET", "/api/gdrive")).bronnen[0]; assert.deepEqual([b.wijze, b.lijsten.soort, b.lijsten.dicht, b.lijsten.hierweg], ["laten", 1, 1, 0]);
});

test("zoeken: in Bestanden per bron, en in de zoekbalk met de map erbij", async () => {
  assert.equal((await doe("GET", "/api/elders?q=cafe")).bronnen[0].gevonden, 1); const r = await lijst("", id, "&q=cafe%20akte"); assert.deepEqual([namen(r), r.items[0].in], [["Akte van Café.txt"], "Google Drive / Huis / Oud"]);
  const blok = (await doe("GET", "/api/zoeken?q=akte")).groepen.find((x: { soort: string }) => x.soort === "elders"); assert.deepEqual([blok.totaal, blok.items[0].titel, blok.items[0].in, blok.items[0].sub], [1, "Akte van Café.txt", `elders/${id}/oud`, "Google Drive / Huis / Oud"]);
});

test("een kopie in je cloud, ook in een map, en een grote op de achtergrond", async () => {
  const map = createFolder(1, null, "Papieren"), r = await doe("POST", `/api/elders/${id}/kopie?ding=hyp`, { map: map.id }); assert.deepEqual([r.naam, r.dubbel], ["Hypotheek.txt", false]);
  const f = childByName(1, map.id, "Hypotheek.txt")!; assert.equal(f.updated, Date.parse(g.staat.bestanden.get("hyp")!.modifiedTime)); assert.equal((await doe("POST", `/api/elders/${id}/kopie?ding=hyp`, { map: map.id })).dubbel, true); await doe("POST", `/api/elders/${id}/kopie?ding=hyp`, { map: 999 }, 404);
  WACHT.ms = 0; try { assert.deepEqual(await doe("POST", `/api/elders/${id}/kopie?ding=film`, { map: null }), { later: true, naam: "Film.mp4" }); } finally { WACHT.ms = 20_000; }
  for (let i = 0; i < 100 && !db.prepare("SELECT 1 FROM meldingen WHERE soort = 'bestanden.elders'").get(); i++) await new Promise((k) => setTimeout(k, 20)); const m = db.prepare("SELECT titel, tekst, telefoon, computer FROM meldingen WHERE soort = 'bestanden.elders'").get(); assert.deepEqual(m, { titel: "Je kopie staat in Bestanden", tekst: "Film.mp4", telefoon: 0, computer: 0 });
  assert.equal(childByName(1, null, "Film.mp4")!.size, 5000); assert.equal(g.staat.anders, 0, "bij Google verandert niets");
});

test("gaat er bij de dienst iets mis, dan staat dat er in gewone taal, en nooit als uitgelogd", async () => {
  g.zet("nieuw", { name: "Nieuw.txt", data: "nieuw" }); await ronde(); const f = await pak("Nieuw.txt");
  g.staat.storing = "druk"; assert.match((await doe("GET", `/api/elders/${id}/klaar?ding=nieuw`, undefined, 424)).error, /Google Drive is nu niet bereikbaar. Probeer het straks opnieuw/);
  g.staat.storing = "kapot"; assert.match((await doe("GET", `/api/elders/${id}/klaar?ding=nieuw`, undefined, 424)).error, /brak af/); g.staat.storing = ""; assert.equal(fs.readdirSync(CACHE).filter((n) => n.startsWith(".")).length, 0);
  const geldig = [...g.staat.toegang], vernieuw = [...g.staat.vernieuw]; g.staat.toegang.clear(); g.staat.vernieuw.clear(); assert.match((await doe("GET", `/api/elders/${id}/klaar?ding=nieuw`, undefined, 409)).error, /opnieuw aanmelden/); assert.ok((await lijst()).bron.fout, "de lijst blijft te zien, met wat er mis is");
  geldig.forEach((t) => g.staat.toegang.add(t)); vernieuw.forEach((t) => g.staat.vernieuw.add(t)); db.prepare("UPDATE koppelingen SET fout = NULL").run(); assert.equal((await vraag("GET", f.adres!)).body, "nieuw");
});

test("van jou alleen, en na een uur is de tijdelijke kopie weg", async () => {
  const ander = (await doe("POST", "/api/users", { name: "Ander", localpart: "ander", password: "nog-een-lang-wachtwoord", invite: false })).user, t = createToken({ id: ander.id, sessionGen: db.prepare("SELECT session_gen FROM users WHERE id = ?").pluck().get(ander.id) as number }), f = await pak("Brief.txt");
  for (const u of [f.adres!, `/api/elders/${id}`, `/api/elders/${id}/bij?ding=brief`]) assert.equal((await vraag("GET", u, undefined, { authorization: `Bearer ${t}` })).statusCode, 404); assert.equal((await app.inject({ method: "GET", url: f.adres! })).statusCode, 401);
  assert.ok(inCache() > 0); await veegElders(Date.now() + 50 * 60_000); assert.ok(inCache() > 0); await veegElders(Date.now() + 61 * 60_000); assert.equal(inCache(), 0);
});

test("wisselen: hierheen halen neemt het over, en daarna laten staan houdt wat er al is", async () => {
  const b = await doe("PUT", `/api/gdrive/${id}`, { aan: true }); assert.deepEqual([b.wijze, b.aan], ["halen", true]); await ronde(); assert.deepEqual((await doe("GET", "/api/elders")).bronnen, []); const map = childByName(1, null, "Google Drive")!; assert.ok(childByName(1, map.id, "Brief.txt"));
  assert.equal((await doe("PUT", `/api/gdrive/${id}`, { wijze: "laten" })).aan, false); g.zet("later", { name: "Later.txt", data: "later" }); await ronde(); assert.ok(childByName(1, map.id, "Brief.txt")); assert.equal(childByName(1, map.id, "Later.txt"), undefined); assert.ok(namen(await lijst()).includes("Later.txt"));
  // Zolang niet elke server dit kent, kan het niet aan.
  const mist = runtime.featureMissing; runtime.featureMissing = (x: string) => x === "elders-v1" || mist.call(runtime, x); try { assert.match((await doe("PUT", `/api/gdrive/${id}`, { wijze: "laten" }, 409)).error, /servers worden nog bijgewerkt/); assert.deepEqual((await doe("GET", "/api/elders")).bronnen, []); } finally { runtime.featureMissing = mist; }
  const stand = (await doe("GET", "/api/stand")).bestanden; g.zet("nog", { name: "Nog een.txt", data: "x" }); await ronde(); assert.notEqual((await doe("GET", "/api/stand")).bestanden, stand, "een open scherm ververst");
});

test("OneDrive, Dropbox en Nextcloud: ook in stukken, en met het adres daar", async () => {
  const m = await nepOneDrive(), d = await nepDropbox(), nc = await nepOpslag("nextcloud", { basis: "/remote.php/dav/files/ik" }), dav = await nepDav("nextcloud", undefined, undefined, nc.antwoord), kaal = await nepOpslag("kaal");
  Object.assign(MICROSOFT, { apparaat: `${m.basis}/apparaat`, token: `${m.basis}/token`, basis: m.basis }); Object.assign(DROPBOX, { aanmelden: `${d.basis}/auth`, token: `${d.basis}/token`, basis: d.basis, inhoud: d.basis });
  try {
    dav.map("personal", { naam: "Persoonlijk", soort: "calendar" }); m.zet("lied", { name: "Lied.mp3", mime: "audio/mpeg", data: "0123456789" }); d.map("/Muziek & meer"); d.zet("/Muziek & meer/Lied.mp3", "0123456789"); const muziek = nc.map("Muziek"), knoop = nc.zet("Lied.mp3", "0123456789", muziek); kaal.zet("Lied.mp3", "0123456789");
    const one = (await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1" } })).id, drop = (await doe("POST", "/api/koppelingen", { dienst: "dropbox", velden: { id: "sleutel-1" } })).id;
    await doe("POST", `/api/koppelingen/${one}/aanmelden`); m.ja(); assert.equal((await wachtOpInlog(() => doe("POST", `/api/koppelingen/${one}/kijk`))).fout, null);
    assert.equal((await doe("POST", `/api/koppelingen/${drop}/afronden`, { code: d.log((await doe("POST", `/api/koppelingen/${drop}/aanmelden`)).adres) })).fout, null);
    const bronnen: [string, string | RegExp | null][] = [[one, "https://werk.sharepoint.test/lied"], [drop, "https://www.dropbox.com/home/Muziek%20%26%20meer?preview=Lied.mp3"]];
    const nid = (await doe("POST", "/api/koppelingen", { dienst: "dav-nextcloud", velden: { gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234", adres: dav.adres } })).id; await doe("POST", "/api/gdrive", { koppeling: nid }); bronnen.push([nid, `${dav.adres}/index.php/f/${knoop.nr}`]);
    bronnen.push([(await doe("POST", "/api/koppelingen", { dienst: "opslag-server", velden: { gebruiker: "ik@voorbeeld.test", wachtwoord: "app-1234", adres: `${kaal.adres}/opslag` } })).id, null]);
    await ronde(); GRENS.heel = 5;
    for (const [i, daar] of bronnen) {
      await doe("PUT", `/api/gdrive/${i}`, { wijze: "laten" }); await ronde(); const { items: [f] } = await lijst("", i, "&q=lied"); assert.equal(f.naam, "Lied.mp3"); assert.equal((await doe("GET", `/api/elders/${i}/bij?ding=${encodeURIComponent(f.ding)}`)).adres, daar);
      const r = await vraag("GET", f.adres!, undefined, { range: "bytes=3-5" }); if (daar) assert.deepEqual([r.statusCode, r.body, r.headers["content-range"]], [206, "345", "bytes 3-5/10"]); else assert.deepEqual([r.statusCode, r.body], [200, "0123456789"], "deze server kent geen stukken");
    }
    assert.equal((await doe("GET", "/api/elders")).bronnen.length, 5); assert.equal(m.staat.anders + d.staat.anders + nc.staat.anders + kaal.staat.anders, 0);
  } finally { GRENS.heel = 64 * 1024 ** 2; m.dicht(); d.dicht(); nc.dicht(); dav.dicht(); kaal.dicht(); }
});
