/** De open lijn: meteen horen dat er iets veranderde, alleen wat van jou is, en dicht zodra je er niet meer in mag. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { openLijn } from "./helpers/lijn.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-lijn-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "lijn.test"; process.env.MAIL_FROM = "owner@lijn.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { aantalLijnen, controleer, stuurAan } = await import("../src/lijn/index.js");
const { nogBezig } = await import("../src/afronden.js");
const { runtime } = await import("../src/cluster/runtime.js");
let app: Awaited<ReturnType<typeof buildApp>>, basis: string, owner: string, sanne: string;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const even = (ms: number) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  ok(await call("POST", "/api/users", { name: "Sanne", localpart: "sanne", password: "sanne-password", invite: false }));
  sanne = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).token;
  basis = await app.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("je hoort binnen een paar tellen wat er bij jou veranderde, en niets van een ander", async () => {
  assert.equal((await fetch(`${basis}/api/lijn`)).status, 401);
  const a = await openLijn(basis, owner), b = await openLijn(basis, sanne), voor = ok(await call("GET", "/api/stand"));
  ok(await call("POST", "/api/taken", { titel: "Melk" }));
  const { stand } = await a.wacht((o) => o.stand, 3_000);
  assert.deepEqual(Object.keys(stand).filter((k) => stand[k] !== voor[k]), ["taken"]);
  assert.deepEqual(stand, ok(await call("GET", "/api/stand")));
  await even(900); assert.equal(b.berichten.length, 0);
  a.dicht(); b.dicht(); await a.klaar; await b.klaar;
});

test("blijft er van alles binnenkomen, dan komt het bericht steeds minder vaak, en het laatste komt altijd aan", async () => {
  const a = await openLijn(basis, owner), begin = Date.now(); let gezien = 0, sinds = begin;
  try {
    // Er komt steeds iets bij, tot het tussen twee berichten 2,5 tel stil is. Tellen hoeveel er in een vaste tijd komen kan niet: op een drukke machine duurt het langer.
    for (let i = 0; Date.now() - sinds < 2_500; i++) {
      assert.ok(Date.now() - begin < 30_000, `het bleef even vaak komen: ${gezien} berichten`);
      ok(await call("POST", "/api/taken", { titel: `Taak ${i}` })); await even(120);
      if (a.berichten.length > gezien) { gezien = a.berichten.length; sinds = Date.now(); }
    }
    assert.ok(gezien >= 2, `${gezien} berichten`);
    const nu = ok(await call("GET", "/api/stand")); await a.wacht((o) => o.stand?.taken === nu.taken, 11_000);
  } finally { a.dicht(); await a.klaar; }
});

test("een onderdeel kan iets sturen naar alles waar iemand de app open heeft", async () => {
  const een = await openLijn(basis, owner), twee = await openLijn(basis, owner), ander = await openLijn(basis, sanne), ik = ok(await call("GET", "/api/me")).user.id;
  assert.equal(aantalLijnen(), 3); assert.equal(nogBezig(), 0); // bij het stoppen wacht niemand op een open lijn
  stuurAan(ik, { proef: "é\n\n1" });
  for (const l of [een, twee]) assert.equal((await l.wacht((o) => o.proef)).proef, "é\n\n1");
  assert.ok(!ander.berichten.some((o) => o.proef));
  for (const l of [een, twee, ander]) { l.dicht(); await l.klaar; }
  for (let i = 0; i < 40 && aantalLijnen(); i++) await even(25);
  assert.equal(aantalLijnen(), 0);
});

test("uitgelogd, of een andere server is de leider: dan gaat de lijn dicht", async () => {
  const token = ok(await app.inject({ method: "POST", url: "/api/login", payload: { user: "sanne", password: "sanne-password" } })).token as string;
  const weg = await openLijn(basis, token), blijft = await openLijn(basis, sanne);
  db.prepare("UPDATE auth_sessions SET revoked = 1 WHERE id = ?").run(token.split(".")[2]); controleer();
  await weg.klaar; assert.equal(aantalLijnen(), 1);
  const leider = runtime.isLeader; runtime.isLeader = () => false;
  try { controleer(); await blijft.klaar; assert.equal((await fetch(`${basis}/api/lijn`, { headers: { authorization: `Bearer ${sanne}` } })).status, 503); } finally { runtime.isLeader = leider; }
});

test("iemand met heel veel vensters open: het oudste gaat dicht", async () => {
  const alle = []; for (let i = 0; i < 21; i++) alle.push(await openLijn(basis, sanne));
  await alle[0].klaar; assert.equal(aantalLijnen(), 20);
  for (const l of alle) l.dicht(); await Promise.all(alle.map((l) => l.klaar));
});

test("stopt de server, dan gaan alle lijnen meteen dicht", async () => {
  const l = await openLijn(basis, owner), begin = Date.now(); await app.close(); await l.klaar; assert.ok(Date.now() - begin < 2_000);
});
