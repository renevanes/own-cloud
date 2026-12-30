/** Mail naar een domein dat om een veilige verbinding vraagt (MTA-STS, src/mail/mtasts.ts): alleen bij de servers die het noemt, en alleen op slot. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { SMTPServer } from "smtp-server";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mail-eisen-")), key = path.join(tmp, "k.pem"), cert = path.join(tmp, "c.pem");
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "slot.test", MAIL_FROM: "rene@slot.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const { db } = await import("../src/db.js");
const { deliverDirect, neverConnected } = await import("../src/mail/send.js");
const { weg } = await import("../src/mail/bestemming.js");
const { beleidHaler, eisVan, ruimEisen } = await import("../src/mail/mtasts.js");

const binnen: string[] = [], maak = (naam: string, o: object) => new Promise<SMTPServer>((klaar) => {
  const s = new SMTPServer({ authOptional: true, disabledCommands: ["AUTH"], ...o, onData(stream, session, cb) { stream.resume().on("end", () => { binnen.push(`${naam} ${session.secure ? "op slot" : "open"}`); cb(); }); } });
  s.on("error", () => {}); s.listen(0, "127.0.0.1", () => klaar(s));
});
const servers: Record<string, SMTPServer> = {}, raw = Buffer.from("Subject: hoi\r\n\r\nhoi\r\n");
type Beleid = NonNullable<Parameters<typeof beleidHaler.haal>[1]>;
let beleid: (oud?: Beleid) => any, mx: string[];
before(async () => {
  execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=mx1.ander.test", "-addext", "subjectAltName=DNS:mx1.ander.test"], { stdio: "ignore" });
  const slot = { key: fs.readFileSync(key), cert: fs.readFileSync(cert) }; Object.assign(servers, { "mx1.ander.test": await maak("mx1", slot), "mx2.ander.test": await maak("mx2", slot), "open.ander.test": await maak("open", { disabledCommands: ["AUTH", "STARTTLS"] }) });
  weg.mx = async () => mx.map((exchange, priority) => ({ exchange, priority })); weg.bestemmingen = async () => ["127.0.0.1"];
  weg.naarAdres = (host, adres) => ({ host: adres, port: (servers[host].server.address() as AddressInfo).port, tls: { rejectUnauthorized: false, servername: host, ca: fs.readFileSync(cert, "utf8") } as never });
  beleidHaler.haal = async (_d, oud) => beleid(oud);
});
beforeEach(() => { binnen.length = 0; db.prepare("DELETE FROM mail_eisen").run(); mx = ["mx1.ander.test"]; });
after(async () => { await Promise.all(Object.values(servers).map((s) => new Promise<void>((r) => s.close(() => r())))); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const vind = (mode: string, hosts: string[]) => () => ({ status: "found", policy: { id: "1", version: "STSv1", mode, mx: hosts, maxAge: 86400, expires: new Date(Date.now() + 864e5).toISOString() } });
const stuur = () => deliverDirect(raw, ["a@ander.test"], "rene@slot.test"), later = (e: unknown) => neverConnected(e) && !(e as { responseCode?: number }).responseCode && /ander\.test wil alleen mail over een veilige verbinding/.test((e as Error).message);

test("geen eis, of nog op proef: mail gaat weg zoals altijd", async () => {
  mx = ["open.ander.test"];
  beleid = () => ({ status: "not_found", policy: { id: false, mode: "none" } }); await stuur();
  beleid = vind("testing", ["mx1.ander.test"]); await stuur(); beleidHaler.haal = async () => { throw new Error("stuk"); }; await stuur(); beleidHaler.haal = async (_d, oud) => beleid(oud);
  assert.deepEqual(binnen, ["open open", "open open", "open open"]);
});

test("de eis: alleen op slot, met een certificaat dat klopt, bij een server die het domein noemt", async () => {
  beleid = vind("enforce", ["mx1.ander.test"]); await stuur(); assert.deepEqual(binnen.splice(0), ["mx1 op slot"]);
  mx = ["mx2.ander.test", "mx1.ander.test"]; await stuur(); assert.deepEqual(binnen.splice(0), ["mx1 op slot"], "een server die er niet bij staat, slaan we over");
  beleid = vind("enforce", ["*.ander.test"]); mx = ["mx2.ander.test"]; await assert.rejects(stuur(), later, "het certificaat is van een ander");
  mx = ["open.ander.test"]; await assert.rejects(stuur(), later, "geen slot"); beleid = vind("enforce", ["mx1.ander.test"]); mx = ["mx2.ander.test"]; await assert.rejects(stuur(), later, "vervalste DNS");
  assert.deepEqual(binnen, [], "er ging niets weg");
});

test("wat een domein eist onthouden we, ook als iemand het antwoord daarna tegenhoudt", async () => {
  beleid = vind("enforce", ["mx1.ander.test"]); await stuur(); let kende: Beleid | undefined;
  beleid = (oud) => { kende = oud; return oud ? { status: "errored", policy: { ...oud, error: new Error("weg") } } : { status: "errored", policy: { id: false, mode: "none" } }; };
  mx = ["open.ander.test"]; await assert.rejects(stuur(), later); assert.equal(kende?.mode, "enforce");
  ruimEisen(Date.now() + 2 * 864e5); assert.equal(await eisVan("ander.test"), null, "tot het verloopt");
});
