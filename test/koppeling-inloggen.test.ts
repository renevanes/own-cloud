/** Koppelen door alleen in te loggen: Nextcloud, en een dienst waar Eigen Cloud zelf als app is aangemeld (src/koppelingen/inloggen.ts en apps.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { wachtOpInlog } from "./helpers/inlog.js";
import { event, nepDav } from "./helpers/nep-dav.js";
import { nepOneDrive } from "./helpers/onedrive.js";
import { nepDropbox } from "./helpers/dropbox.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "inloggen-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { MICROSOFT } = await import("../src/gdrive/onedrive.js"), { DROPBOX } = await import("../src/gdrive/dropbox.js");
const { bijhoudenRonde } = await import("../src/bijhouden/index.js"), { koppeling } = await import("../src/koppelingen/index.js"), { microsoftAppId } = await import("../src/mail/microsoft.js");
let app: Awaited<ReturnType<typeof buildApp>>, token = "", bram = "", nc: Awaited<ReturnType<typeof nepDav>>, ms: Awaited<ReturnType<typeof nepOneDrive>>, db2: Awaited<ReturnType<typeof nepDropbox>>;
const leeg = http.createServer((_req, res) => res.writeHead(200, { "content-type": "text/html" }).end("<html></html>"));
async function doe(method: "GET" | "POST" | "PATCH" | "DELETE", url: string, body?: unknown, code = 200, t = token): Promise<any> {
  const r = await app.inject({ method, url, payload: body as never, headers: { authorization: `Bearer ${t}` } }); assert.equal(r.statusCode, code, r.body); return r.json();
}
const kijk = (id: string) => wachtOpInlog<any>(() => doe("POST", `/api/koppelingen/${id}/kijk`));
const dienst = async (id: string, t = token) => (await doe("GET", "/api/koppelingen", undefined, 200, t)).diensten.find((d: { id: string }) => d.id === id);
const aantal = () => db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get();

before(async () => {
  lokaalVoorTests(true); nc = await nepDav("nextcloud"); ms = await nepOneDrive(); db2 = await nepDropbox(); await new Promise<void>((r) => leeg.listen(0, "127.0.0.1", r));
  Object.assign(MICROSOFT, { apparaat: `${ms.basis}/apparaat`, token: `${ms.basis}/token`, basis: ms.basis }); Object.assign(DROPBOX, { aanmelden: `${db2.basis}/auth`, token: `${db2.basis}/token`, basis: db2.basis, inhoud: db2.basis });
  nc.zet(nc.map("personal", { naam: "Werk", soort: "calendar", kan: ["VEVENT"] }), "a.ics", event("a", "Vergadering", ":20260105T100000Z"));
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken();
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); bram = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { lokaalVoorTests(false); await app.close(); nc.dicht(); ms.dicht(); db2.dicht(); leeg.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let nextcloud = "";
test("Nextcloud: alleen het adres, inloggen in de browser, en Nextcloud maakt zelf een app-wachtwoord", async () => {
  assert.match((await doe("POST", "/api/koppelingen", { dienst: "dav-nextcloud", velden: { adres: `http://127.0.0.1:${(leeg.address() as AddressInfo).port}` }, inloggen: true }, 400)).error, /geen Nextcloud waar je kunt inloggen/); assert.equal(aantal(), 0, "er blijft niets half staan");
  const k = await doe("POST", "/api/koppelingen", { dienst: "dav-nextcloud", velden: { adres: `${nc.adres}/apps/calendar/dayGridMonth` }, inloggen: true }); nextcloud = k.id; assert.deepEqual([k.aanmelden, k.zelfIngelogd], [true, true]);
  const a = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`); assert.deepEqual(a, { adres: `${nc.adres}/login/v2/flow/1`, manier: "kijk" }, "verder met wat al open stond");
  assert.deepEqual(await doe("POST", `/api/koppelingen/${k.id}/kijk`), { wacht: true }); await bijhoudenRonde(); assert.deepEqual((await doe("GET", "/api/bijhouden")).bronnen, [], "pas bijhouden als er is ingelogd");
  nc.staat.ja = true; const na = await kijk(k.id); assert.deepEqual([na.naam, na.fout, na.aanmelden], ["Nextcloud, ik@voorbeeld.test", null, false]);
  assert.ok(!JSON.stringify(na).includes("gemaakt-1")); assert.equal(koppeling(1, k.id).velden.wachtwoord, "gemaakt-1"); await bijhoudenRonde(); assert.equal((await doe("GET", "/api/bijhouden")).bronnen[0].plekken[0].naam, "Werk");
});
test("Nextcloud: trekt iemand het wachtwoord daar in, dan log je opnieuw in; na verwijderen is het daar ook weg", async () => {
  nc.staat.wachtwoord = "ingetrokken"; await koppeling(1, nextcloud).haal(`${nc.adres}/remote.php/dav/`, { methode: "PROPFIND" });
  const k = (await doe("GET", "/api/koppelingen")).koppelingen[0]; assert.deepEqual([k.fout, k.aanmelden], ["De aanmelding geldt niet meer. Meld je opnieuw aan.", true]);
  await doe("POST", `/api/koppelingen/${nextcloud}/aanmelden`); nc.staat.ja = true; assert.equal((await kijk(nextcloud)).fout, null); assert.equal(koppeling(1, nextcloud).velden.wachtwoord, "gemaakt-2");
  assert.equal((await doe("PATCH", `/api/koppelingen/${nextcloud}`, { naam: "Thuis", velden: {} })).naam, "Thuis"); assert.equal(koppeling(1, nextcloud).velden.wachtwoord, "gemaakt-2", "een andere naam laat het inloggen staan");
  await doe("DELETE", `/api/koppelingen/${nextcloud}`); for (let i = 0; i < 50 && nc.staat.ingetrokken.length < 2; i++) await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(nc.staat.ingetrokken, ["gemaakt-1", "gemaakt-2"]);
  // Met een app-wachtwoord dat iemand zelf maakte kan het ook nog, en dat blijft van diegene.
  nc.staat.wachtwoord = "eigen"; const z = await doe("POST", "/api/koppelingen", { dienst: "dav-nextcloud", velden: { adres: nc.adres, gebruiker: "ik@voorbeeld.test", wachtwoord: "eigen" } }); assert.deepEqual([z.fout, z.aanmelden, z.zelfIngelogd], [null, false, false]);
  await doe("DELETE", `/api/koppelingen/${z.id}`); await new Promise((r) => setTimeout(r, 50)); assert.equal(nc.staat.ingetrokken.length, 2);
});

test("Microsoft: de eigenaar meldt de app één keer aan, daarna logt iedereen alleen in", async () => {
  assert.deepEqual([(await dienst("onedrive")).zelfde, (await dienst("onedrive")).app, microsoftAppId()], [false, true, ""]);
  assert.match((await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1" } }, 403, bram)).error, /kan nog niet in jouw cloud/);
  assert.match((await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "fout" } }, 400)).error, /kent dit nummer niet/); assert.equal(aantal(), 0);
  const k = await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1" } }); assert.equal((await dienst("outlook", bram)).zelfde, false, "pas als het een keer gelukt is");
  await doe("POST", `/api/koppelingen/${k.id}/aanmelden`); ms.ja("nee"); await assert.rejects(kijk(k.id), /geen toestemming gegeven/);
  await doe("DELETE", `/api/koppelingen/${k.id}`); const n = await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: { id: "app-1" } }); ms.ja(); assert.equal((await kijk(n.id)).naam, "OneDrive, ik@werk.test"); assert.equal(microsoftAppId(), "app-1", "ook voor het kopiëren van mail");
  assert.deepEqual([(await dienst("onedrive", bram)).zelfde, (await dienst("outlook", bram)).zelfde], [true, true]);
  const b = await doe("POST", "/api/koppelingen", { dienst: "onedrive", velden: {}, zelfde: true }, 200, bram); ms.ja(); assert.equal((await wachtOpInlog<any>(() => doe("POST", `/api/koppelingen/${b.id}/kijk`, undefined, 200, bram))).fout, null);
  await doe("POST", `/api/koppelingen/${b.id}/kijk`, undefined, 404); // van een ander
});
test("Dropbox: een ander ziet pas iets als de eigenaar het aanzette, en een code werkt één keer", async () => {
  await doe("POST", "/api/koppelingen", { dienst: "dropbox", velden: {}, zelfde: true }, 400, bram);
  const k = await doe("POST", "/api/koppelingen", { dienst: "dropbox", velden: { id: "sleutel-1" } }), { adres } = await doe("POST", `/api/koppelingen/${k.id}/aanmelden`), code = db2.log(adres);
  assert.equal(new URL(adres).searchParams.has("redirect_uri"), false); assert.equal((await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code })).fout, null); assert.match((await doe("POST", `/api/koppelingen/${k.id}/afronden`, { code }, 410)).error, /Begin opnieuw/);
  assert.equal((await dienst("dropbox", bram)).zelfde, true);
});
