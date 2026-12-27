/** Mail aan een groep: bij ieder lid of in één postvak, en wie erheen mag mailen (src/groepen/post.ts). */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { freePort } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-groepspost-")), poort = await freePort();
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "bedrijf.test", MAIL_FROM: "baas@bedrijf.test", SMTP_PORT: String(poort) });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { startSmtpServer } = await import("../src/mail/smtp.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { bijWie, postVan } = await import("../src/groepen/post.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, smtp: ReturnType<typeof startSmtpServer>, nr = 0, groep = 0;
const wie: Record<string, { id: number; token: string }> = {};
const call = (method: string, url: string, payload?: unknown, t = wie.baas.token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const buiten = (adres: string) => deliverInbound(withEnvelope(Buffer.from(`From: Winkel <shop@ver.test>\r\nTo: ${adres}\r\nSubject: Van buiten\r\nMessage-ID: <g${++nr}@ver.test>\r\n\r\nHoi\r\n`), [adres]));
/** Wat de mailserver van buiten zegt op RCPT TO. */
const vraag = (adres: string) => new Promise<number>((klaar, mis) => {
  const s = net.connect(poort, "127.0.0.1"), stappen = ["EHLO x.test", "MAIL FROM:<shop@ver.test>", `RCPT TO:<${adres}>`]; let buf = "";
  s.on("error", mis); s.on("data", (d) => { buf += d; const m = /^(\d{3}) .*\r\n$/m.exec(buf); if (!m) return; buf = ""; const st = stappen.shift(); if (st) s.write(`${st}\r\n`); else { s.end("QUIT\r\n"); klaar(Number(m[1])); } });
});
/** Verstuur, en geef terug in welke mappen het bericht staat: { naam: "map" }. */
async function stuur(van: string, naar: string, onderwerp: string) {
  const q = ok(await call("POST", "/api/mail/send", { to: [naar], subject: onderwerp, text: "Hallo" }, wie[van].token));
  for (let i = 0; i < 100 && !["sent", "retry", "failed"].includes(db.prepare("SELECT status FROM mail_outbox WHERE id=?").pluck().get(q.outboxId ?? q.id) as string); i++) await new Promise((r) => setTimeout(r, 30));
  return waar(onderwerp);
}
const waar = (onderwerp: string) => Object.fromEntries((db.prepare("SELECT user_id, folder FROM messages WHERE subject=? ORDER BY user_id, folder").all(onderwerp) as { user_id: number; folder: string }[]).map((m) => [m.user_id === groep ? "groep" : Object.keys(wie).find((k) => wie[k].id === m.user_id), m.folder]));
const zet = (body: object, t = wie.baas.token) => call("PATCH", `/api/groepen/${groep}`, body, t);
const vakken = async (t: string) => ok(await call("GET", "/api/postvakken", undefined, t)).boxes.map((b: any) => b.name);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); wie.baas = { id: 1, token: createToken() }; smtp = startSmtpServer();
  for (const naam of ["anna", "bram", "cato"]) wie[naam] = { id: ok(await call("POST", "/api/users", { name: naam, localpart: naam, password: `${naam}-password` })).user.id, token: ok(await call("POST", "/api/login", { user: naam, password: `${naam}-password` })).token };
  const r = ok(await call("POST", "/api/groepen", { naam: "Verkoop", adres: "verkoop", leden: [{ id: wie.anna.id, beheer: true }, { id: wie.bram.id }] })); groep = r.id;
});
after(async () => { await new Promise<void>((r) => smtp.close(() => r())); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een nieuw adres neemt alleen mail aan van binnen de cloud, en komt in één gedeeld postvak", async () => {
  assert.deepEqual(postVan(groep), { hoe: "samen", van: "binnen" });
  assert.equal(await vraag("verkoop@bedrijf.test"), 550); assert.equal(await vraag("verkoop+x@bedrijf.test"), 550); assert.equal(await vraag("anna@bedrijf.test"), 250);
  assert.deepEqual(await stuur("cato", "verkoop@bedrijf.test", "Vraag 1"), { cato: "sent", groep: "inbox" }); assert.deepEqual(await vakken(wie.bram.token), ["Verkoop"]);
});

test("ieder lid een eigen kopie; wie hem stuurt heeft hem bij Verzonden", async () => {
  ok(await zet({ post: { hoe: "ieder" } }, wie.anna.token)); assert.deepEqual(postVan(groep), { hoe: "ieder", van: "binnen" });
  assert.deepEqual(await stuur("cato", "verkoop@bedrijf.test", "Vraag 2"), { anna: "inbox", bram: "inbox", cato: "sent" });
  assert.deepEqual(await stuur("anna", "verkoop@bedrijf.test", "Vraag 3"), { anna: "sent", bram: "inbox" });
  // Zit er verder niemand in, dan raakt de mail niet weg.
  assert.deepEqual([bijWie(groep, wie.anna.id), bijWie(wie.anna.id), bijWie(1)], [[wie.bram.id], [wie.anna.id], [1]]);
  // Wat er al stond, blijft te zien. Is het gedeelde postvak leeg, dan staat het niet in de lijst.
  assert.deepEqual(await vakken(wie.bram.token), ["Verkoop"]); db.prepare("DELETE FROM messages WHERE user_id=?").run(groep); assert.deepEqual(await vakken(wie.bram.token), []);
  assert.ok(!(ok(await call("GET", "/api/postvakken")).boxes as any[]).some((b) => b.id === groep));
});

test("een vol postvak van één lid houdt de mail van de anderen niet tegen, en is er weer ruimte dan komt hij alsnog", async () => {
  setSetting(`storage_limit:${wie.anna.id}`, "1");
  assert.deepEqual(await stuur("cato", "verkoop@bedrijf.test", "Vol"), { bram: "inbox" });
  db.prepare("DELETE FROM settings WHERE key=?").run(`storage_limit:${wie.anna.id}`);
  const [q] = ok(await call("GET", "/api/mail/outbox", undefined, wie.cato.token)); assert.equal(q.status, "retry"); ok(await call("POST", `/api/mail/outbox/${q.id}/retry`, {}, wie.cato.token));
  for (let i = 0; i < 100 && Object.keys(waar("Vol")).length < 3; i++) await new Promise((r) => setTimeout(r, 30));
  assert.deepEqual(waar("Vol"), { anna: "inbox", bram: "inbox", cato: "sent" });
});

test("alleen de groep zelf: een ander hoort dat meteen, en krijgt het adres niet voorgesteld", async () => {
  const voorstel = async (n: string) => ok(await call("GET", "/api/mail/groepen", undefined, wie[n].token));
  assert.deepEqual(await voorstel("cato"), [{ naam: "Verkoop", adressen: ["verkoop@bedrijf.test"], mensen: 2 }]);
  ok(await zet({ post: { van: "leden" } }, wie.anna.token)); assert.deepEqual(await voorstel("cato"), []); assert.equal((await voorstel("bram")).length, 1);
  assert.match(ok(await call("POST", "/api/mail/send", { to: ["anna@bedrijf.test", "Verkoop@bedrijf.test"], subject: "Mag niet", text: "x" }, wie.cato.token), 403).error, /Alleen wie in de groep zit/); assert.deepEqual(waar("Mag niet"), {});
  assert.deepEqual(await stuur("bram", "verkoop@bedrijf.test", "Mag wel"), { anna: "inbox", bram: "sent" }); assert.equal(await vraag("verkoop@bedrijf.test"), 550);
});

test("alleen de eigenaar zet het open voor buiten; dan krijgt ook daarvan ieder lid een kopie", async () => {
  ok(await zet({ post: { van: "iedereen" } }, wie.anna.token), 403); ok(await zet({ post: { van: "iedereen" } }, wie.bram.token), 403); ok(await zet({ post: { van: "wereld" } }), 400);
  ok(await zet({ post: { van: "iedereen" } })); assert.equal(await vraag("verkoop@bedrijf.test"), 250);
  await buiten("verkoop@bedrijf.test"); assert.deepEqual(waar("Van buiten"), { anna: "inbox", bram: "inbox" });
  // Wat al openstaat, mag een beheerder verder regelen en ook dichtzetten.
  ok(await zet({ post: { van: "iedereen", hoe: "samen" } }, wie.anna.token)); ok(await zet({ post: { van: "binnen" } }, wie.anna.token)); assert.equal(await vraag("verkoop@bedrijf.test"), 550);
  const log = ok(await call("GET", "/api/logboek?aantal=200")).regels.filter((r: any) => r.soort === "groep-post"); assert.deepEqual([...new Set(log.map((r: any) => r.detail))].sort(), ["binnen", "iedereen", "leden"]);
});

test("een groep van vroeger blijft werken zoals hij werkte, tot iemand kiest", async () => {
  db.prepare("DELETE FROM groep_post WHERE user_id=?").run(groep); assert.deepEqual(postVan(groep), { hoe: "samen", van: "iedereen" }); assert.equal(await vraag("verkoop@bedrijf.test"), 250);
  assert.deepEqual(ok(await call("GET", "/api/groepen", undefined, wie.bram.token)).groepen[0].post, { hoe: "samen", van: "iedereen", mailen: true });
});

test("zonder adres valt er niets te regelen, en oudere servers moeten eerst mee", async () => {
  const r = ok(await call("POST", "/api/groepen", { naam: "Los", leden: [{ id: 1 }] })), los = r.groepen.find((g: any) => g.naam === "Los"); assert.equal(los.post, null);
  ok(await call("PATCH", `/api/groepen/${los.id}`, { post: { hoe: "ieder" } }), 400);
  const was = runtime.featureMissing; runtime.featureMissing = (f) => f === "groepspost-v1";
  try { ok(await call("PATCH", `/api/groepen/${los.id}`, { adres: "los" }), 409); ok(await zet({ post: { hoe: "ieder" } }), 409); ok(await zet({ naam: "Verkoop" })); } finally { runtime.featureMissing = was; }
  ok(await call("PATCH", `/api/groepen/${los.id}`, { adres: "los", post: { hoe: "ieder", van: "leden" } })); assert.deepEqual(postVan(los.id), { hoe: "ieder", van: "leden" });
  ok(await call("DELETE", `/api/groepen/${los.id}`, { confirm: "Los" })); assert.equal(db.prepare("SELECT COUNT(*) FROM groep_post WHERE user_id=?").pluck().get(los.id), 0);
});
