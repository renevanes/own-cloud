/** Facturen uit de mail naast Kosten, en vaste kosten die daaruit volgen. Alles blijft in deze cloud. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-kostenfacturen-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "facturen.test";
process.env.MAIL_FROM = "owner@facturen.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const k = await import("../src/kosten.js");
const f = await import("../src/kostenfacturen.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string, sanne: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as never, url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: { statusCode: number; body: string; json: () => any }, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const stand = () => ({ providers: [{ id: "upcloud", name: "UpCloud", servers: 13, storage: 5, bytes: 3e9, total: 18, source: "geschat" as const, spent: 4.5, balance: 30 }], total: 18, complete: true, sleeping: false, at: 1 });
const zet = (id: string, ding: number, leverancier: string, datum: string, incl: number, btw: number | null, status = "goed") =>
  db.prepare("INSERT INTO inkoop (id,user_id,soort,ding,naam,status,leverancier,datum,incl,btw,valuta,gemaakt,gewijzigd) VALUES (?,1,'bestand',?,'x.pdf',?,?,?,?,?,'EUR',1,1)").run(id, ding, status, leverancier, datum, incl, btw);

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password" }));
  sanne = ok(await call("POST", "/api/login", { user: "sanne", password: "sanne-password" })).token;
});
beforeEach(() => {
  db.exec("DELETE FROM inkoop; DELETE FROM settings WHERE key LIKE 'cost_%' OR key = 'budget_month'");
  k.kostenBron.stand = async () => stand();
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("een factuur van de aanbieder hoort bij die naam, een andere niet", () => {
  assert.equal(f.hoortBij("UpCloud Ltd", "upcloud", "UpCloud"), true);
  assert.equal(f.hoortBij("Hetzner Online GmbH", "upcloud", "UpCloud"), false);
  assert.equal(f.factuurBedrag(12100, 2100, 1), 100);
  assert.equal(f.factuurBedrag(12100, 2100, 1.21), 121);
});

test("de factuur staat naast de berekening, en een hoger bedrag telt niet mee voor de grens", async () => {
  zet("11111111-1111-4111-8111-111111111111", 1, "UpCloud Ltd", "2026-12-03", 2420, 420);
  const o = ok(await call("GET", "/api/kosten"));
  assert.equal(o.bedrag, 18);
  assert.equal(o.facturen[0].naam, "UpCloud");
  assert.equal(o.facturen[0].bedrag, 20);
  assert.equal(o.facturen[0].gerekend, 18);
  assert.equal(o.facturen[0].meer, true);
  assert.equal(o.onbekend.some((x: { wat: string }) => x.wat.includes("echt betaalde")), false);
  ok(await call("GET", "/api/kosten", undefined, sanne), 200);
  assert.equal(ok(await call("GET", "/api/kosten", undefined, sanne)).facturen, undefined);
});

test("een vaste factuur die geen aanbieder is, wordt voorgesteld en telt pas mee na toevoegen", async () => {
  zet("22222222-2222-4222-8222-222222222221", 2, "Openprovider", "2026-11-01", 1452, 252);
  zet("22222222-2222-4222-8222-222222222222", 3, "Openprovider", "2026-12-01", 1452, 252);
  const o = ok(await call("GET", "/api/kosten"));
  assert.equal(o.voorstellen.length, 1);
  assert.deepEqual([o.voorstellen[0].naam, o.voorstellen[0].bedrag, o.voorstellen[0].per], ["Openprovider", 14.52, "maand"]);
  assert.equal(o.vast, 0);
  ok(await call("PUT", "/api/kosten", { posten: [{ naam: o.voorstellen[0].naam, bedrag: o.voorstellen[0].bedrag, per: o.voorstellen[0].per }] }));
  const na = ok(await call("GET", "/api/kosten"));
  assert.equal(na.voorstellen.length, 0);
  assert.equal(na.vast, 14.52);
});

test("zonder factuur blijft staan dat die nog niet gevonden is, en de console houdt hetzelfde antwoord", async () => {
  const o = ok(await call("GET", "/api/kosten"));
  assert.equal(o.facturen[0].factuur, null);
  assert.equal(o.onbekend.some((x: { doen: string }) => x.doen.includes("factuur")), true);
});
