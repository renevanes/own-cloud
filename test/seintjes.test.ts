import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-seintjes-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "sein.test"; process.env.MAIL_FROM = "owner@sein.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { maakSleutel, trekIn } = await import("../src/platform/sleutels.js");
const { seintjesRonde } = await import("../src/platform/seintjes.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, basis = "", antwoord = 200, kop: Record<string, string> = {}, onderweg: (() => void) | null = null;
const post: { id: string; type: string; data: any; geldig: (geheim: string) => boolean }[] = [];
const nep = http.createServer((req, res) => {
  let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => {
    const h = req.headers as Record<string, string>, j = JSON.parse(body);
    post.push({ id: h["webhook-id"], ...j, geldig: (geheim) => h["webhook-signature"] === `v1,${crypto.createHmac("sha256", Buffer.from(geheim.slice(6), "base64")).update(`${h["webhook-id"]}.${h["webhook-timestamp"]}.${body}`).digest("base64")}` });
    onderweg?.(); onderweg = null; res.writeHead(antwoord, kop).end("ok");
  });
});
const call = async (method: string, url: string, payload?: unknown, code = 200, t = token) => { const r = await app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } }); assert.equal(r.statusCode, code, `${method} ${url}: ${r.body}`); return r.body ? r.json() : null; };
const wat = () => post.splice(0).map((p) => `${p.type}:${p.data.id ?? ""}`);
const ronde = async (nu?: number) => { await seintjesRonde(nu); return wat(); };
const MIN = 60_000, UUR = 60 * MIN;

before(async () => {
  await new Promise<void>((r) => nep.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(nep.address() as AddressInfo).port}`; lokaalVoorTests(true);
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
});
after(async () => { lokaalVoorTests(false); await app.close(); nep.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een adres dat het proefseintje weigert wordt niet bewaard; daarna komt elke wijziging ondertekend aan", async () => {
  const nieuw = { naam: "Kassa", adres: `${basis}/haak`, soorten: ["task.created", "task.updated", "task.completed", "task.deleted", "message.received"] };
  antwoord = 500; assert.match((await call("POST", "/api/seintjes", nieuw, 400)).error, /antwoord 500/); antwoord = 200;
  assert.deepEqual((await call("GET", "/api/seintjes")).seintjes, []); post.length = 0;
  const s = await call("POST", "/api/seintjes", nieuw); assert.match(s.geheim, /^whsec_/); assert.deepEqual(wat(), ["ping:"]);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM seintjes").all()).includes(s.geheim)); assert.ok(!JSON.stringify(await call("GET", "/api/seintjes")).includes("whsec_"));

  const t = await call("POST", "/api/taken", { titel: "Geheime titel" });
  await seintjesRonde(); assert.equal(post.length, 1); assert.ok(post[0].geldig(s.geheim)); assert.ok(!JSON.stringify(post).includes("Geheime")); assert.deepEqual(wat(), [`task.created:${t.id}`]);
  await call("PATCH", `/api/taken/${t.id}`, { titel: "a" }); await call("PATCH", `/api/taken/${t.id}`, { titel: "b" }); assert.deepEqual(await ronde(), [`task.updated:${t.id}`], "twee wijzigingen achter elkaar zijn één seintje");
  await call("PATCH", `/api/taken/${t.id}`, { titel: "b" }); assert.deepEqual(await ronde(), [], "niets veranderd");
  await call("POST", `/api/taken/${t.id}/klaar`, { klaar: true }); assert.deepEqual(await ronde(), [`task.completed:${t.id}`]);
  await call("DELETE", `/api/taken/${t.id}`); assert.deepEqual(await ronde(), [`task.deleted:${t.id}`]);
  db.prepare("DELETE FROM tasks WHERE id = ?").run(t.id); assert.deepEqual(await ronde(), [], "uit de prullenbak wissen is niet nog eens verwijderen");

  await call("POST", "/api/notities", { titel: "Niet gevraagd" }); assert.deepEqual(await ronde(), []);
  const mail = (id: number, date: number, folder = "inbox") => db.prepare("INSERT INTO messages (id,user_id,folder,subject,body_text,date,is_read) VALUES (?,1,?,'x','x',?,0)").run(id, folder, date);
  mail(1, Date.now() - 48 * UUR); mail(2, Date.now()); mail(3, Date.now(), "spam"); assert.deepEqual(await ronde(), ["message.received:2"], "oude mail en spam niet");
  assert.throws(() => db.transaction(() => { db.prepare("UPDATE messages SET subject = 'y'").run(); mail(4, Date.now()); throw new Error("mis"); })()); assert.deepEqual(await ronde(), [], "wat niet doorging geeft geen seintje");

  onderweg = () => { db.prepare("UPDATE tasks SET title = 'onderweg' WHERE id = ?").run(t2.id); };
  const t2 = await call("POST", "/api/taken", { titel: "x" }); db.prepare("UPDATE tasks SET title = 'y' WHERE id = ?").run(t2.id);
  await seintjesRonde(); assert.equal(post.filter((p) => p.type === "task.updated").length, 1); wat();
  onderweg = () => { db.prepare("UPDATE tasks SET title = 'nog eens' WHERE id = ?").run(t2.id); };
  db.prepare("UPDATE tasks SET title = 'z' WHERE id = ?").run(t2.id); await ronde(); assert.deepEqual(await ronde(), [`task.updated:${t2.id}`], "een wijziging tijdens het versturen gaat niet verloren");
});

test("geen antwoord: later opnieuw met hetzelfde nummer, en na dagen stopt het met een bericht", async () => {
  antwoord = 503; kop = { "retry-after": "600" }; const nu = Date.now();
  await call("POST", "/api/taken", { titel: "Een" }); await call("POST", "/api/taken", { titel: "Twee" });
  await seintjesRonde(nu); assert.equal(post.length, 1, "de rest wacht tot dit adres weer antwoordt"); const eerste = post[0].id; wat();
  assert.equal((await call("GET", "/api/seintjes")).seintjes[0].fout, "Antwoord 503"); kop = {};
  antwoord = 200; await seintjesRonde(nu + 9 * MIN); assert.ok(!post.some((p) => p.id === eerste), "wacht zolang als gevraagd"); wat();
  await seintjesRonde(nu + 11 * MIN); assert.ok(post.some((p) => p.id === eerste)); wat(); assert.equal((await call("GET", "/api/seintjes")).seintjes[0].fout, null);

  antwoord = 500; await call("POST", "/api/taken", { titel: "Drie" });
  for (let u = 0; u < 90; u++) await seintjesRonde(nu + 12 * MIN + u * UUR);
  assert.ok(post.length > 5 && post.length < 15, String(post.length)); wat();
  const s = (await call("GET", "/api/seintjes")).seintjes[0]; assert.equal(s.aan, false); assert.equal(s.wacht, 0);
  assert.equal(db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort = 'cloud.seintje'").pluck().get(), 1);
  await call("PATCH", `/api/seintjes/${s.id}`, { aan: true }, 400); antwoord = 200; assert.equal((await call("PATCH", `/api/seintjes/${s.id}`, { aan: true })).aan, true); wat();
  antwoord = 410; await call("POST", "/api/taken", { titel: "Vier" }); await ronde(); assert.equal((await call("GET", "/api/seintjes")).seintjes[0].aan, false); antwoord = 200;
  await call("DELETE", `/api/seintjes/${s.id}`); assert.equal(db.prepare("SELECT COUNT(*) FROM seintjes_rij").pluck().get(), 0);
});

test("een programma meldt zich zelf aan, alleen voor wat het mag zien, en stopt met zijn sleutel", async () => {
  const k = maakSleutel(1, "Kassa", ["contacts:read", "webhooks:write"], null), v1 = (m: string, u: string, b?: unknown, c?: number) => call(m, `/api/v1${u}`, b, c, k.token);
  await v1("POST", "/webhooks", { url: `${basis}/h`, events: ["task.created"] }, 403); await v1("POST", "/webhooks", { url: `${basis}/h`, events: ["x.y"] }, 400); await v1("POST", "/webhooks", { url: "https://10.0.0.1/", events: ["contact.created"] }, 400);
  const h = await v1("POST", "/webhooks", { url: `${basis}/h`, events: ["contact.created"] }, 201); assert.match(h.secret, /^whsec_/); wat();
  assert.equal((await v1("GET", "/webhooks")).items[0].id, h.id);
  const { id } = await call("POST", "/api/contacts", { name: "Anna" }); assert.deepEqual(await ronde(), [`contact.created:${id}`]);
  const ander = maakSleutel(1, "Ander", ["webhooks:write"], null); await call("DELETE", `/api/v1/webhooks/${h.id}`, undefined, 404, ander.token);
  trekIn(1, k.id); await call("POST", "/api/contacts", { name: "Bram" }); assert.deepEqual(await ronde(), []); assert.equal(db.prepare("SELECT COUNT(*) FROM seintjes").pluck().get(), 0);
});

test("uren en klanten geven ook een seintje", async () => {
  await call("PUT", "/api/gebruik", { soort: "zelfstandige" }); const s = await call("POST", "/api/seintjes", { naam: "Boekhouding", adres: `${basis}/haak`, soorten: ["client.created", "time_entry.created", "time_entry.updated", "time_entry.deleted"] }); wat();
  const k = await call("POST", "/api/klanten", { naam: "Bakker" }), u = await call("POST", "/api/uren", { dag: "2027-03-01", minuten: 60, klant: k.id }); assert.deepEqual((await ronde()).sort(), [`client.created:${k.id}`, `time_entry.created:${u.id}`]);
  await call("PATCH", `/api/uren/${u.id}`, { minuten: 90 }); assert.deepEqual(await ronde(), [`time_entry.updated:${u.id}`]); await call("DELETE", `/api/uren/${u.id}`); assert.deepEqual(await ronde(), [`time_entry.deleted:${u.id}`]);
  await call("DELETE", `/api/seintjes/${s.id ?? (await call("GET", "/api/seintjes")).seintjes[0].id}`);
});
