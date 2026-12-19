import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-passkeys-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");

const HOST = "cloud.family.test", ORIGIN = `https://${HOST}`;
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown, token: string | null = owner, host = HOST) =>
  app.inject({ method: method as any, url, payload: payload as any, headers: { host, ...(token ? { authorization: `Bearer ${token}` } : {}) } });
const b64u = (b: Buffer) => b.toString("base64url");

/** Een nagebootste authenticator (zoals de vingerafdruk van een telefoon) met een P-256-sleutel. */
function authenticator(rp = HOST) {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
  const credId = crypto.randomBytes(16);
  let counter = 0;
  const authData = (flags: number, attested = false) => {
    const head = Buffer.alloc(37);
    crypto.createHash("sha256").update(rp).digest().copy(head, 0);
    head[32] = flags; head.writeUInt32BE(++counter, 33);
    if (!attested) return head;
    const len = Buffer.alloc(2); len.writeUInt16BE(credId.length);
    return Buffer.concat([head, Buffer.alloc(16), len, credId, Buffer.from([0xa0])]);
  };
  return {
    id: b64u(credId),
    create(challenge: string, origin = ORIGIN) {
      const clientData = Buffer.from(JSON.stringify({ type: "webauthn.create", challenge, origin }));
      return { challenge, id: b64u(credId), clientDataJSON: b64u(clientData), authenticatorData: b64u(authData(0x45, true)),
        publicKey: b64u(publicKey.export({ type: "spki", format: "der" })), alg: -7, label: "Testtelefoon" };
    },
    get(challenge: string, opts: { flags?: number; origin?: string; resetCounter?: boolean } = {}) {
      if (opts.resetCounter) counter = 0;
      const clientData = Buffer.from(JSON.stringify({ type: "webauthn.get", challenge, origin: opts.origin ?? ORIGIN }));
      const data = authData(opts.flags ?? 0x05);
      const signature = crypto.sign("sha256", Buffer.concat([data, crypto.createHash("sha256").update(clientData).digest()]), privateKey);
      return { challenge, id: b64u(credId), clientDataJSON: b64u(clientData), authenticatorData: b64u(data), signature: b64u(signature), userHandle: b64u(Buffer.from("1")) };
    },
  };
}

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const loginOptions = async () => (await call("POST", "/api/login/passkey/options", {}, null)).json();

test("passkey toevoegen vraagt je wachtwoord, daarna inloggen zonder wachtwoord", async () => {
  const phone = authenticator();
  assert.equal((await call("POST", "/api/security/passkeys/options", { password: "fout-wachtwoord" })).statusCode, 400);
  const opts = (await call("POST", "/api/security/passkeys/options", { password: "long-test-password" })).json();
  assert.equal(opts.rp.id, HOST); assert.equal(opts.authenticatorSelection.userVerification, "required");
  const added = await call("POST", "/api/security/passkeys", phone.create(opts.challenge));
  assert.equal(added.statusCode, 200, added.body);
  assert.equal(added.json().passkeys[0].label, "Testtelefoon");
  // Dezelfde vraag mag maar één keer gebruikt worden.
  assert.equal((await call("POST", "/api/security/passkeys", phone.create(opts.challenge))).statusCode, 400);

  const login = await call("POST", "/api/login/passkey", phone.get((await loginOptions()).challenge), null);
  assert.equal(login.statusCode, 200, login.body);
  const token = login.json().token;
  assert.equal((await call("GET", "/api/me", undefined, token)).statusCode, 200);
  assert.ok(login.headers["set-cookie"]);
});

test("verkeerd adres, zonder verificatie, gekopieerde teller of onbekende passkey: niet inloggen", async () => {
  const phone = authenticator();
  const opts = (await call("POST", "/api/security/passkeys/options", { password: "long-test-password" })).json();
  assert.equal((await call("POST", "/api/security/passkeys", phone.create(opts.challenge))).statusCode, 200);

  assert.equal((await call("POST", "/api/login/passkey", phone.get((await loginOptions()).challenge, { origin: "https://evil.test" }), null)).statusCode, 400);
  assert.equal((await call("POST", "/api/login/passkey", phone.get((await loginOptions()).challenge, { flags: 0x01 }), null)).statusCode, 400);
  const challenge = (await loginOptions()).challenge;
  assert.equal((await call("POST", "/api/login/passkey", phone.get(challenge), null)).statusCode, 200);
  assert.equal((await call("POST", "/api/login/passkey", phone.get(challenge), null)).statusCode, 400, "vraag hergebruikt");
  assert.equal((await call("POST", "/api/login/passkey", phone.get((await loginOptions()).challenge, { resetCounter: true }), null)).statusCode, 401, "teller terug");

  const stranger = authenticator();
  assert.equal((await call("POST", "/api/login/passkey", stranger.get((await loginOptions()).challenge), null)).statusCode, 401);
  // Op een ander adres van dezelfde cloud hoort de passkey niet.
  const other = authenticator("other.test");
  const o2 = (await call("POST", "/api/security/passkeys/options", { password: "long-test-password" }, owner, "other.test")).json();
  assert.equal((await call("POST", "/api/security/passkeys", other.create(o2.challenge, "https://other.test"))).statusCode, 400, "vraag voor ander adres");
});

test("passkeys bekijken en verwijderen; verwijderd = niet meer inloggen", async () => {
  const phone = authenticator();
  const opts = (await call("POST", "/api/security/passkeys/options", { password: "long-test-password" })).json();
  assert.equal((await call("POST", "/api/security/passkeys", phone.create(opts.challenge))).statusCode, 200);
  const all = (await call("GET", "/api/security/passkeys")).json();
  assert.ok(all.passkeys.some((p: any) => p.id === phone.id)); assert.equal(all.blocked, null);
  assert.equal((await call("DELETE", `/api/security/passkeys/${phone.id}`)).statusCode, 200);
  assert.equal((await call("DELETE", `/api/security/passkeys/${phone.id}`)).statusCode, 404);
  assert.equal((await call("POST", "/api/login/passkey", phone.get((await loginOptions()).challenge), null)).statusCode, 401);
  assert.equal((await call("GET", "/api/security/passkeys", undefined, null)).statusCode, 401);
});
