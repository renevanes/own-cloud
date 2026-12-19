import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-push-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { allowPrivatePushForTests } = await import("../src/push.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner: string, server: http.Server, base: string;
const received: { headers: http.IncomingHttpHeaders; body: Buffer; url: string }[] = [];
let status = 201;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${owner}` } });

// De telefoon: P-256-sleutel en een geheim van 16 bytes (zoals de app ze maakt).
const phone = crypto.createECDH("prime256v1"); const phonePublic = phone.generateKeys(); const phoneAuth = crypto.randomBytes(16);

/** RFC 8291 ontsleutelen zoals de telefoon het zou doen. */
function decrypt(body: Buffer): string {
  const salt = body.subarray(0, 16), idlen = body[20], asPublic = body.subarray(21, 21 + idlen), data = body.subarray(21 + idlen);
  const shared = phone.computeSecret(asPublic);
  const ikm = Buffer.from(crypto.hkdfSync("sha256", shared, phoneAuth, Buffer.concat([Buffer.from("WebPush: info\0"), phonePublic, asPublic]), 32));
  const cek = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16));
  const nonce = Buffer.from(crypto.hkdfSync("sha256", ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
  const d = crypto.createDecipheriv("aes-128-gcm", cek, nonce); d.setAuthTag(data.subarray(data.length - 16));
  const plain = Buffer.concat([d.update(data.subarray(0, data.length - 16)), d.final()]);
  assert.equal(plain[plain.length - 1], 2, "laatste record eindigt met 0x02");
  return plain.subarray(0, plain.length - 1).toString();
}

function checkVapid(header: string, endpoint: string, key: string) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(header); assert.ok(m, header);
  assert.equal(m![2], key);
  const [h, b, s] = m![1].split(".");
  assert.equal(JSON.parse(Buffer.from(b, "base64url").toString()).aud, new URL(endpoint).origin);
  const raw = Buffer.from(key, "base64url");
  const pub = crypto.createPublicKey({ key: { kty: "EC", crv: "P-256", x: b64(raw.subarray(1, 33)), y: b64(raw.subarray(33)) }, format: "jwk" });
  assert.ok(crypto.verify("sha256", Buffer.from(`${h}.${b}`), { key: pub, dsaEncoding: "ieee-p1363" }, Buffer.from(s, "base64url")), "VAPID-handtekening klopt");
}
const b64 = (x: Buffer) => x.toString("base64url");
const waitFor = async (n: number) => { for (let i = 0; i < 100 && received.length < n; i++) await new Promise((r) => setTimeout(r, 20)); assert.equal(received.length, n); };
let n = 0;
const mail = () => deliverInbound(withEnvelope(Buffer.from(`From: a@outside.test\r\nTo: owner@family.test\r\nSubject: Geheim onderwerp ${++n}\r\nMessage-ID: <push-${n}@x>\r\n\r\nhoi`), ["owner@family.test"]));

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); owner = createToken();
  server = http.createServer((req, res) => { const chunks: Buffer[] = []; req.on("data", (c) => chunks.push(c)); req.on("end", () => { received.push({ headers: req.headers, body: Buffer.concat(chunks), url: req.url! }); res.writeHead(status); res.end(); }); });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${(server.address() as any).port}`;
});
after(async () => { allowPrivatePushForTests(false); runtime.enabled = false; await app.close(); server.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("pushadressen in het eigen netwerk of zonder https worden geweigerd", async () => {
  const keys = { p256dh: b64(phonePublic), auth: b64(phoneAuth) };
  assert.equal((await call("POST", "/api/push/subscriptions", { endpoint: `${base}/up`, ...keys })).statusCode, 400);
  assert.equal((await call("POST", "/api/push/subscriptions", { endpoint: "https://push.example/up", p256dh: b64(Buffer.alloc(65, 4)), auth: keys.auth })).statusCode, 400);
  // https maar naar een adres in het eigen netwerk: wel bewaard, maar versturen gaat niet (geen verbinding).
  const r = await call("POST", "/api/push/subscriptions", { endpoint: "https://127.0.0.1:1/up", ...keys, label: "Lokaal" });
  assert.equal(r.statusCode, 200, r.body);
  assert.deepEqual((await call("POST", "/api/push/test")).json(), { ok: false, sent: 0, total: 1 });
  assert.equal(received.length, 0);
  assert.equal((await call("DELETE", `/api/push/subscriptions/${r.json().id}`)).statusCode, 200);
});

test("nieuwe mail geeft een versleutelde melding zonder inhoud, met VAPID; verlopen adres wordt vergeten", async () => {
  allowPrivatePushForTests(true);
  const endpoint = `${base}/up/abc123`;
  const r = await call("POST", "/api/push/subscriptions", { endpoint, p256dh: b64(phonePublic), auth: b64(phoneAuth), label: "Rene's telefoon" });
  assert.equal(r.statusCode, 200, r.body);
  const key = r.json().vapidPublicKey;
  assert.equal((await call("GET", "/api/push")).json().devices[0].label, "Rene's telefoon");

  await mail(); await waitFor(1);
  const got = received[0];
  assert.equal(got.url, "/up/abc123"); assert.equal(got.headers["content-encoding"], "aes128gcm"); assert.equal(got.headers.ttl, "3600");
  checkVapid(String(got.headers.authorization), endpoint, key);
  assert.deepEqual(JSON.parse(decrypt(got.body)), { type: "mail" });
  assert.ok(!got.body.toString("latin1").includes("Geheim"), "onderwerp gaat niet mee");

  // Binnen 20 seconden nog een mail: geen tweede melding (telefoon haalt toch alles op).
  await mail(); await new Promise((r) => setTimeout(r, 150)); assert.equal(received.length, 1);

  assert.equal((await call("POST", "/api/push/test")).json().sent, 1); await waitFor(2);
  assert.deepEqual(JSON.parse(decrypt(received[1].body)), { type: "test" });

  status = 410;
  assert.equal((await call("POST", "/api/push/test")).json().sent, 0);
  assert.equal((await call("GET", "/api/push")).json().devices.length, 0, "verlopen adres vergeten");
});
