/** Google Drive koppelen met een script: alleen lezen, alleen met de code, alleen voor dit account, en wat er gebeurt als het script stopt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { nepDrive } from "./helpers/google-drive.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gscript-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { GOOGLE } = await import("../src/gdrive/google.js");
const { gdriveRonde } = await import("../src/gdrive/index.js");
const { dicht, veldenVan } = await import("../src/koppelingen/basis.js");
type Rij = Parameters<typeof veldenVan>[0];

let app: Awaited<ReturnType<typeof buildApp>>, g: Awaited<ReturnType<typeof nepDrive>>, token = "", s: { id: string; script: string; instellingen: string };
const doe = async (method: string, url: string, body?: unknown, code = 200) => { const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: { authorization: `Bearer ${token}`, host: "cloud.huis.test" } }); assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = async () => (await doe("GET", "/api/gdrive")).bronnen.find((b: { id: string }) => b.id === s.id);
const ronde = async () => { db.prepare("UPDATE gdrive_bron SET gekeken = CASE WHEN fase = 'bij' THEN 1 ELSE gekeken END, wacht = 0").run(); for (let i = 0; i < 3; i++) await gdriveRonde(); };
const rij = () => db.prepare("SELECT * FROM koppelingen WHERE id = ?").get(s.id) as Rij & { naam: string; fout: string | null };
const verloop = (tot: number) => { const v = veldenVan(rij()); db.prepare("UPDATE koppelingen SET velden = ? WHERE id = ?").run(dicht(s.id, { ...v, _tot: String(tot) }), s.id); };
/** Draait het script zoals Apps Script dat doet. `timers` zijn de functies die Google steeds opnieuw start. */
function apps(tekst: string, toegang: () => string) {
  const timers: string[] = [], gezegd: string[] = [];
  const o = { console: { log: (t: string) => gezegd.push(t) }, ScriptApp: { getOAuthToken: toegang, getProjectTriggers: () => [...timers], deleteTrigger: (t: string) => { timers.splice(timers.indexOf(t), 1); }, newTrigger: (f: string) => ({ timeBased: () => ({ everyMinutes: (n: number) => { assert.ok([1, 5, 10, 15, 30].includes(n)); return { create: () => timers.push(f) }; } }) }) },
    UrlFetchApp: { fetch: (url: string, v: { method: string; contentType: string; payload: string }) => { const u = new URL(url); assert.equal(u.origin, "https://cloud.huis.test"); wacht.push({ pad: u.pathname, body: v.payload }); if (!antwoorden.length) throw new Error("nog geen antwoord"); return { getContentText: () => antwoorden.shift()! }; } } };
  const wacht: { pad: string; body: string }[] = [], antwoorden: string[] = [];
  // Apps Script wacht op het antwoord, wij niet: daarom eerst kijken wat hij stuurt en hem daarna met het echte antwoord nog eens draaien.
  const roep = async (f: string) => { const t = toegang(); o.ScriptApp.getOAuthToken = () => t; const c = vm.createContext({ ...o }); vm.runInContext(tekst, c); try { vm.runInContext(`${f}()`, c); } catch { /* zonder antwoord */ } const v = wacht.pop()!; const r = await app.inject({ method: "POST", url: v.pad, headers: { "content-type": "application/json" }, payload: v.body }); antwoorden.push(r.body); vm.runInContext(`${f}()`, c); wacht.length = 0; return r.statusCode; };
  return { timers, gezegd, roep };
}

before(async () => {
  g = await nepDrive(); Object.assign(GOOGLE, { aanmelden: `${g.basis}/auth`, token: `${g.basis}/token`, info: `${g.basis}/tokeninfo`, basis: g.basis, mensen: g.basis, taken: g.basis }); lokaalVoorTests(true);
  app = await buildApp(); setPassword("een-lang-wachtwoord"); token = createToken(); g.zet("brief", { name: "Brief.txt", data: "beste" });
});
after(async () => { lokaalVoorTests(false); await app.close(); g.dicht(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("het script draait bij Google, vraagt alleen leesrechten en koppelt vanzelf", async () => {
  s = await doe("POST", "/api/koppelingen/script", {}); assert.equal((await doe("POST", "/api/koppelingen/script", {})).script, s.script, "nog eens vragen geeft hetzelfde script");
  const i = JSON.parse(s.instellingen); assert.deepEqual(i.oauthScopes.filter((x: string) => x.includes("drive")), ["https://www.googleapis.com/auth/drive.readonly"]);
  assert.equal(await stand(), undefined);
  const a = apps(s.script, () => g.scriptToegang()); assert.equal(await a.roep("start"), 200); assert.deepEqual(a.timers, ["bijhouden"]); assert.match(a.gezegd.at(-1)!, /^Gelukt/);
  await a.roep("start"); assert.deepEqual(a.timers, ["bijhouden"], "nog eens uitvoeren maakt geen tweede");
  assert.equal(rij().naam, "Google, ik@voorbeeld.test"); await ronde(); const b = await stand(); assert.deepEqual([b.aantal, b.mapnaam, b.fout, b.script], [1, "Google Drive", null, true]);
  await doe("PUT", `/api/gdrive/${s.id}`, { aan: true }); await ronde(); assert.equal((await stand()).binnen, 1);
  const lijst = await doe("GET", "/api/koppelingen"); assert.ok(!JSON.stringify(lijst).includes(veldenVan(rij())._code)); assert.equal(g.staat.anders, 0);
  await doe("PATCH", `/api/koppelingen/${s.id}`, { naam: "Mijn Drive", velden: {} }); assert.ok(veldenVan(rij())._toegang, "een andere naam laat de toegang staan");
});

test("zonder de goede code, met te veel rechten of van een ander account komt er niets in", async () => {
  const { _code: code, _toegang: was } = veldenVan(rij()), breng = async (body: object, id = s.id) => { const r = await app.inject({ method: "POST", url: `/api/koppelingen/script/${id}/toegang`, payload: body }); return [r.statusCode, r.json().tekst ?? "", r.json().stop ?? false]; };
  const fout = await breng({ code: "verkeerd", toegang: g.scriptToegang() }); assert.equal(fout[0], 404); assert.equal(fout[2], true); assert.deepEqual(await breng({ code, toegang: g.scriptToegang() }, "bestaat-niet"), fout);
  assert.match(String((await breng({ code, toegang: g.scriptToegang("ik@voorbeeld.test", " https://www.googleapis.com/auth/drive") }))[1]), /meer dan alleen lezen/);
  const ander = await breng({ code, toegang: g.scriptToegang("ander@voorbeeld.test") }); assert.equal(ander[0], 403); assert.equal(ander[2], false);
  assert.equal((await breng({ code, toegang: "verzonnen" }))[0], 400);
  g.staat.storing = "api"; assert.match(String((await breng({ code, toegang: g.scriptToegang() }))[1]), /Services/); g.staat.storing = "";
  assert.equal(veldenVan(rij())._toegang, was);
  await doe("POST", "/api/koppelingen", { dienst: "google-drive-script", velden: {} }, 400);
});

test("script even stil: wachten; een dag stil: melding; en daarna gaat het vanzelf verder", async () => {
  g.zet("nieuw", { name: "Nieuw.txt", data: "vers" }); verloop(Date.now() - 60_000); await ronde();
  let b = await stand(); assert.match(b.fout, /We wachten op het script/); assert.equal(b.opnieuwAanmelden, false);
  const a = apps(s.script, () => g.scriptToegang()); await a.roep("bijhouden"); b = await stand(); assert.equal(b.fout, null); await ronde(); assert.equal((await stand()).binnen, 2);
  verloop(Date.now() - 2 * 864e5); await ronde(); b = await stand(); assert.match(b.fout, /werkt niet meer/); assert.equal(b.opnieuwAanmelden, true);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.koppeling'").pluck().get(), 1);
  assert.equal((await doe("POST", "/api/koppelingen/script", { id: s.id })).script, s.script); await a.roep("bijhouden"); assert.equal((await stand()).fout, null);
  // Een bestand dat Google niet doorgeeft (403) is niet de schuld van het script.
  g.zet("groot", { name: "Groot", mimeType: "application/vnd.google-apps.document", data: "x".repeat(11 * 1024 ** 2) }); await ronde(); b = await stand(); assert.equal(b.opnieuwAanmelden, false); assert.equal(b.lijsten.mis, 1);
});

test("hier ontkoppeld: het script zet zichzelf uit", async () => {
  const a = apps(s.script, () => g.scriptToegang()); a.timers.push("bijhouden"); await doe("DELETE", `/api/koppelingen/${s.id}`);
  assert.equal(await a.roep("bijhouden"), 404); assert.deepEqual(a.timers, []); await ronde(); assert.equal(await stand(), undefined);
});
