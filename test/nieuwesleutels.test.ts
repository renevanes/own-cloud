/**
 * Na een inbraak verder met helemaal nieuwe sleutels (src/console/nieuwesleutels.ts en src/cluster/herkomst.ts): eerst de losse delen, daarna een hele cloud
 * met echte servers. Wie de oude sleutels heeft, kan met de nieuwe cloud en zijn opslag niets.
 */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { api, inOpslag, servers, waitFor } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "nieuwesleutels-")), kluis = path.join(base, "kluis.json"), VROEGER = "f".repeat(64);
Object.assign(process.env, { EIGEN_CONSOLE_LOCAL: "1", EIGEN_VAULT: kluis, CLUSTER_FAST: "1", EIGEN_AANBIEDERS_URL: "http://127.0.0.1:1/", DATA_DIR: path.join(base, "data"), SESSION_SECRET: "e".repeat(64), SESSION_SECRET_VORIGE: VROEGER });
const { slotsleutel } = await import("../src/slotsleutel.js"); delete process.env.SESSION_SECRET; delete process.env.SESSION_SECRET_VORIGE; // de servers hieronder maken hun eigen
const { buildConsole } = await import("../src/console/server.js"), { Vault } = await import("../src/console/vault.js"), { keysFor } = await import("../src/cluster/config.js");
const { stand } = await import("../src/console/starten.js"); const { deriveKey, encryptBuffer, decryptBuffer, openJson, sealJson } = await import("../src/cluster/crypto.js"), { makeStore, toBuffer } = await import("../src/cluster/stores.js"), { bronnen } = await import("../src/cluster/herkomst.js");
type Config = import("../src/cluster/config.js").ClusterConfig;
const alle = () => Object.values(servers(base)), wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
after(() => { for (const s of alle()) try { process.kill(-s.pid, "SIGKILL"); } catch { /* al weg */ } fs.rmSync(base, { recursive: true, force: true }); });

test("de vorige opslag is te lezen met de sleutels van nu, en verandert nooit", async () => {
  const oud = crypto.randomBytes(32).toString("hex"), nieuw = crypto.randomBytes(32).toString("hex"), winkel = { name: "a", type: "fs" as const, purpose: "backup" as const, dir: path.join(base, "los") }, s = makeStore(winkel);
  await s.put("blobs/x", await encryptBuffer(keysFor({ masterKey: oud }).blobs!, Buffer.from("foto"))); await s.put("db/segments/1", await encryptBuffer(keysFor({ masterKey: oud }).db!, Buffer.from("wijziging"))); await s.put("admin-config.enc", Buffer.from("van toen"));
  const c = { masterKey: nieuw, stores: [], herkomst: [{ masterKey: oud, stores: [winkel] }] } as unknown as Config, [b] = bronnen(c), sleutels = keysFor(c);
  assert.equal((await decryptBuffer(sleutels.blobs!, await toBuffer((await b.get("blobs/x"))!))).toString(), "foto"); assert.equal((await decryptBuffer(sleutels.db!, (await b.getBuffer("db/segments/1"))!)).toString(), "wijziging");
  assert.equal(await b.get("blobs/y"), null); assert.equal(await b.getBuffer("admin-config.enc"), null, "de instellingen van toen horen bij de oude sleutels"); assert.deepEqual((await b.list("")).map((o) => o.key).sort(), ["blobs/x", "db/segments/1"]);
  await assert.rejects(async () => b.put("blobs/z", Buffer.from("x")), /verandert niets/); await assert.rejects(async () => b.delete("blobs/x"), /verandert niets/); assert.deepEqual(bronnen({ ...c, herkomst: undefined }), []);
});

test("wat in de database op slot ging gaat nog open, en nieuw werk gaat met de nieuwe sleutel op slot", async () => {
  const van = (g: string) => crypto.createHash("sha256").update(`mfa:${g}`).digest(), k = slotsleutel("mfa");
  assert.equal(openJson(k, sealJson(van(VROEGER), "code", "x"), "x"), "code"); assert.equal(openJson(van("e".repeat(64)), sealJson(k, "code", "x"), "x"), "code"); assert.throws(() => openJson(van(VROEGER), sealJson(k, "code", "x"), "x"));
  assert.throws(() => openJson(k, sealJson(van("a".repeat(64)), "code", "x"), "x"), "een andere sleutel blijft dicht"); assert.throws(() => openJson(k, sealJson(van(VROEGER), "code", "y"), "x")); assert.equal(slotsleutel("mfa"), k);
});

test("ingebroken: verder met een nieuwe hoofdsleutel, een nieuwe opslag en een nieuw wachtwoord", { skip: process.env.SKIP_CLUSTER === "1", timeout: 300_000 }, async (t) => {
  const app = await buildConsole(); let cookie = ""; t.after(() => app.close());
  const c = async (method: "GET" | "POST", url: string, body?: unknown) => {
    const r = await app.inject({ method, url, payload: body as never, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: r.json() as any };
  };
  const goed = async (method: "GET" | "POST", url: string, body?: unknown) => { const r = await c(method, url, body); assert.equal(r.status, 200, `${url}: ${JSON.stringify(r.json)}`); return r.json; };
  const mis = async (url: string, body: unknown) => { const r = await c("POST", url, body); assert.equal(r.status, 400, JSON.stringify(r.json)); return r.json.error as string; };
  const inKluis = () => { const v = new Vault(kluis); v.unlock("vier losse woorden hier"); return v.config!; };
  await goed("POST", "/api/setup/create", { domain: "nieuw.test", mailbox: "ik", appPassword: "mijn-cloud-wachtwoord", passphrase: "vier losse woorden hier" });
  const { groups } = await goed("GET", "/api/key"); await goed("POST", "/api/key/confirm", { g3: groups[2], g7: groups[6] });
  for (const purpose of ["replica", "backup"]) await goed("POST", "/api/stores", { offer: "localfs", region: "nl", purpose });
  await goed("POST", "/api/providers", { id: "local", fields: {} }); await goed("POST", "/api/presets/choose", { id: "europa" }); await goed("POST", "/api/dns", { mode: "manual" });
  await goed("POST", "/api/launch");
  const eerst = await waitFor("3 servers klaar", async () => { const s = (await c("GET", "/api/status")).json; return s.state === "awake" && s.live?.nodes?.filter((x: { status: string }) => x.status === "ready").length === 3 && s; }, 180_000);
  await waitFor("het starten is af", async () => (await c("GET", "/api/launch")).json?.done);
  const inloggen = async (url: string, password: string) => (await waitFor("inloggen", async () => { const r = await api(url, "/api/login", { method: "POST", body: { password } }); return r.status === 200 && r; })).json.token as string;
  const token = await inloggen(eerst.appUrl, "mijn-cloud-wachtwoord"), notitie = async (url: string, tk: string, titel: string) => assert.equal((await api(url, "/api/notities", { method: "POST", token: tk, body: { titel, tekst: "x" } })).status, 200);
  const inhoud = crypto.randomBytes(300_000), f = new FormData(); f.append("file", new Blob([inhoud]), "foto.bin");
  const [bestand] = await (await fetch(`${eerst.appUrl}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f })).json() as { id: number }[];
  assert.equal((await api(eerst.appUrl, "/api/users", { method: "POST", token, body: { name: "Sanne", localpart: "sanne", password: "sanne-oud-wachtwoord" } })).status, 200);
  await notitie(eerst.appUrl, token, "Van mij"); await inOpslag(eerst.appUrl, token); await wacht(1500); const moment = Date.now(); await wacht(1500); await notitie(eerst.appUrl, token, "Van de inbreker"); await inOpslag(eerst.appUrl, token);

  // Alles klaarzetten. Zolang er niets begint, weet de oude cloud van niets.
  const oud = inKluis(), plek = { id: "local", plek: "hel", maat: "s", moment, inbraak: true }, w = "drie blauwe olifanten fietsen", opslag = path.join(base, "opslag-nieuw");
  assert.match(await mis("/api/verder", { ...plek, nieuw: { wachtwoord: w } }), /Kies eerst een plek/); await goed("POST", "/api/verder/plekken", { id: "local", velden: {}, inbraak: true, nieuw: true });
  assert.match(await mis("/api/verder", { ...plek, nieuw: { wachtwoord: w } }), /nieuwe opslag/); assert.deepEqual((await goed("GET", "/api/verder/nieuw")).opslag, []);
  await goed("POST", "/api/verder/opslag", { zelf: { offer: "localfs", region: "nl", purpose: "backup", dir: opslag } }); assert.equal((await goed("GET", "/api/verder/nieuw")).opslag.length, 1);
  assert.match(await mis("/api/verder", { ...plek, nieuw: { wachtwoord: "kort" } }), /minstens 10/); assert.match(await mis("/api/verder", { ...plek, nieuw: { wachtwoord: "Welkom2026!!" } }), /te makkelijk/); assert.match(await mis("/api/verder", { ...plek, inbraak: false, nieuw: { wachtwoord: w } }), /na een inbraak/);
  assert.equal(inKluis().masterKey, oud.masterKey); assert.equal(inKluis().stores.length, 2); for (const s of oud.stores) assert.ok(!JSON.stringify(openJson(keysFor(oud).manifest!, fs.readFileSync(path.join(s.dir!, "admin-config.enc")), "admin-config")).includes(opslag), "de oude cloud kan niet zien waar de nieuwe opslag is");

  const daarvoor = new Set(alle().map((s) => s.nodeId)); await goed("POST", "/api/verder", { ...plek, nieuw: { wachtwoord: w } }); const nu = inKluis();
  assert.notEqual(nu.masterKey, oud.masterKey); assert.deepEqual(nu.stores.map((s) => s.dir), [opslag]); assert.equal(nu.herkomst!.length, 1); assert.equal(nu.console.vorige![0].masterKey, oud.masterKey); assert.equal(nu.console.nieuweStart, undefined); assert.equal(nu.console.herstel!.sleutel, oud.console.herstel!.sleutel, "je blad houdt zijn sleutel");
  // De nieuwe server valt meteen om, voordat hij iets in de nieuwe opslag kon zetten. Je opent Beheer opnieuw en probeert het nog eens: dezelfde sleutels, dezelfde back-up en hetzelfde wachtwoord.
  const gevallen = alle().find((s) => !daarvoor.has(s.nodeId))!; process.kill(-gevallen.pid, "SIGKILL"); for (const n of ["db", "blobs", "manifest.enc"]) fs.rmSync(path.join(opslag, n), { recursive: true, force: true });
  stand()!.done = true; const weer = await goed("GET", "/api/verder"); assert.equal(weer.toestand, "weg"); assert.ok(weer.gezien);
  await goed("POST", "/api/verder/plekken", { id: "local", velden: {} }); await goed("POST", "/api/verder", { id: "local", plek: "hel", maat: "s" }); assert.equal(inKluis().masterKey, nu.masterKey); assert.equal(inKluis().herkomst!.length, 1);
  const na = await waitFor("de nieuwe cloud", async () => { const s = (await c("GET", "/api/status")).json; return s.appUrl !== eerst.appUrl && s.live?.nodes?.some((x: { status: string; country: string }) => x.status === "ready" && x.country === "FI") && s; }, 120_000);
  assert.equal((await api(na.appUrl, "/api/notities", { token })).status, 401, "wie was ingelogd, is dat niet meer"); const tokenNa = await inloggen(na.appUrl, w); assert.notEqual((await api(na.appUrl, "/api/login", { method: "POST", body: { password: "mijn-cloud-wachtwoord" } })).status, 200, "het oude wachtwoord werkt niet meer");
  // Ook wie erbij hoort komt er met zijn oude wachtwoord niet meer in, en de eigenaar ziet wat hij nog doet.
  assert.notEqual((await api(na.appUrl, "/api/login", { method: "POST", body: { user: "sanne", password: "sanne-oud-wachtwoord" } })).status, 200);
  const nog = (await api(na.appUrl, "/api/inbraak", { token: tokenNa })).json as { at: number; punten: { id: string; gedaan: boolean }[] }; assert.ok(nog.at > moment); assert.deepEqual(nog.punten.filter((p) => !p.gedaan).map((p) => p.id).slice(0, 2), ["mensen", "aanbieder"]);
  const titels = async () => (await api(na.appUrl, "/api/notities", { token: tokenNa })).json.items.map((n: { titel: string }) => n.titel).sort(); assert.deepEqual(await titels(), ["Van mij"]);
  const haal = async () => Buffer.from(await (await fetch(`${na.appUrl}/api/bestanden/${bestand.id}/inhoud/foto.bin`, { headers: { authorization: `Bearer ${tokenNa}` } })).arrayBuffer()); assert.ok((await haal()).equals(inhoud), "elk bestand komt mee");
  await waitFor("de oude cloud gaat op slot", async () => (await api(eerst.appUrl, "/api/notities", { method: "POST", token, body: { titel: "Te laat", tekst: "x" } }).catch(() => ({ status: 503 }))).status !== 200, 90_000);

  // Alles gaat over, en daarna is de oude opslag nergens meer voor nodig. De oude sleutels openen in de nieuwe niets.
  await waitFor("alles is over", async () => { await c("GET", "/api/status"); return !inKluis().herkomst; }, 90_000);
  const server = alle().filter((s) => s.nodeId !== gevallen.nodeId).find((s) => { try { return (JSON.parse(fs.readFileSync(path.join(s.dir, "data", "cluster.json"), "utf8")) as Config).masterKey === nu.masterKey; } catch { return false; } })!, daar = JSON.parse(fs.readFileSync(path.join(server.dir, "data", "cluster.json"), "utf8")) as Config;
  assert.equal(daar.herkomst, undefined); assert.ok(!JSON.stringify(daar).includes(oud.masterKey!)); assert.deepEqual(daar.vorigeGeheimen, [deriveKey(Buffer.from(oud.masterKey!, "hex"), "session").toString("hex")]);
  const nieuw = makeStore(nu.stores[0]), blobs = await nieuw.list("blobs/"), kopie = await waitFor("ook in de kopie van je instellingen staat de oude sleutel niet meer", async () => { const b = await nieuw.getBuffer("admin-config.enc"); return b && !JSON.stringify(openJson(keysFor(nu).manifest!, b, "admin-config")).includes(oud.masterKey!) && b; }, 60_000); assert.ok(blobs.length >= 1); assert.ok((await nieuw.list("db/snapshots/")).length >= 1);
  for (const [k, mag] of [[keysFor(nu).blobs!, true], [keysFor(oud).blobs!, false]] as const) { const p = decryptBuffer(k, (await nieuw.getBuffer(blobs[0].key))!); if (mag) await p; else await assert.rejects(p); }
  assert.throws(() => openJson(keysFor(oud).manifest!, kopie, "admin-config"));
  for (const s of oud.stores) fs.renameSync(s.dir!, `${s.dir}-weg`);
  await notitie(na.appUrl, tokenNa, "Van daarna"); assert.deepEqual(await titels(), ["Van daarna", "Van mij"]); assert.ok((await haal()).equals(inhoud));
});
