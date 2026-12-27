/** Mail rechtstreeks bezorgen: alleen bij een mailserver op internet, nooit in het eigen netwerk. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mail-bestemming-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { bestemmingen, naarAdres } = await import("../src/mail/bestemming.js");
const { deliverDirect, neverConnected } = await import("../src/mail/send.js");
const { db } = await import("../src/db.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

const zoek = (...a: string[]) => async () => a.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }));

test("een adres in het eigen netwerk telt niet mee, en IPv4 gaat voor", async () => {
  assert.deepEqual(await bestemmingen("mx.x", zoek("2a00:1450::1a", "10.0.0.5", "203.0.114.9", "::ffff:127.0.0.1", "fd00::1")), ["203.0.114.9", "2a00:1450::1a"]);
  for (const a of ["127.0.0.1", "192.168.1.1", "169.254.169.254", "::1"]) await assert.rejects(bestemmingen("mx.x", zoek(a)), (e: Error) => neverConnected(e));
  assert.deepEqual(naarAdres("mx.x", "203.0.114.9"), { host: "203.0.114.9", port: 25, tls: { rejectUnauthorized: false, servername: "mx.x" } });
});

test("wijst een domein naar de cloud zelf, dan gaat er niets weg en komt er een duidelijke fout", async () => {
  await assert.rejects(deliverDirect(Buffer.from("Subject: hoi\r\n\r\nhoi\r\n"), ["a@localhost"], "rene@slot.test"), (e: Error) => /Aflevering aan localhost mislukt.*staat niet op internet/.test(e.message) && neverConnected(e));
});
