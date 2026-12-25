import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gmail-voortgang-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "vanes.test", MAIL_FROM: "rene@vanes.test", GMAIL_IMAP_HOST: "127.0.0.1", GMAIL_IMAP_SECURE: "0" });

const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;
const { buildApp } = await import("../src/server.js");
const { setPassword } = await import("../src/auth.js");
const { db } = await import("../src/db.js");

const AANTAL = 250; // drie porties van honderd
const messages = Array.from({ length: AANTAL }, (_, i) => ({ flags: [], "X-GM-LABELS": ["\\Inbox"],
  raw: `Message-ID: <v${i}@gmail.test>\r\nFrom: Piet <piet@voorbeeld.nl>\r\nTo: rene@gmail.com\r\nSubject: Bericht ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n\r\nHallo ${i}` }));
const imap = hoodiecrow({
  plugins: ["ID", "IDLE", "SPECIAL-USE", "X-GM-EXT-1", "UIDPLUS", "ENABLE", "CONDSTORE", "LITERALPLUS"],
  users: { "rene@gmail.com": { password: "abcdefghijklmnop" } },
  storage: { INBOX: {}, "": { separator: "/", folders: { "[Gmail]": { flags: ["\\Noselect"], folders: { "All Mail": { "special-use": "\\All", messages } } } } } },
});
await new Promise<void>((r) => imap.listen(0, "127.0.0.1", () => r()));
process.env.GMAIL_IMAP_PORT = String(imap.address().port);
const app = await buildApp();
after(async () => { await app.close(); await new Promise((r) => imap.close(r)); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Gmail ophalen: de tussenstand komt tijdens de ronde al op het scherm", async () => {
  setPassword("eerste-wachtwoord");
  const { token } = (await app.inject({ method: "POST", url: "/api/login", payload: { password: "eerste-wachtwoord" } })).json(), headers = { authorization: `Bearer ${token}` };
  // Elke keer dat de stand wordt opgeslagen: precies wat het scherm op dat moment zou krijgen.
  const gezien: { imported: number; done?: number }[] = [];
  db.function("_kijk", (v: unknown) => { const s = JSON.parse(String(v)); gezien.push({ imported: s.counts.imported, done: s.initialSync?.done }); return null; });
  for (const wat of ["INSERT", "UPDATE"]) db.exec(`CREATE TEMP TRIGGER kijk_${wat} AFTER ${wat} ON main.settings WHEN NEW.key = 'gmail_status' BEGIN SELECT _kijk(NEW.value); END`);
  assert.equal((await app.inject({ method: "PUT", url: "/api/gmail", headers, payload: { mode: "naast", address: "rene@gmail.com", password: "abcdefghijklmnop" } })).statusCode, 200);
  const { status } = (await app.inject({ method: "POST", url: "/api/gmail/sync?wait=1", headers, payload: {} })).json();
  assert.equal(status.error, null); assert.equal(status.counts.imported, AANTAL);
  for (const n of [100, 200]) assert.ok(gezien.some((s) => s.imported === n && s.done === n), `na ${n} mails: ${JSON.stringify(gezien)}`);
  // Is er niets nieuws, dan schrijft een ronde alleen aan het eind iets op.
  gezien.length = 0;
  await app.inject({ method: "POST", url: "/api/gmail/sync?wait=1", headers, payload: {} });
  assert.equal(gezien.length, 1);
});
