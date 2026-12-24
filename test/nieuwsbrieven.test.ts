import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-nieuws-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "nieuws.test"; process.env.MAIL_FROM = "owner@nieuws.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { deliverInbound } = await import("../src/mail/inbound.js");
const { afmeldenUit, leesNieuwsbrieven } = await import("../src/mail/nieuwsbrieven.js");
const { setMailOut } = await import("../src/mail/slot.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, site: http.Server, basis: string, status = 200, nr = 0;
const gevraagd: string[] = [];
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const mail = (van: string, koppen: string[] = [], tekst = "Hallo", type = "text/plain") => Buffer.from([`From: ${van}`, "To: owner@nieuws.test", `Subject: Bericht ${++nr}`, `Message-ID: <n${nr}@x.test>`, `Date: ${new Date().toUTCString()}`, ...koppen, `Content-Type: ${type}`, "", tekst, ""].join("\r\n"));
const map = (id: number) => db.prepare("SELECT folder FROM messages WHERE id=?").pluck().get(id);
const alles = async () => { while (await leesNieuwsbrieven()); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); lokaalVoorTests(true);
  site = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { gevraagd.push(`${req.method} ${req.url} ${b}`); res.writeHead(status).end("ok"); }); });
  await new Promise<void>((r) => site.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(site.address() as AddressInfo).port}`;
});
after(async () => { site.close(); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("herkennen: kopregels, over meer regels, en anders de link in de tekst", () => {
  const uit = (koppen: string[], html: string | null = null) => afmeldenUit(mail("a@b.test", koppen), html);
  assert.deepEqual(uit(["List-Unsubscribe: <mailto:weg@b.test?subject=stop>,", " <https://b.test/weg?x=1>", "List-Unsubscribe-Post: List-Unsubscribe=One-Click"]), { web: "https://b.test/weg?x=1", mail: "mailto:weg@b.test?subject=stop", klik: true });
  assert.equal(uit(["List-Unsubscribe: <https://b.test/weg>"])!.klik, false);
  assert.equal(uit(["List-Unsubscribe: <https://10.0.0.1/weg>"]), null); assert.equal(uit(["List-Unsubscribe: <javascript:alert(1)>"]), null); assert.equal(uit([]), null);
  const html = '<a href="https://b.test/lees">Lees meer</a><p><a class="x" href="https://b.test/u?a=1&amp;b=2"><span>Klik hier om je uit te schrijven of af te melden: afmelden</span></a>';
  assert.equal(uit([], html)!.web, "https://b.test/u?a=1&b=2"); assert.equal(uit([], '<a href="https://b.test/lees">Lees meer</a>'), null); assert.equal(uit(["In-Reply-To: <x@y>"], html), null);
  const t = Date.now(); uit([], "<a ".repeat(100_000)); uit([], `<a href="${"x".repeat(300_000)}`); assert.ok(Date.now() - t < 1500);
});

test("de lijst: ook van mail die er al stond, en afmelden met één tik", async () => {
  const oud = (await storeRawMessage(mail("Winkel <nieuws@winkel.test>", [`List-Unsubscribe: <${basis}/weg?u=7>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"])))!;
  await storeRawMessage(mail("Anna <anna@prive.test>")); await alles();
  const [nieuw] = await deliverInbound(mail("Winkel <nieuws@winkel.test>", [`List-Unsubscribe: <${basis}/weg?u=8>`, "List-Unsubscribe-Post: List-Unsubscribe=One-Click"])); await alles();
  const l = ok(await call("GET", "/api/mail/nieuwsbrieven")); assert.equal(l.bezig, false);
  assert.deepEqual(l.lijst.map((r: any) => [r.adres, r.naam, r.aantal, r.manier, r.web]), [["nieuws@winkel.test", "Winkel", 2, "klik", null]]);
  assert.deepEqual(gevraagd, [], "niets naar de afzender voordat je tikt");
  assert.equal(ok(await call("GET", `/api/mail/messages/${nieuw}`)).nieuwsbrief.manier, "klik");
  status = 500; assert.match(ok(await call("POST", `/api/mail/messages/${nieuw}/afmelden`), 409).error, /lukte niet/); assert.equal(ok(await call("GET", "/api/mail/nieuwsbrieven")).lijst[0].afgemeld, null);
  status = 200; gevraagd.length = 0; ok(await call("POST", `/api/mail/messages/${nieuw}/afmelden`)); assert.deepEqual(gevraagd, ["POST /weg?u=8 List-Unsubscribe=One-Click"]);
  assert.ok(ok(await call("GET", "/api/mail/nieuwsbrieven")).lijst[0].afgemeld);
  const { weg } = ok(await call("POST", "/api/mail/nieuwsbrieven/opruimen", { adres: "nieuws@winkel.test" })); assert.deepEqual(weg.inbox.sort(), [oud, nieuw].sort()); assert.equal(map(oud), "trash");
  ok(await call("POST", "/api/mail/geblokkeerd/terug", weg)); assert.equal(map(oud), "inbox");
});

test("afmelden met een mail gaat alleen als mail naar buiten aanstaat", async () => {
  const id = (await storeRawMessage(mail("Club <club@ver.test>", ["List-Unsubscribe: <mailto:stop@ver.test?subject=weg%20ermee>"])))!; await alles();
  assert.equal(ok(await call("GET", `/api/mail/messages/${id}`)).nieuwsbrief.manier, null);
  assert.match(ok(await call("POST", `/api/mail/messages/${id}/afmelden`), 409).error, /mail naar buiten staat uit/); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0);
  setMailOut(true); ok(await call("POST", `/api/mail/messages/${id}/afmelden`)); setMailOut(false);
  assert.match(db.prepare("SELECT mail FROM mail_outbox").pluck().get() as string, /stop@ver\.test.*weg ermee/);
});

test("blokkeren: nieuwe mail naar de prullenbak zonder melding, vóór je eigen regels, en weer toelaten", async () => {
  ok(await call("POST", "/api/mail/rules", { field: "from", pattern: "lastig@ver.test", folder: "inbox" }));
  const [eerst] = await deliverInbound(mail("Lastig <Lastig@Ver.test>")); assert.equal(map(eerst), "inbox");
  const { weg } = ok(await call("POST", "/api/mail/geblokkeerd", { adres: "Lastig@ver.test", naam: "Lastig" })); assert.deepEqual(weg.inbox, [eerst]);
  const voor = db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get();
  const [dan] = await deliverInbound(mail("Andere naam <lastig@ver.test>")); assert.equal(map(dan), "trash"); assert.equal(db.prepare("SELECT is_read FROM messages WHERE id=?").pluck().get(dan), 1); assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen").pluck().get(), voor);
  const [ander] = await deliverInbound(mail("lastig@ver.test <vriend@ver.test>")); assert.equal(map(ander), "inbox", "alleen het adres telt, niet de naam");
  assert.equal(ok(await call("GET", `/api/mail/messages/${dan}`)).geblokkeerd, true); assert.deepEqual(ok(await call("GET", "/api/mail/nieuwsbrieven")).geblokkeerd.map((r: any) => r.naam), ["Lastig"]);
  ok(await call("POST", "/api/mail/geblokkeerd/terug", { adres: "lastig@ver.test", ...weg })); assert.equal(map(eerst), "inbox");
  const [weer] = await deliverInbound(mail("lastig@ver.test")); assert.equal(map(weer), "inbox"); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_afzender WHERE adres='lastig@ver.test'").pluck().get(), 0);
  ok(await call("POST", "/api/mail/geblokkeerd", { adres: "owner@nieuws.test" }), 400); ok(await call("POST", "/api/mail/geblokkeerd", { adres: "geen adres" }), 400);
  // "Geen spam" is ook weer toelaten.
  ok(await call("POST", "/api/mail/geblokkeerd", { adres: "lastig@ver.test" })); ok(await call("POST", `/api/mail/messages/${weer}/spam`, { spam: false })); assert.equal(ok(await call("GET", `/api/mail/messages/${weer}`)).geblokkeerd, false);
});

test("een ander kan niet bij jouw nieuwsbrieven", async () => {
  const bram = Number(db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run().lastInsertRowid); const t = createToken({ id: bram, sessionGen: 0 } as never);
  assert.deepEqual(ok(await call("GET", "/api/mail/nieuwsbrieven", undefined, t)).lijst, []); const id = db.prepare("SELECT message_id FROM mail_lijst LIMIT 1").pluck().get();
  assert.equal((await call("POST", `/api/mail/messages/${id}/afmelden`, undefined, t)).statusCode, 404);
  ok(await call("POST", "/api/mail/geblokkeerd/terug", { inbox: [id] }, t));
});
