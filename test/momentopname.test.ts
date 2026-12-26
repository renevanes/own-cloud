/** Eén keer lezen binnen één antwoord (src/momentopname.ts): minder vragen aan de database, en nooit iets ouds. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "momentopname-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { inEenKeer } = await import("../src/momentopname.js");

const soort = Object.getPrototypeOf(db.prepare("SELECT 1")) as Record<string, (...a: unknown[]) => unknown>;
let app: Awaited<ReturnType<typeof buildApp>>, token = "", vragen = 0;
before(async () => {
  for (const naam of ["all", "get", "run"]) { const echt = soort[naam]; soort[naam] = function (this: unknown, ...a: unknown[]) { vragen++; return echt.apply(this, a); }; }
  setPassword("lang-genoeg-wachtwoord"); app = await buildApp(); await app.ready(); token = createToken();
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const vraag = async (method: "GET" | "POST" | "PUT", url: string, payload?: object) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, `${method} ${url}: ${r.body}`); return r.json(); };
const tel = async (url: string) => { await vraag("GET", url); vragen = 0; await vraag("GET", url); return vragen; };

test("binnen één antwoord wordt een instelling één keer gelezen, daarna weer vers", () => {
  setSetting("proef", "een");
  inEenKeer(() => {
    vragen = 0; for (let i = 0; i < 5; i++) assert.equal(getSetting("proef"), "een");
    assert.equal(vragen, 1);
    setSetting("proef", "twee"); assert.equal(getSetting("proef"), "twee", "wat je zelf wijzigt zie je meteen");
  });
  // Buiten setSetting om, zoals wat van een andere server binnenkomt.
  db.prepare("UPDATE settings SET value = 'drie' WHERE key = 'proef'").run();
  assert.equal(getSetting("proef"), "drie");
});
test("na een fout of een await blijft er niets hangen", async () => {
  assert.throws(() => inEenKeer(() => { getSetting("proef"); throw new Error("mis"); }), /mis/);
  await inEenKeer(async () => { getSetting("proef"); await null; db.prepare("UPDATE settings SET value = 'vier' WHERE key = 'proef'").run(); assert.equal(getSetting("proef"), "vier"); });
});
test("schermen die altijd opengaan stellen weinig vragen, ook met veel onderdelen of klanten", async () => {
  assert.ok(await tel("/api/me") < 120, `/api/me: ${vragen} vragen`);
  assert.ok(await tel("/api/uitbreidingen") < 120, `/api/uitbreidingen: ${vragen} vragen`);
  await vraag("PUT", "/api/gebruik", { soort: "zelfstandige" });
  const eerst = await tel("/api/klanten");
  for (let i = 0; i < 30; i++) await vraag("POST", "/api/klanten", { naam: `Klant ${i}` });
  assert.ok(await tel("/api/klanten") <= eerst + 10, `/api/klanten: ${eerst} vragen zonder klanten, ${vragen} met dertig`);
});
