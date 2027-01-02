/**
 * Proeven per rol: een lid, een gast, technisch beheer en de eigenaar zien elk alleen wat bij hen hoort.
 * Een lid komt niet bij Gebruikers, servers of de volle kluis, haalt alleen zijn eigen oude mail op, en maakt een groep
 * tot de eigenaar dat uitzet. Een gast ziet alleen wat gedeeld is. Technisch beheer ziet geen mail, en geen kluis tot
 * de eigenaar de zwakkere kluis aanzet. De eigenaar ziet geen mail van een ander. Als de cloud een half uur weg is,
 * let de telefoon van een lid ook op.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-proeven-rol-")), PW = "long-test-password";
const SLEUTEL = "sleutelvandeaanbieder9f31", MASTER = "a".repeat(64);
Object.assign(process.env, {
  DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "rol.test", MAIL_FROM: "owner@rol.test",
  EIGEN_CONSOLE_LOCAL: "1", EIGEN_VAULT: path.join(tmp, "kluis.json"),
});
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { nepCluster } = await import("./helpers/nepcluster.js");
const { base32Decode, totpCode } = await import("../src/security/totp.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { zetBeleid } = await import("../src/beleid/index.js");
const b = await import("../src/bewaking.js");

const MIN = 60_000, T0 = Date.UTC(2026, 11, 23, 10);
let app: Awaited<ReturnType<typeof buildApp>>, owner = "", sanne = "", sanneId = 0, tim = "", timId = 0, gast = "", map = 0, prive = 0;
const HERSTEL = Array.from({ length: 8 }, (_, i) => `herstel-${i}-rol`);
const call = (method: string, url: string, payload?: unknown, token = owner) =>
  app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const ok = (r: Awaited<ReturnType<typeof call>>, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => {
  const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number;
  return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token as string] as const;
};
const mail = (onderwerp: string, userId: number) =>
  storeRawMessage(Buffer.from(`From: x@y.test\r\nTo: a@rol.test\r\nMessage-ID: <${onderwerp}@y.test>\r\nSubject: ${onderwerp}\r\n\r\n${onderwerp}`), { folder: "inbox", userId });
const inbox = async (token: string) => (ok(await call("GET", "/api/mail/messages?folder=inbox", undefined, token)) as { id: number; subject: string }[]);
const stap = async (token: string, password: string) => {
  const { secret } = ok(await call("POST", "/api/security/mfa/enrol", { password }, token));
  const nieuw = ok(await call("POST", "/api/security/mfa/confirm", { code: totpCode(base32Decode(secret)) }, token)).token as string;
  return { token: nieuw, geheim: secret as string };
};

before(async () => {
  app = await buildApp(); setPassword(PW); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  const nep = await nepCluster({ proef: { token: SLEUTEL } });
  nep.svc.cfg.masterKey = MASTER; nep.svc.cfg.secret = SLEUTEL; nep.svc.cfg.stores = [{ name: "opslag", secretKey: SLEUTEL }];
  setClusterService(nep.svc);
  b.meter.meet = () => ({ cpu: 20, mem: 50, schijf: 40 });
});
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een lid komt niet bij Gebruikers, servers of de volle kluis", async () => {
  for (const [m, u, body] of [
    ["GET", "/api/users"], ["POST", "/api/users", { name: "X", localpart: "x", password: "x-password-1" }],
    ["GET", "/api/cluster/status"], ["GET", "/api/cluster/naar-app"],
    ["POST", "/api/security/naar-app", { password: "Sanne-password" }],
  ] as const) ok(await call(m, u, body, sanne), 403);
  ok(await call("GET", "/api/users"));
  ok(await call("GET", "/api/cluster/status"));
});

test("een lid haalt alleen zijn eigen oude mail op", async () => {
  const eigen = await fakePostvak("sanne@kpnmail.nl", { password: "sanne-geheim" });
  const vanOwner = await fakePostvak("rene@kpnmail.nl", { password: "geheim" });
  const was = process.env.MAILKOPIE_TEST_IMAP;
  try {
    process.env.MAILKOPIE_TEST_IMAP = vanOwner.address;
    const bronOwner = ok(await call("POST", "/api/mail-kopie", { provider: "kpn", address: "rene@kpnmail.nl", password: "geheim" })).added as string;
    process.env.MAILKOPIE_TEST_IMAP = eigen.address;
    const added = ok(await call("POST", "/api/mail-kopie", { provider: "kpn", address: "sanne@kpnmail.nl", password: "sanne-geheim" }, sanne)).added as string;
    ok(await call("PATCH", `/api/mail-kopie/${bronOwner}`, { on: false }, sanne), 404);
    ok(await call("PATCH", `/api/mail-kopie/${added}`, { on: true, days: 0, folder: "", apart: true }, sanne), 403);
    ok(await call("PATCH", `/api/mail-kopie/${added}`, { on: true, days: 0, folder: "" }, sanne));
    ok(await call("POST", `/api/mail-kopie/${added}/nu?wait=1`, {}, sanne));
    assert.equal(db.prepare("SELECT user_id FROM messages WHERE message_id = ? AND user_id = ?").pluck().get("<i2@elders.test>", sanneId), sanneId);
    assert.equal(db.prepare("SELECT 1 FROM messages WHERE message_id = ? AND user_id = 1").get("<i2@elders.test>"), undefined, "niet bij de eigenaar");
    assert.deepEqual(ok(await call("GET", "/api/mail-kopie", undefined, sanne)).sources.map((s: { address: string }) => s.address), ["sanne@kpnmail.nl"]);
    assert.deepEqual(ok(await call("GET", "/api/mail-kopie")).sources.map((s: { address: string }) => s.address), ["rene@kpnmail.nl"]);
    ok(await call("GET", "/api/gmail", undefined, sanne), 403);
    await call("DELETE", `/api/mail-kopie/${added}`, undefined, sanne);
    await call("DELETE", `/api/mail-kopie/${bronOwner}`);
  } finally { process.env.MAILKOPIE_TEST_IMAP = was; await eigen.close(); await vanOwner.close(); }
});

test("een lid maakt een groep, tot de eigenaar dat uitzet", async () => {
  const r = ok(await call("POST", "/api/groepen", { naam: "Club", leden: [{ id: timId }] }, sanne));
  const g = r.groepen.find((x: { id: number }) => x.id === r.id);
  assert.equal(g.beheer, true); assert.ok(g.leden.some((l: { naam: string }) => l.naam === "Sanne"));
  ok(await call("POST", "/api/groepen", { naam: "Met adres", adres: "club", leden: [{ id: sanneId }] }, sanne), 403);
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "verplicht", waarde: false }));
  ok(await call("POST", "/api/groepen", { naam: "Dicht", leden: [{ id: timId }] }, sanne), 403);
  ok(await call("POST", "/api/groepen", { naam: "Eigenaar", leden: [{ id: 1 }] }));
  ok(await call("PUT", "/api/beleid", { id: "groepen-maken", stand: "vrij" }));
  ok(await call("DELETE", `/api/groepen/${r.id}`, { confirm: "Club" }));
});

test("een gast ziet alleen wat gedeeld is", async () => {
  map = ok(await call("POST", "/api/bestanden/map", { naam: "Project" }, sanne)).id;
  prive = ok(await call("POST", "/api/bestanden/map", { naam: "Prive" }, sanne)).id;
  ok(await call("POST", "/api/gasten", { naam: "Kim", email: "kim@klant.test", dagen: 30 }, sanne), 403);
  zetBeleid("cloud", { "gasten-uitnodigen": { stand: "verplicht", waarde: true } });
  const r = ok(await call("POST", "/api/gasten", { naam: "Kim", email: "kim@klant.test", dagen: 30 }, sanne));
  ok(await call("POST", "/api/sharing", { kind: "file", resourceId: map, member: "kim@klant.test", role: "write" }, sanne));
  const code = new URL(r.inviteUrl).searchParams.get("uitnodiging")!;
  gast = ok(await call("POST", `/api/invite/${code}`, { password: PW }, ""), 200).token;
  assert.deepEqual(ok(await call("GET", "/api/bestanden/gedeeld", undefined, gast)).items.map((f: { naam: string }) => f.naam), ["Project"]);
  ok(await call("GET", `/api/bestanden?map=${map}`, undefined, gast));
  ok(await call("GET", `/api/bestanden?map=${prive}`, undefined, gast), 404);
  for (const u of ["/api/mail/messages", "/api/users", "/api/cluster/status", "/api/photos", "/api/calendars", "/api/meldingen/telefoon"])
    ok(await call("GET", u, undefined, gast), 403);
  ok(await call("POST", "/api/groepen", { naam: "Gastclub", leden: [{ id: sanneId }] }, gast), 403);
});

test("technisch beheer ziet geen mail, en geen kluis tot de eigenaar de zwakkere kluis aanzet", async () => {
  const vanOwner = await mail("Geheim van de eigenaar", 1), vanSanne = await mail("Geheim van Sanne", sanneId);
  ok(await call("PUT", "/api/techniek", { wie: timId }));
  ({ token: tim } = await stap(tim, "Tim-password"));
  db.prepare("UPDATE user_mfa SET recovery = ? WHERE user_id = ?").run(JSON.stringify(HERSTEL.map((x) => crypto.createHash("sha256").update(x).digest("hex"))), timId);
  assert.ok(!(await inbox(tim)).some((m) => m.subject === "Geheim van de eigenaar" || m.subject === "Geheim van Sanne"));
  ok(await call("GET", `/api/mail/messages/${vanOwner}`, undefined, tim), 404);
  ok(await call("GET", `/api/mail/messages/${vanSanne}`, undefined, tim), 404);
  ok(await call("GET", "/api/users", undefined, tim), 403);
  ok(await call("GET", "/api/cluster/status", undefined, tim), 403);
  ok(await call("POST", "/api/security/naar-app", { password: "Tim-password" }, tim), 403);
  assert.equal(ok(await call("GET", "/api/techniek", undefined, tim)).kluis.mag, false);
  assert.match(ok(await call("POST", "/api/techniek/kluis-code", { password: "Tim-password", code: HERSTEL.shift() }, tim), 403).error, /nog niet aangezet/);
  ok(await call("PUT", "/api/techniek/kluis", { aan: true }, tim), 403);
  ok(await call("PUT", "/api/techniek/kluis", { aan: true }));
  assert.equal(ok(await call("GET", "/api/techniek", undefined, tim)).kluis.mag, true);
  const gemaakt = ok(await call("POST", "/api/techniek/kluis-code", { password: "Tim-password", code: HERSTEL.shift() }, tim));
  const wissel = await call("POST", "/api/login/techniek", { code: gemaakt.code }, "");
  assert.equal(wissel.statusCode, 200, wissel.body);
  const c = wissel.json().config as { masterKey?: string; stores: unknown[]; console: { herstel?: unknown; sterk?: unknown; techniek?: { wie: number } } };
  assert.equal(c.masterKey, undefined); assert.equal(c.console.herstel, undefined); assert.equal(c.console.sterk, undefined);
  assert.deepEqual(c.stores, []); assert.ok(!JSON.stringify(c).includes(MASTER));
  assert.equal(c.console.techniek?.wie, timId);
  ok(await call("POST", "/api/security/naar-app", { password: "Tim-password" }, tim), 403);
  ok(await call("PUT", "/api/techniek/kluis", { aan: false }));
  assert.equal(ok(await call("GET", "/api/techniek", undefined, tim)).kluis.mag, false);
});

test("de eigenaar ziet geen mail van een ander", async () => {
  const vanTim = db.prepare("SELECT id FROM messages WHERE subject = ? AND user_id = ?").pluck().get("Geheim van Sanne", sanneId) as number;
  assert.ok(!(await inbox(owner)).some((m) => m.subject === "Geheim van Sanne"));
  ok(await call("GET", `/api/mail/messages/${vanTim}`), 404);
  assert.ok((await inbox(sanne)).some((m) => m.subject === "Geheim van Sanne"));
});

test("als de cloud een half uur weg is, waarschuwt de telefoon van een lid ook", async () => {
  assert.deepEqual(ok(await call("GET", "/api/meldingen/telefoon")).bewaak, { aan: true, belang: "gewoon", naam: "Je cloud is of was niet bereikbaar", eigenaar: true });
  assert.deepEqual(ok(await call("GET", "/api/meldingen/telefoon", undefined, sanne)).bewaak, { aan: true, belang: "gewoon", naam: "Je cloud is of was niet bereikbaar", eigenaar: false });
  assert.ok(ok(await call("GET", "/api/meldingen/instellingen", undefined, sanne)).soorten.some((s: { id: string }) => s.id === "cloud.storing"));
  const storing = fs.readFileSync("android/app/src/main/java/nl/eigencloud/app/Storing.java", "utf8");
  assert.match(storing, /NA_MS = 30 \* 60_000L/);
  const telefoon = fs.readFileSync("android/app/src/main/java/nl/eigencloud/app/Bereikbaar.java", "utf8");
  assert.match(telefoon, /bewaak/); assert.match(telefoon, /Vraag de eigenaar van de cloud/);
  db.exec("DELETE FROM settings WHERE key LIKE 'bewaking_%'; DELETE FROM meldingen;");
  for (const f of ["bewaking.hart", "bewaking.json"]) fs.rmSync(path.join(tmp, "data", f), { force: true });
  runtime.isLeader = () => true; b.begin(T0);
  const loop = (van: number, minuten: number) => { for (let i = 0; i <= minuten; i++) b.bewaakRonde(van + i * MIN); return van + minuten * MIN; };
  const t = loop(T0, 12); b.begin(t + 31 * MIN); loop(t + 31 * MIN, 2);
  const berichten = db.prepare("SELECT user_id, tekst, link FROM meldingen WHERE soort = 'cloud.storing' ORDER BY user_id").all() as { user_id: number; tekst: string; link: string }[];
  assert.deepEqual(berichten.map((x) => x.user_id), [1, sanneId, timId]);
  assert.equal(berichten.find((x) => x.user_id === sanneId)!.link, "");
  const id = db.prepare("SELECT id FROM meldingen WHERE user_id = ? AND soort = 'cloud.storing'").pluck().get(sanneId) as number;
  const open = ok(await call("POST", `/api/meldingen/${id}/open`, {}, sanne));
  assert.match(open.detail.doen.join(" "), /Vraag de eigenaar/);
});
