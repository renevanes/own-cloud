/** De voordeur voor mailprogramma's (src/mail/voordeur.ts): kom je bij de reserve uit, dan word je gewoon geholpen door de hoofdcloud. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, fork, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import type net from "node:net";
import os from "node:os";
import path from "node:path";
import tls from "node:tls";
import { freePort } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-voordeur-")), cert = path.join(tmp, "c.pem"), key = path.join(tmp, "k.pem");
execFileSync("openssl", ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes", "-keyout", key, "-out", cert, "-days", "2", "-subj", "/CN=mail.een.test"], { stdio: "ignore" });
const zelfde = { MAIL_DOMAINS: "een.test", MAIL_FROM: "owner@een.test", TLS_CERT_FILE: cert, TLS_KEY_FILE: key, SESSION_SECRET: "voordeur-test-geheim-voordeur-test-geheim" };
Object.assign(process.env, zelfde, { DATA_DIR: path.join(tmp, "reserve") });
const { runtime } = await import("../src/cluster/runtime.js");
const { startImapServer } = await import("../src/mail/imap/server.js");
const { startSubmissionServer } = await import("../src/mail/submission.js");
const { leesRegel, maakRegel } = await import("../src/mail/voordeur.js");
const { db } = await import("../src/db.js");
const { ImapFlow } = await import("imapflow");
const nodemailer = (await import("nodemailer")).default;

// Twee servers met dezelfde poorten, elk op een eigen adres: 127.0.0.2 is de hoofdcloud, 127.0.0.1 de reserve.
const HOOFD = "127.0.0.2", RESERVE = "127.0.0.1", GOED = { user: "owner@een.test", pass: "" };
let hoofd: ChildProcess, imapPoort = 0, smtpPoort = 0, leider: string | null = `https://${HOOFD}`;
const bericht = <T>(vraag?: string) => new Promise<T>((k) => { hoofd.once("message", (m) => k(m as T)); if (vraag) hoofd.send(vraag); });
const lees = async (host: string, auth = GOED) => { const c = new ImapFlow({ host, port: imapPoort, secure: true, tls: { rejectUnauthorized: false }, auth, logger: false, disableAutoIdle: true } as any); c.on("error", () => {}); await c.connect(); const m = await c.mailboxOpen("INBOX"); return { c, aantal: m.exists }; };
const post = (host: string, auth = GOED) => nodemailer.createTransport({ host, port: smtpPoort, secure: true, tls: { rejectUnauthorized: false }, auth });
/** Een verbinding met de hoofdcloud die zegt namens `ip` te komen. Geeft de begroeting, of null als er wordt opgehangen. */
const namens = (regel: string, poort = imapPoort, opdracht = "") => new Promise<string | null>(async (klaar) => {
  const raw = (await import("node:net")).connect(poort, HOOFD); let tekst = "";
  raw.on("error", () => klaar(null)); raw.on("close", () => klaar(null));
  raw.once("connect", () => { raw.write(regel); const t = tls.connect({ socket: raw as net.Socket, rejectUnauthorized: false }); t.on("error", () => klaar(null)); t.on("data", (d) => { const eerst = !tekst; tekst += d; if (eerst && opdracht) t.write(opdracht); else { klaar(tekst); raw.destroy(); } }); });
});

before(async () => {
  [imapPoort, smtpPoort] = [await freePort(), await freePort()];
  hoofd = fork("test/helpers/mailhoofd.ts", { execArgv: ["--import", "./scripts/ts.mjs"], env: { ...process.env, ...zelfde, DATA_DIR: path.join(tmp, "hoofd"), HOOFD_HOST: HOOFD, HOOFD_POORTEN: `${imapPoort},${smtpPoort}` }, stdio: ["ignore", "ignore", "inherit", "ipc"] });
  GOED.pass = (await bericht<{ pass: string }>()).pass;
  runtime.enabled = true; runtime.isLeader = () => leider === null; runtime.leaderApiUrl = () => leider;
  const a = startImapServer({ host: RESERVE, port: imapPoort })!, b = (startSubmissionServer({ host: RESERVE, port: smtpPoort }) as { server: net.Server }).server;
  await Promise.all([a, b].map((s) => s.listening || new Promise((k) => s.once("listening", k))));
});
after(async () => { hoofd.kill(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); setTimeout(() => process.exit(), 100).unref(); });

test("lezen en versturen werkt bij de hoofdcloud én bij de reserve", async () => {
  for (const host of [HOOFD, RESERVE]) {
    const { c, aantal } = await lees(host);
    await post(host).sendMail({ from: "owner@een.test", to: "owner@een.test", subject: `Via ${host}`, text: "x".repeat(300_000) });
    for (let i = 0; i < 50 && (await c.status("INBOX", { messages: true })).messages === aantal; i++) await new Promise((r) => setTimeout(r, 100));
    assert.equal((await c.status("INBOX", { messages: true })).messages, aantal + 1, host); await c.logout();
  }
  assert.equal(db.prepare("SELECT COUNT(*) FROM messages").pluck().get(), 0, "de reserve slaat zelf niets op");
  await assert.rejects(lees(RESERVE, { user: "owner@een.test", pass: "fout" })); await assert.rejects(post(RESERVE, { user: "owner@een.test", pass: "fout" }).verify(), /535/);
});

test("is er geen hoofdcloud, of kent die de voordeur nog niet, dan zegt de reserve eerlijk dat het even niet kan", async () => {
  const was = runtime.featureMissing;
  runtime.featureMissing = (n) => n === "mail-voordeur-v1"; await assert.rejects(post(RESERVE).verify(), /Even niet beschikbaar/); runtime.featureMissing = was;
  runtime.leaderApiUrl = () => null; await assert.rejects(post(RESERVE).verify(), /Even niet beschikbaar/); runtime.leaderApiUrl = () => leider;
  await post(RESERVE).verify();
});

test("wordt de reserve de hoofdcloud, dan gaan doorgegeven verbindingen dicht en helpt hij zelf", async () => {
  const { c } = await lees(RESERVE), dicht = new Promise((r) => c.once("close", r));
  leider = null; await dicht; // binnen een paar seconden
  await assert.rejects(post(RESERVE).verify(), /535/, "zelf aan zet: dit wachtwoord staat alleen in de andere database"); leider = `https://${HOOFD}`;
});

test("alleen een server van deze cloud kan zeggen voor wie hij doorgeeft", async () => {
  const goed = maakRegel(imapPoort, "203.0.113.9"); assert.equal(leesRegel(imapPoort, goed), "203.0.113.9");
  assert.equal(leesRegel(smtpPoort, goed), null, "voor een andere poort"); assert.equal(leesRegel(imapPoort, goed.replace("113.9", "113.8")), null); assert.equal(leesRegel(imapPoort, goed, Date.now() + 10 * 60_000), null, "verlopen");
  assert.equal(leesRegel(imapPoort, "EIGEN-DOOR \r\n"), null); assert.equal(leesRegel(imapPoort, maakRegel(imapPoort, "geen-adres")), null);
  assert.match((await namens(goed))!, /^\* OK/); assert.match((await namens(maakRegel(imapPoort, "2001:db8::5")))!, /^\* OK/); assert.match((await namens(maakRegel(smtpPoort, "2001:db8::5"), smtpPoort))!, /^220/);
  for (const nep of [goed.replace("113.9", "113.8"), "EIGEN-DOOR 203.0.113.9\r\n", `EIGEN-DOOR ${"x".repeat(500)}`, "PROXY TCP4 203.0.113.9 1.1.1.1 1 993\r\n"]) assert.equal(await namens(nep), null, nep.slice(0, 40));
});

test("wie blijft gokken via de reserve wordt zelf geblokkeerd, niet de reserve", async () => {
  const gok = (ip: string, i: number) => namens(maakRegel(imapPoort, ip), imapPoort, `a LOGIN owner@een.test fout${i}\r\n`);
  for (let i = 0; i < 15; i++) await gok("203.0.113.77", i);
  assert.deepEqual((await bericht<{ blokkades: string[] }>("blokkades")).blokkades, ["203.0.113.77"]);
  assert.equal(await namens(maakRegel(imapPoort, "203.0.113.77")), null); assert.match((await namens(maakRegel(imapPoort, "203.0.113.78")))!, /^\* OK/);
  const { c } = await lees(RESERVE); await c.logout();
});
