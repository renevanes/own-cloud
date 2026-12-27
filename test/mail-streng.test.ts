/** De strenge stand: mail gaat alleen weg over een versleutelde verbinding met een certificaat dat klopt. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { SMTPServer } from "smtp-server";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mail-streng-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { verstuur, zetMailStreng } = await import("../src/mail/streng.js");
const { db } = await import("../src/db.js");
const { neverConnected } = await import("../src/mail/send.js");

const binnen: string[] = [], key = path.join(tmp, "k.pem"), cert = path.join(tmp, "c.pem");
const maak = (o: object) => new Promise<SMTPServer>((klaar) => {
  const s = new SMTPServer({ authOptional: true, disabledCommands: ["AUTH"], ...o, onData(stream, session, cb) { stream.resume().on("end", () => { binnen.push(session.secure ? "op slot" : "open"); cb(); }); } });
  s.on("error", () => {}); s.listen(0, "127.0.0.1", () => klaar(s));
});
const poort = (s: SMTPServer) => (s.server.address() as AddressInfo).port;
const mail = { envelope: { from: "rene@slot.test", to: ["a@elders.test"] }, raw: Buffer.from("Subject: hoi\r\n\r\nhoi\r\n") };
let open: SMTPServer, slot: SMTPServer;
before(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=localhost", "-addext", "subjectAltName=DNS:localhost"], { stdio: "ignore" });
  open = await maak({ disabledCommands: ["AUTH", "STARTTLS"] }); slot = await maak({ key: fs.readFileSync(key), cert: fs.readFileSync(cert) });
});
after(async () => { await Promise.all([open, slot].map((s) => new Promise<void>((r) => s.close(() => r())))); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const naar = (s: SMTPServer, o: object = {}) => ({ host: "localhost", port: poort(s), secure: false, tls: { rejectUnauthorized: false }, ...o });

test("gewoon: op slot als het kan, en anders open", async () => {
  await verstuur(naar(slot), mail); await verstuur(naar(open), mail); assert.deepEqual(binnen.splice(0), ["op slot", "open"]);
});

test("streng: geen slot of een certificaat dat niet klopt, dan gaat er niets weg", async () => {
  zetMailStreng(true);
  for (const s of [open, slot]) await assert.rejects(verstuur(naar(s), mail), (e: Error & { responseCode?: number }) => e.responseCode === 550 && /^Niet verstuurd/.test(e.message));
  await assert.rejects(verstuur(`smtp://localhost:${poort(open)}`, mail), /^Error: Niet verstuurd/, "ook met een vaste mailserver");
  assert.deepEqual(binnen, []);
  await verstuur(naar(slot, { tls: { ca: fs.readFileSync(cert, "utf8") } }), mail); assert.deepEqual(binnen.splice(0), ["op slot"]);
});

test("streng: is de ander even weg, dan proberen we het later opnieuw", async () => {
  const weg = await maak({}), p = poort(weg); await new Promise<void>((r) => weg.close(() => r()));
  await assert.rejects(verstuur({ host: "localhost", port: p }, mail), (e: Error & { responseCode?: number }) => !e.responseCode && neverConnected(e));
});
