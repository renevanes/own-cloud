/** Kastjes thuis (src/kastjes): aanmelden met een code, een taak krijgen, de kopie ophalen, en weer weg. Het kastje zelf zit in kastje-kopie.test.ts. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kastjes-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "zeker.test", MAIL_FROM: "rene@zeker.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const PW = "vier losse woorden achterelkaar", DAG = 864e5, VINGER = "ab".repeat(32);

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { keysFor } = await import("../src/cluster/config.js");
const { FsStore } = await import("../src/cluster/stores.js");
const { vergeetLijst } = await import("../src/zekerheid/thuiskopie.js");
const { eigenApparaten } = await import("../src/zekerheid/apparaten.js");
const { kastjeCheck, kastjeChecks } = await import("../src/kastjes/gezond.js");
const { CODE_MS, kastjes, kastje, maakCode, meldAan } = await import("../src/kastjes/leden.js");
const { leesStand } = await import("../src/kastjes/stand.js");
const { resetRateLimitsForTests } = await import("../src/security/rateLimit.js");
const { deblokkeer, strafpunt } = await import("../src/security/blokkade.js");

const keys = keysFor({ masterKey: crypto.randomBytes(32).toString("hex") }), store = new FsStore({ name: "scaleway-nl-ams", type: "fs", purpose: "backup", dir: path.join(tmp, "opslag") } as never);
const svc: any = { db, keys, dataDir: process.env.DATA_DIR, self: { id: "n-1" }, stores: [store], storeProgress: new Map(), event() {}, raft: { telefoonsEr: () => new Set(), isLeader: () => true, status: () => ({ leaderId: "n-1" }), peers: new Map() }, nodes: () => [], policy: () => ({ drillEveryDays: 7, retentionDays: 30, autoHeal: true }), recoveryInfo: () => ({}), getSetting: () => undefined, cfg: { providers: {}, dns: [], stores: [store.config] } };
const SCHIJF = { id: "wwn-0x5000c500", naam: "Seagate ST9320325AS", bytes: 320e9, inhoud: "Windows", van: null, zelf: false, slecht: false }, STICK = { id: "usb-1", naam: "Stick", bytes: 16e9, inhoud: "Dit kastje", van: null, zelf: true, slecht: false };
const STAND = { versie: "1.400", apparaat: "ASRock ION 3D", processor: "Intel Atom D525", kernen: 4, geheugen: 2e9, kan: ["kopie"], oud: true, adres: "192.168.1.20", aan: Date.now(), schijven: [SCHIJF, STICK], kopie: null, start: null };
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const roep = async (method: string, url: string, payload: unknown, authorization?: string, remoteAddress = "127.0.0.1") => { const r = await app.inject({ method: method as "GET", url, remoteAddress, payload: payload as never, headers: authorization ? { authorization } : {} }); let json: any; try { json = r.json(); } catch { /* tekst */ } return { code: r.statusCode, json, tekst: r.body, r }; };
const ik = (method: string, url: string, payload?: unknown) => roep(method, url, payload, `Bearer ${token}`);
const geheim = () => crypto.randomBytes(32).toString("hex");
async function erbij(stand: object = STAND, vinger = VINGER) {
  const { code } = (await ik("POST", "/api/kastjes/code", { vinger })).json, g = geheim(), r = await roep("POST", "/api/thuiskastje/aanmelden", { code, geheim: g, vinger, stand });
  assert.equal(r.code, 200, r.tekst); return { id: r.json.id as string, kop: `Kastje ${r.json.id}.${g}`, code: code as string, geheim: g };
}
const rol = (id: string, o: object = {}) => ik("POST", `/api/security/kastjes/${id}/rol`, { rol: "kopie", schijf: SCHIJF.id, bytes: SCHIJF.bytes, wissen: true, password: PW, ...o });

before(async () => {
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test");
  for (const [k, v] of [["db/snapshots/1-100-1000.snap", "momentopname"], ["db/segments/100-120.seg", "wijzigingen"], ["blobs/files/aa.pdf", "bestand"], ["manifest.enc", "manifest"], ["config/geheim.enc", "niet voor het kastje"]]) await store.put(k, Buffer.from(v));
  setClusterService(svc);
});
beforeEach(() => { db.exec("DELETE FROM kastjes; DELETE FROM kastje_codes"); resetRateLimitsForTests(); deblokkeer(); vergeetLijst(); });
after(async () => { setClusterService(null as never); await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("aanmelden kan één keer, alleen met de code van dit kastje, en geeft nog nergens toegang toe", async () => {
  const k = await erbij();
  assert.deepEqual((await ik("GET", "/api/kastjes")).json.kastjes.map((x: any) => [x.id, x.naam, x.rol, x.stand.processor, x.stand.kan]), [[k.id, "Kastje thuis", null, "Intel Atom D525", ["kopie"]]]);
  assert.equal(JSON.stringify(db.prepare("SELECT * FROM kastjes, kastje_codes").all()).includes(k.geheim), false, "het geheim zelf staat nergens");
  for (const url of ["/api/thuiskastje/lijst", "/api/thuiskastje/bestand?naam=manifest.enc"]) assert.equal((await roep("GET", url, undefined, k.kop)).code, 403, url);
  // Kwam het antwoord niet aan, dan mag hetzelfde kastje het nog eens vragen. Een ander niet.
  const nogEens = await roep("POST", "/api/thuiskastje/aanmelden", { code: k.code, geheim: k.geheim, vinger: VINGER, stand: STAND }); assert.equal(nogEens.json.id, k.id); assert.equal(kastjes().length, 1);
  assert.equal((await roep("POST", "/api/thuiskastje/aanmelden", { code: k.code, geheim: geheim(), vinger: VINGER, stand: STAND })).code, 403);
  const { code } = (await ik("POST", "/api/kastjes/code", { vinger: VINGER })).json;
  assert.equal((await roep("POST", "/api/thuiskastje/aanmelden", { code, geheim: geheim(), vinger: "cd".repeat(32), stand: STAND })).code, 403, "een code is voor één kastje");
  assert.equal(meldAan({ code, geheim: geheim(), vinger: VINGER, stand: leesStand(STAND) }, Date.now() + CODE_MS + 1), null, "na tien minuten is hij verlopen");
  // Alleen de eigenaar maakt een code.
  assert.equal((await roep("POST", "/api/kastjes/code", { vinger: VINGER })).code, 401);
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run();
  const bram = `Bearer ${createToken({ id: 2, sessionGen: 0 } as never)}`;
  for (const [m, u] of [["GET", "/api/kastjes"], ["GET", "/api/kastjes/ruimte"], ["POST", "/api/kastjes/code"], ["PATCH", `/api/kastjes/${k.id}`], ["DELETE", `/api/kastjes/${k.id}`], ["POST", `/api/kastjes/${k.id}/nu`], ["POST", `/api/security/kastjes/${k.id}/rol`]])
    assert.equal((await roep(m, u, u.endsWith("/code") ? { vinger: VINGER } : m === "PATCH" ? { naam: "x" } : u.endsWith("/rol") ? { rol: "kopie", password: PW } : undefined, bram)).code, 403, `${m} ${u}`);
  db.prepare("DELETE FROM users WHERE id = 2").run();
});

test("een kastje dat opnieuw wordt aangemeld staat er niet dubbel, en er is een grens", async () => {
  const eerst = await erbij(), weer = await erbij();
  assert.deepEqual(kastjes().map((k) => k.id), [weer.id]); assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, eerst.kop)).code, 410);
  assert.equal(kastje((await erbij(STAND, "cd".repeat(32))).id)!.naam, "Kastje thuis 2");
  for (let i = 0; i < 8; i++) { const v = crypto.randomBytes(32).toString("hex"); assert.ok(meldAan({ code: maakCode(v).code, geheim: geheim(), vinger: v, stand: leesStand(STAND) })); }
  assert.equal((await ik("POST", "/api/kastjes/code", { vinger: "ef".repeat(32) })).code, 409);
});

test("een taak geven: met wachtwoord, een schijf die er zit, en wissen alleen na een duidelijk ja", async () => {
  const k = await erbij();
  assert.equal((await rol(k.id, { password: "fout" })).code, 400); assert.match((await rol(k.id, { wissen: false })).json.error, /gewist mag worden/);
  assert.match((await rol(k.id, { schijf: STICK.id, bytes: STICK.bytes })).json.error, /draait het kastje zelf/); assert.equal((await rol(k.id, { bytes: 1e12 })).code, 409, "er zit nu een andere schijf in");
  assert.equal((await rol(k.id, { schijf: "wwn-weg" })).code, 409); assert.equal((await rol(k.id, { rol: "hoofd" })).code, 400, "een taak die nog niet bestaat");
  assert.equal(kastje(k.id)!.rol, null);
  assert.equal((await rol(k.id)).code, 200);
  const r = (await roep("POST", "/api/thuiskastje/stand", STAND, k.kop)).json;
  assert.partialDeepStrictEqual(r, { naam: "Kastje thuis", rol: "kopie", dagen: 30, elke: 60, nu: null, schijf: { id: SCHIJF.id, bytes: SCHIJF.bytes, wissen: true } }); assert.match(r.schijf.keuze, /^[0-9a-f]{24}$/);
  // Staat er al een kopie op, dan wissen we die nooit, ook niet als iemand het vraagt.
  await roep("POST", "/api/thuiskastje/stand", { ...STAND, schijven: [{ ...SCHIJF, van: "deze" }] }, k.kop); assert.equal((await rol(k.id)).code, 200);
  assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, k.kop)).json.schijf.wissen, false);
  // Een kastje dat deze taak niet aankan, krijgt hem niet.
  const oud = await erbij({ ...STAND, kan: [] }, "cd".repeat(32)); assert.match((await rol(oud.id)).json.error, /kan dit kastje niet/);
});

test("met de taak haalt het de lijst en de bestanden op, en verder niets", async () => {
  const k = await erbij(); await rol(k.id);
  const l = await roep("GET", "/api/thuiskastje/lijst", undefined, k.kop), regels = l.tekst.trim().split("\n");
  assert.match(String(l.r.headers["x-kopie-slot"]), /^[0-9a-f]{16}$/); assert.equal(regels.at(-1), `einde ${regels.length - 1}`);
  assert.deepEqual(regels.slice(0, -1).map((x) => x.split(" ")[2]).sort(), ["LEESMIJ.txt", "blobs/files/aa.pdf", "db/snapshots/1-100-1000.snap", "manifest.enc", "db/segments/100-120.seg"].filter((x) => l.tekst.includes(x)).sort());
  assert.ok(l.tekst.includes("db/snapshots/1-100-1000.snap") && l.tekst.includes("blobs/files/aa.pdf")); assert.doesNotMatch(l.tekst, /config\/geheim/);
  for (const x of regels.slice(0, -1)) { const [size, , naam] = x.split(" "), b = await roep("GET", `/api/thuiskastje/bestand?naam=${encodeURIComponent(naam)}`, undefined, k.kop); assert.equal(b.r.rawPayload.length, Number(size), naam); }
  assert.equal((await roep("GET", "/api/thuiskastje/bestand?naam=config%2Fgeheim.enc", undefined, k.kop)).code, 404); assert.equal((await roep("GET", "/api/thuiskastje/bestand?naam=..%2F..%2Fetc%2Fpasswd", undefined, k.kop)).code, 404);
  // Dit geheim is geen inlog: nergens anders komt het binnen.
  for (const url of ["/api/kastjes", "/api/mail/messages", "/api/zekerheid", "/dav/thuis/"]) assert.equal((await roep("GET", url, undefined, k.kop)).code, 401, url);
  const r = (await ik("GET", "/api/kastjes/ruimte")).json; assert.ok(r.bytes > 0 && r.ruim > r.bytes);
});

test("weghalen werkt meteen; het kastje hoort dat zelf, en een verkeerd geheim is iets anders dan weg", async () => {
  const k = await erbij(); await rol(k.id); assert.equal((await ik("DELETE", `/api/kastjes/${k.id}`)).code, 200);
  assert.equal((await ik("GET", "/api/kastjes")).json.kastjes.length, 0);
  assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, `Kastje ${k.id}.${geheim()}`)).code, 401, "een ander hoort niet dat dit kastje bestond");
  const w = await roep("GET", "/api/thuiskastje/lijst", undefined, k.kop); assert.deepEqual([w.code, w.json], [410, { weg: true }]);
  assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, k.kop)).code, 410, "ook als het eerste antwoord niet aankwam");
  assert.deepEqual(db.prepare("SELECT stand, rol, schijf FROM kastjes").all(), [{ stand: "{}", rol: null, schijf: null }], "wat het vertelde is weg");
});

test("een geblokkeerd thuisnetwerk houdt de kopie niet tegen, en gokken levert zelf een blokkade op", async () => {
  const k = await erbij(), ip = "203.0.113.9"; strafpunt(ip, 99);
  assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, k.kop, ip)).code, 200); assert.equal((await roep("GET", "/healthz", undefined, k.kop, ip)).code, 429);
  let code = 0; for (let i = 0; i < 40 && code !== 429; i++) code = (await roep("POST", "/api/thuiskastje/stand", STAND, `Kastje ${k.id}.${geheim()}`, "203.0.113.10")).code;
  assert.equal(code, 429);
});

test("wat het kastje vertelt wordt nagekeken, en steeds dezelfde stand schrijft niets naar de andere servers", async () => {
  const s = leesStand({ versie: "x".repeat(99), naam: "<b>", kan: ["kopie", "alles"], adres: "javascript:1", geheugen: -5, schijven: [{ id: "../x" }, { id: "goed-1", naam: "Schijf\u0000\n<b>", bytes: "veel", van: "iemand" }, null], kopie: { fase: "hacken" }, aan: Date.now() + 9 * DAG, start: "x" });
  assert.deepEqual([s.versie.length, s.kan, s.adres, s.geheugen, s.schijven, s.kopie, s.aan, s.start], [30, ["kopie"], "", 0, [{ id: "goed-1", naam: "Schijf <b>", bytes: 0, inhoud: "", van: null, zelf: false, slecht: false }], null, null, null]);
  assert.doesNotThrow(() => [null, 1, "x", []].map((x) => leesStand(x)));
  const k = await erbij(), rij = () => db.prepare("SELECT stand FROM kastjes WHERE id = ?").pluck().get(k.id) as string, voor = rij(), halen = (n: number, o = {}) => ({ ...STAND, kopie: { fase: "halen", bestanden: n, totaal: 100, bytes: n, totaalBytes: 100, vrij: 9, oud: {}, ...o } });
  await roep("POST", "/api/thuiskastje/stand", halen(1), k.kop); const een = rij(); assert.notEqual(een, voor); await roep("POST", "/api/thuiskastje/stand", halen(50), k.kop);
  assert.equal(rij(), een); assert.equal((await ik("GET", "/api/kastjes")).json.kastjes[0].stand.kopie.bestanden, 50, "het scherm ziet wel de nieuwste stand");
});

test("nu meteen kopiëren vraagt het kastje zelf op, en is klaar als het daarna een ronde afmaakte", async () => {
  const k = await erbij(); assert.equal((await ik("POST", `/api/kastjes/${k.id}/nu`)).code, 409); await rol(k.id); await ik("POST", `/api/kastjes/${k.id}/nu`);
  const klaar = (op: number) => roep("POST", "/api/thuiskastje/stand", { ...STAND, kopie: { fase: "klaar", klaar: op, heel: op } }, k.kop);
  assert.ok((await klaar(Date.now() - DAG)).json.nu); assert.equal((await klaar(Date.now() + 5)).json.nu, null);
  assert.equal((await ik("PATCH", `/api/kastjes/${k.id}`, { naam: "  Zolder " })).json.naam, "Zolder");
});

test("Gezondheid zegt wat er is: stil, vol, een kapotte schijf, te oud, of goed", async () => {
  const k = await erbij(), nu = Date.now(); assert.deepEqual(kastjeChecks(), [], "zonder taak valt er niets te melden"); await rol(k.id);
  const zie = (kopie: object | null, o: object = {}, stand: object = {}) => { const c = kastjeCheck({ ...kastje(k.id)!, gezien: nu, stand: leesStand({ ...STAND, ...stand, kopie }), ...o }, nu)!; return `${c.status} ${c.detail}`; };
  assert.match(zie(null), /^ok .*nog niet klaar/); assert.match(zie({ fase: "klaar", heel: nu - 36e5 }), /^ok Minder dan een dag/); assert.match(zie({ fase: "klaar", heel: nu - 9 * DAG }), /^warn .*9 dagen oud/);
  assert.match(zie({ fase: "vol", heel: nu, tekort: 41.2e9 }), /^warn De schijf is vol: er is 42 GB te weinig/); assert.match(zie({ fase: "klaar", heel: nu, veel: true }), /^warn .*ineens veel weg/);
  assert.match(zie({ fase: "mis", reden: "schijf-weg", heel: nu }), /^warn De schijf voor de kopie is niet te vinden/); assert.match(zie({ fase: "mis", reden: "verbinding", heel: nu }), /^ok/, "even geen internet is geen storing");
  assert.match(zie({ fase: "klaar", heel: nu }, { gezien: nu - 3 * DAG }), /^warn Het kastje liet al 3 dagen niets horen/); assert.match(zie({ fase: "klaar", heel: nu }, {}, { schijven: [{ ...SCHIJF, slecht: true }] }), /^warn De schijf geeft fouten/);
  assert.match(zie(null, { rolOp: nu - 5 * DAG }), /^warn/); assert.match(zie({ fase: "halen", bestanden: 5, totaal: 9 }, { rolOp: nu - 5 * DAG }), /^ok/, "de eerste keer mag dagen duren");
});

test("het kastje staat bij je eigen apparaten en telt als plek thuis", async () => {
  const k = await erbij(); await rol(k.id); await roep("POST", "/api/thuiskastje/stand", { ...STAND, kopie: { fase: "klaar", heel: Date.now(), klaar: Date.now(), bytes: 5e9 } }, k.kop);
  assert.partialDeepStrictEqual(eigenApparaten(svc), [{ id: k.id, soort: "kastje", versie: "1.400", beslist: null, kopie: { vers: true, bytes: 5e9, mis: null } }]);
  assert.deepEqual((await ik("GET", "/api/zekerheid")).json.plekken.filter((p: any) => p.soort === "thuis").map((p: any) => p.werkt), [true]);
});

test("na een inbraak zijn alle kastjes weg, en horen ze dat zelf", async () => {
  const { sluitAf } = await import("../src/nainbraak/start.js"), k = await erbij(); await rol(k.id);
  assert.equal(db.transaction(() => sluitAf(db as never, Date.now()))().kastje, true); assert.equal(kastjes().length, 0); assert.equal((await roep("POST", "/api/thuiskastje/stand", STAND, k.kop)).code, 410);
});

test("krijgt de cloud een andere eigenaar, dan gaat het kastje van de vorige niet mee", async () => {
  setPassword(PW); token = createToken(undefined, "test"); // de inbraak hierboven logde iedereen uit
  const { allesWeg } = await import("../src/kastjes/leden.js"), k = await erbij(); await rol(k.id); allesWeg();
  assert.equal(kastjes().length, 0); assert.equal((await roep("GET", "/api/thuiskastje/lijst", undefined, k.kop)).code, 410);
  assert.match(fs.readFileSync(path.resolve(import.meta.dirname, "../src/eigenaar/index.ts"), "utf8"), /allesWeg\(\)/);
});
