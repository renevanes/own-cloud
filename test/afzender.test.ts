import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { dkimSign } from "mailauth";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-afzender-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "family.test";
process.env.MAIL_FROM = "owner@family.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { setSenderResolver } = await import("../src/mail/afzender.js");

// Nagebootste DNS: alleen deze TXT-records bestaan.
const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const dkimTxt = `v=DKIM1; k=rsa; p=${publicKey.export({ type: "spki", format: "der" }).toString("base64")}`;
const txt: Record<string, string> = {
  "strict.test": "v=spf1 ip4:203.0.113.10 -all",
  "_dmarc.strict.test": "v=DMARC1; p=reject",
  "sel._domainkey.strict.test": dkimTxt,
  "relaxed.test": "v=spf1 ip4:203.0.113.10 -all",
  "_dmarc.relaxed.test": "v=DMARC1; p=none",
  "nodmarc.test": "v=spf1 ip4:203.0.113.10 -all",
};
let dnsDown = false;
setSenderResolver(async (name: string, rr: string) => {
  if (dnsDown) throw Object.assign(new Error("timeout"), { code: "ETIMEOUT" });
  const value = rr === "TXT" ? txt[name.toLowerCase()] : undefined;
  if (value === undefined) throw Object.assign(new Error("not found"), { code: "ENOTFOUND" });
  return [[value]];
});

let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const call = (method: string, url: string, payload?: unknown) => app.inject({ method: method as any, url, payload: payload as any, headers: { authorization: `Bearer ${owner}` } });
const ok = (r: any) => { assert.equal(r.statusCode, 200, r.body); return r.json(); };
const folder = (id: number) => db.prepare("SELECT folder FROM messages WHERE id=?").pluck().get(id);
let n = 0;
const message = (from: string, extra = "") => Buffer.from(`${extra}From: ${from}\r\nTo: owner@family.test\r\nSubject: test ${++n}\r\nMessage-ID: <afz-${n}@x.test>\r\nDate: Thu, 01 Jan 2026 12:00:00 +0000\r\n\r\nHallo ${n}\r\n`);
const deliver = async (raw: Buffer, ip: string, sender: string) => (await deliverInbound(withEnvelope(raw, ["owner@family.test"]), { ip, helo: "mail.example", sender, recipients: ["owner@family.test"] }))[0];

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { setSenderResolver(); runtime.enabled = false; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("vervalste afzender van een domein met DMARC reject gaat naar Spam, met uitleg bij het bericht", async () => {
  const id = await deliver(message("bank@strict.test"), "198.51.100.7", "bank@strict.test");
  assert.equal(folder(id), "spam");
  const details = JSON.parse(ok(await call("GET", `/api/mail/messages/${id}`)).security.details);
  assert.ok(details.some((d: string) => d.startsWith("Afzender niet bevestigd: strict.test")), details.join(" | "));
});

test("echte mail (DKIM klopt, ook vanaf een andere server) komt in de inbox", async () => {
  const raw = message("bank@strict.test");
  const signed = await dkimSign(raw, { signatureData: [{ signingDomain: "strict.test", selector: "sel", privateKey: privateKey.export({ type: "pkcs8", format: "pem" }) as string }] });
  const id = await deliver(Buffer.concat([Buffer.from(signed.signatures), raw]), "198.51.100.7", "bounce@other.test");
  assert.equal(folder(id), "inbox");
  const details = JSON.parse(ok(await call("GET", `/api/mail/messages/${id}`)).security.details);
  assert.ok(details.includes("Afzender bevestigd"), details.join(" | "));
});

test("SPF van de juiste server is genoeg; DMARC none en twijfel houden mail in de inbox", async () => {
  assert.equal(folder(await deliver(message("a@strict.test"), "203.0.113.10", "a@strict.test")), "inbox");
  assert.equal(folder(await deliver(message("a@relaxed.test"), "198.51.100.7", "a@relaxed.test")), "inbox");
  assert.equal(folder(await deliver(message("a@unknown.test"), "198.51.100.7", "a@unknown.test")), "inbox");
  // Geen DMARC maar SPF zegt hard nee: Spam.
  assert.equal(folder(await deliver(message("a@nodmarc.test"), "198.51.100.7", "a@nodmarc.test")), "spam");
  // Intern adres (relay in eigen netwerk) en haperende DNS: niet controleren, wel bewaren.
  assert.equal(folder(await deliver(message("bank@strict.test"), "10.0.0.5", "bank@strict.test")), "inbox");
  dnsDown = true;
  try { assert.equal(folder(await deliver(message("bank@strict.test"), "198.51.100.7", "bank@strict.test")), "inbox"); } finally { dnsDown = false; }
});

test("Geen spam onthoudt de afzender; Spam ook; de eigenaar kan de controle uitzetten", async () => {
  const first = await deliver(message("Nieuwsbrief <news@nodmarc.test>"), "198.51.100.7", "news@nodmarc.test");
  assert.equal(folder(first), "spam");
  assert.deepEqual(ok(await call("POST", `/api/mail/messages/${first}/spam`, { spam: false })), { ok: true, folder: "inbox", remembered: "news@nodmarc.test" });
  assert.equal(folder(first), "inbox");
  assert.equal(folder(await deliver(message("Nieuwsbrief <news@nodmarc.test>"), "198.51.100.7", "news@nodmarc.test")), "inbox");
  const rules = ok(await call("GET", "/api/mail/rules"));
  assert.deepEqual(rules.filter((r: any) => r.pattern === "news@nodmarc.test").map((r: any) => r.folder), ["inbox"]);

  const ad = await deliver(message("ads@relaxed.test"), "203.0.113.10", "ads@relaxed.test");
  assert.equal(folder(ad), "inbox");
  ok(await call("POST", `/api/mail/messages/${ad}/spam`, { spam: true }));
  assert.equal(folder(await deliver(message("ads@relaxed.test"), "203.0.113.10", "ads@relaxed.test")), "spam");

  assert.equal(ok(await call("GET", "/api/mail/filter")).senderCheck, true);
  ok(await call("PUT", "/api/mail/filter", { url: "", threshold: 6, senderCheck: false }));
  assert.equal(ok(await call("GET", "/api/mail/filter")).senderCheck, false);
  assert.equal(folder(await deliver(message("bank@strict.test"), "198.51.100.7", "bank@strict.test")), "inbox");
  // Oudere app zonder senderCheck in het verzoek laat de instelling staan.
  ok(await call("PUT", "/api/mail/filter", { url: "", threshold: 6 }));
  assert.equal(ok(await call("GET", "/api/mail/filter")).senderCheck, false);
  assert.equal((await call("POST", "/api/mail/messages/999999/spam", { spam: true })).statusCode, 404);
});
