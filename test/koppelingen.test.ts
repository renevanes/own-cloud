import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-koppel-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "koppel.test"; process.env.MAIL_FROM = "owner@koppel.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deleteUserData } = await import("../src/users.js");
const { lokaalVoorTests } = await import("../src/veiligophalen.js");
const { koppeling, koppelingenVan, vergaderlink } = await import("../src/koppelingen/index.js"), { registreerKoppeling, fout } = await import("../src/koppelingen/basis.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string, bram: string, basis = "", geldig = "goed-geheim";
const gezien: { url: string; auth?: string; body: string }[] = [];
const nep = http.createServer((req, res) => {
  let body = ""; req.on("data", (d) => { body += d; }); req.on("end", () => {
    gezien.push({ url: req.url!, auth: req.headers.authorization, body });
    if (req.url === "/jitsi/") return res.end("<title>Jitsi Meet</title>");
    if (req.url === "/weg") return res.writeHead(302, { location: "/elders" }).end();
    if (req.headers.authorization !== `Bearer ${geldig}`) return res.writeHead(401).end("{}");
    res.setHeader("content-type", "application/json"); res.end(JSON.stringify({ naam: "Mijn administratie" }));
  });
});
const call = (method: string, url: string, payload?: unknown, t = token) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${t}` } });
const ok = (r: any, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };

before(async () => {
  await new Promise<void>((r) => nep.listen(0, "127.0.0.1", r)); basis = `http://127.0.0.1:${(nep.address() as AddressInfo).port}`; lokaalVoorTests(true);
  registreerKoppeling({ id: "proefboek", soort: "boekhouden", naam: "Proefboek", uitleg: "Voor de test.", hosts: ["127.0.0.1"], velden: [{ id: "sleutel", naam: "Sleutel", geheim: true }, { id: "code", naam: "Code", optioneel: true }],
    kop: (v) => ({ Authorization: `Bearer ${v.sleutel}` }),
    async test(k) { const r = await k.haal(`${basis}/ik`); if (!r.ok) throw fout("Deze sleutel klopt niet"); return r.json<{ naam: string }>().naam; } });
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  db.prepare("INSERT INTO users (id,localpart,name,password_hash,status,created,updated) VALUES (2,'bram','Bram','x','active',0,0)").run(); bram = createToken({ id: 2, sessionGen: 0 } as never);
});
after(async () => { lokaalVoorTests(false); await app.close(); nep.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een foute sleutel wordt niet bewaard, een goede versleuteld en nooit teruggegeven", async () => {
  assert.match(ok(await call("POST", "/api/koppelingen", { dienst: "proefboek", velden: { sleutel: "fout" } }), 400).error, /klopt niet/);
  assert.match(ok(await call("POST", "/api/koppelingen", { dienst: "proefboek", velden: {} }), 400).error, /alle velden/);
  ok(await call("POST", "/api/koppelingen", { dienst: "bestaatniet", velden: {} }), 404);
  assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen").pluck().get(), 0);
  const k = ok(await call("POST", "/api/koppelingen", { dienst: "proefboek", velden: { sleutel: geldig, code: "7" } }));
  assert.equal(k.naam, "Mijn administratie"); assert.deepEqual(k.velden, { code: "7" });
  assert.doesNotMatch(JSON.stringify(db.prepare("SELECT * FROM koppelingen").all()) + JSON.stringify(db.prepare("SELECT * FROM api_operations").all()) + (await call("GET", "/api/koppelingen")).body, new RegExp(geldig));
  // Alleen de naam wijzigen: de sleutel blijft staan en wordt niet opnieuw gevraagd.
  assert.equal(ok(await call("PATCH", `/api/koppelingen/${k.id}`, { naam: "Werk", velden: { sleutel: "", code: "" } })).naam, "Werk");
  assert.equal((await koppeling(1, k.id).haal(`${basis}/x`)).ok, true); assert.equal(koppeling(1, k.id).velden.code, "");
});

test("de sleutel gaat alleen naar de dienst zelf, en niet mee met een doorverwijzing", async () => {
  const k = koppelingenVan(1, "boekhouden")[0];
  await assert.rejects(koppeling(1, k.id).haal("https://ergens-anders.nl/"), /mag niet naar/);
  gezien.length = 0; assert.equal((await koppeling(1, k.id).haal(`${basis}/weg`)).status, 302); assert.deepEqual(gezien.map((g) => g.url), ["/weg"]);
  gezien.length = 0; await koppeling(1, k.id).haal(`${basis}/maak`, { json: { a: 1 }, kop: { Authorization: "Bearer ander" } }); assert.deepEqual(gezien, [{ url: "/maak", auth: `Bearer ${geldig}`, body: '{"a":1}' }]);
  assert.throws(() => koppeling(2, k.id), /bestaat niet meer/);
});

test("werkt de sleutel niet meer, dan krijg je één bericht; na een nieuwe sleutel is het weer goed", async () => {
  const k = koppelingenVan(1, "boekhouden")[0], tel = () => db.prepare("SELECT COUNT(*) FROM meldingen WHERE soort='cloud.koppeling'").pluck().get();
  geldig = "nieuw-geheim"; await koppeling(1, k.id).haal(`${basis}/x`); await koppeling(1, k.id).haal(`${basis}/x`);
  assert.equal(tel(), 1); assert.match(ok(await call("GET", "/api/koppelingen")).koppelingen[0].fout, /niet meer aangenomen/);
  assert.match(ok(await call("POST", `/api/koppelingen/${k.id}/test`)).fout, /klopt niet/);
  assert.equal(ok(await call("PATCH", `/api/koppelingen/${k.id}`, { velden: { sleutel: geldig } })).fout, null);
});

test("delen met iedereen kan alleen de eigenaar, en een ander ziet niet wat er is ingevuld", async () => {
  const k = koppelingenVan(1)[0]; ok(await call("PATCH", `/api/koppelingen/${k.id}`, { gedeeld: true, velden: { code: "geheimpje" } }));
  const bij = ok(await call("GET", "/api/koppelingen", undefined, bram)).koppelingen; assert.equal(bij.length, 1); assert.deepEqual(bij[0].velden, { code: "" }); assert.equal(bij[0].vanMij, false);
  assert.equal((await koppeling(2, k.id).haal(`${basis}/x`)).ok, true);
  for (const m of ["PATCH", "DELETE"]) ok(await call(m, `/api/koppelingen/${k.id}`, m === "PATCH" ? { naam: "x" } : undefined, bram), 404);
  ok(await call("POST", "/api/koppelingen", { dienst: "vaste-link", velden: { adres: "https://zoom.us/j/1" }, gedeeld: true }, bram), 403);
});

test("videobellen: een vaste link, of elke keer een kamer die niet te raden is", async () => {
  assert.equal(vergaderlink(2), null); ok(await call("POST", "/api/koppelingen/vergaderlink", {}, bram), 404);
  assert.match(ok(await call("POST", "/api/koppelingen", { dienst: "vaste-link", velden: { adres: "geen adres" } }, bram), 400).error, /webadres|https/);
  assert.match(ok(await call("POST", "/api/koppelingen", { dienst: "jitsi", velden: { server: `${basis}/ik` } }, bram), 400).error, /geen Jitsi/);
  const j = ok(await call("POST", "/api/koppelingen", { dienst: "jitsi", velden: { server: `${basis}/jitsi/` } }, bram)); assert.equal(j.naam, "127.0.0.1");
  const a = ok(await call("POST", "/api/koppelingen/vergaderlink", {}, bram)).link, b = ok(await call("POST", "/api/koppelingen/vergaderlink", {}, bram)).link;
  assert.match(a, /\/jitsi\/[a-z2-9]{5}(-[a-z2-9]{5}){3}$/); assert.notEqual(a, b);
  ok(await call("DELETE", `/api/koppelingen/${j.id}`, undefined, bram)); ok(await call("POST", "/api/koppelingen", { dienst: "vaste-link", velden: { adres: "https://zoom.us/j/1" } }, bram)); assert.equal(vergaderlink(2), "https://zoom.us/j/1");
});

test("vertrekt iemand, dan zijn zijn sleutels weg", () => { deleteUserData(2); assert.equal(db.prepare("SELECT COUNT(*) FROM koppelingen WHERE user_id=2").pluck().get(), 0); });
