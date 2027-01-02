/**
 * De eigen kluis van het technisch beheer: standaard uit, alleen als de eigenaar het apart aanzet, en dan zonder de volle kluis.
 * Zet de eigenaar het uit, of haalt hij de rol weg, dan werkt die kluis niet meer. De volle kluis blijft van de eigenaar.
 */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-techniek-kluis-")), PW = "long-test-password", ZIN = "vier losse woorden hier";
const SLEUTEL = "sleutelvandeaanbieder9f31", MASTER = "a".repeat(64);
Object.assign(process.env, {
  DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "tech.test", MAIL_FROM: "owner@tech.test",
  EIGEN_CONSOLE_LOCAL: "1", EIGEN_VAULT: path.join(tmp, "kluis.json"),
});
const { buildApp } = await import("../src/server.js"), { nepCluster } = await import("./helpers/nepcluster.js"), { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js"), { setClusterService } = await import("../src/cluster/routes.js");
const { base32Decode, totpCode } = await import("../src/security/totp.js");
const { buildConsole } = await import("../src/console/server.js"), { Vault } = await import("../src/console/vault.js");
type AdminConfig = import("../src/console/vault.js").AdminConfig;

const nep = await nepCluster({ proef: { token: SLEUTEL } });
nep.svc.cfg.masterKey = MASTER; nep.svc.cfg.secret = SLEUTEL; nep.svc.cfg.stores = [{ name: "opslag", secretKey: SLEUTEL }];
const app = await buildApp();
let owner = "", sanne = "", sanneId = 0, tim = "", timId = 0, geheim = "", adres = "";
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: token ? { authorization: `Bearer ${token}` } : {} });
const ok = (r: Awaited<ReturnType<typeof call>>, code = 200) => { assert.equal(r.statusCode, code, r.body); return r.json(); };
const add = async (name: string) => { const id = ok(await call("POST", "/api/users", { name, localpart: name.toLowerCase(), password: `${name}-password` })).user.id as number; return [id, ok(await call("POST", "/api/login", { user: name.toLowerCase(), password: `${name}-password` })).token as string] as const; };
const stap = async (token: string, password: string) => {
  const { secret } = ok(await call("POST", "/api/security/mfa/enrol", { password }, token));
  const nieuw = ok(await call("POST", "/api/security/mfa/confirm", { code: totpCode(base32Decode(secret)) }, token)).token as string;
  return { token: nieuw, geheim: secret as string };
};
const HERSTEL = Array.from({ length: 20 }, (_, i) => `herstel-${i}-kluis`);
const codeVan = (token = sanne, password = "Sanne-password") => call("POST", "/api/techniek/kluis-code", { password, code: HERSTEL.shift() }, token);

before(async () => {
  setPassword(PW); owner = createToken();
  [sanneId, sanne] = await add("Sanne"); [timId, tim] = await add("Tim");
  setClusterService(nep.svc);
  adres = await app.listen({ port: 0, host: "127.0.0.1" });
});
after(async () => { setClusterService(null as never); await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("standaard uit: niemand krijgt een eigen kluis, de volle kluis blijft van de eigenaar", async () => {
  const d = ok(await call("GET", "/api/techniek"));
  assert.equal(d.kluis.aan, false); assert.equal(d.kluis.mag, false);
  ok(await call("PUT", "/api/techniek", { wie: sanneId }));
  ({ token: sanne, geheim } = await stap(sanne, "Sanne-password"));
  db.prepare("UPDATE user_mfa SET recovery = ? WHERE user_id = ?").run(JSON.stringify(HERSTEL.map((x) => crypto.createHash("sha256").update(x).digest("hex"))), sanneId);
  assert.equal(ok(await call("GET", "/api/techniek", undefined, sanne)).kluis.mag, false);
  ok(await call("PUT", "/api/techniek/kluis", { aan: true }, sanne), 403);
  ok(await call("PUT", "/api/techniek/kluis", { aan: true }, tim), 403);
  assert.match(ok(await codeVan(), 403).error, /nog niet aangezet/);
  ok(await call("POST", "/api/techniek/kluis-code", { password: "Tim-password" }, tim), 403);
  ok(await call("POST", "/api/security/naar-app", { password: "Sanne-password", code: totpCode(base32Decode(geheim)) }, sanne), 403);
  ok(await call("POST", "/api/login/techniek", { code: "ABCDE-FGHJK" }, ""), 400);
});

test("aan: de kluis kan minder, en stopt als de eigenaar het uitzet of de rol weghaalt", async () => {
  const aan = ok(await call("PUT", "/api/techniek/kluis", { aan: true }));
  assert.equal(aan.kluis.aan, true);
  assert.equal(ok(await call("GET", "/api/techniek", undefined, sanne)).kluis.mag, true);
  ok(await call("POST", "/api/techniek/kluis-code", { password: "fout" }, sanne), 400);
  const gemaakt = ok(await codeVan());
  assert.match(gemaakt.code, /^[A-Z2-9]{5}-[A-Z2-9]{5}$/);
  const wissel = await call("POST", "/api/login/techniek", { code: gemaakt.code }, "");
  assert.equal(wissel.statusCode, 200, wissel.body);
  const c = wissel.json().config as AdminConfig;
  assert.equal(c.masterKey, undefined); assert.equal(c.console.herstel, undefined); assert.equal(c.console.sterk, undefined);
  assert.deepEqual(c.stores, []); assert.ok(!JSON.stringify(c).includes(MASTER));
  assert.equal(c.console.techniek?.wie, sanneId); assert.equal(c.providers.proef?.token, SLEUTEL);
  assert.equal((await call("POST", "/api/login/techniek", { code: gemaakt.code }, "")).statusCode, 400, "een tweede keer niet");
  const stand = { wie: c.console.techniek!.wie, token: c.console.techniek!.token, gen: c.console.techniek!.gen };
  assert.equal((await call("POST", "/api/login/techniek-stand", stand, "")).statusCode, 200);

  const tweede = ok(await codeVan());
  ok(await call("PUT", "/api/techniek/kluis", { aan: false }));
  assert.equal((await call("POST", "/api/login/techniek-stand", stand, "")).statusCode, 403);
  assert.equal((await call("POST", "/api/login/techniek", { code: tweede.code }, "")).statusCode, 400);
  assert.match(ok(await codeVan(), 403).error, /nog niet aangezet/);

  ok(await call("PUT", "/api/techniek/kluis", { aan: true }));
  const derde = ok(await codeVan());
  const opnieuw = (await call("POST", "/api/login/techniek", { code: derde.code }, "")).json().config as AdminConfig;
  ok(await call("DELETE", `/api/techniek/${sanneId}`));
  assert.equal((await call("POST", "/api/login/techniek-stand", { wie: opnieuw.console.techniek!.wie, token: opnieuw.console.techniek!.token, gen: opnieuw.console.techniek!.gen }, "")).statusCode, 403);
  ok(await call("PUT", "/api/techniek", { wie: sanneId }));
});

test("Beheer neemt de beperkte kluis, en de volle routes blijven dicht", async () => {
  const gemaakt = ok(await codeVan());
  const beheer = await buildConsole();
  let cookie = "";
  const doe = async (method: "GET" | "POST", pad: string, payload?: object) => {
    const r = await beheer.inject({ method, url: pad, payload, headers: cookie ? { cookie } : {} }), sc = r.headers["set-cookie"];
    if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
    return { status: r.statusCode, json: (() => { try { return r.json(); } catch { return null; } })(), text: r.body };
  };
  assert.match((await doe("POST", "/api/setup/techniek", { adres, code: gemaakt.code, passphrase: ZIN, useKey: true })).json.error, /wachtwoordzin/);
  const r = await doe("POST", "/api/setup/techniek", { adres, code: gemaakt.code, passphrase: ZIN });
  assert.equal(r.status, 200, r.text);
  const cfg = (await doe("GET", "/api/config")).json;
  assert.equal(cfg.techniek, true); assert.equal(cfg.blad, null);
  assert.equal((await doe("GET", "/api/recovery-sheet")).status, 403);
  assert.equal((await doe("GET", "/api/status")).status, 403);
  assert.equal((await doe("POST", "/api/drill")).status, 403);
  const kluis = (await doe("GET", "/api/techniek-kluis")).json;
  assert.ok(Array.isArray(kluis.servers));
  const v = new Vault(process.env.EIGEN_VAULT!); v.unlock(ZIN);
  assert.equal(v.config!.masterKey, undefined); assert.equal(v.config!.console.herstel, undefined); assert.ok(v.config!.console.techniek?.token);
  await beheer.close();
});
