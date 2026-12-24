import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-filter-"));
process.env.DATA_DIR = path.join(tmp, "data"); process.env.MAIL_DOMAINS = "filter.test"; process.env.MAIL_FROM = "owner@filter.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
let app: Awaited<ReturnType<typeof buildApp>>, token: string;
const zoek = async (q: string) => { const r = await app.inject({ url: `/api/mail/messages?q=${encodeURIComponent(q)}`, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json().map((m: any) => m.subject).sort(); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken();
  const zet = db.prepare("INSERT INTO messages (user_id, message_id, thread_key, folder, from_addr, from_name, to_addrs, subject, snippet, body_text, date, is_read, is_starred) VALUES (1,?,?,'inbox',?,?,?,?,'',?,?,?,?)");
  const mail = (o: any) => Number(zet.run(o.s, o.s, o.van, o.naam, JSON.stringify([{ address: o.aan ?? "owner@filter.test", name: "" }]), o.s, o.tekst ?? "", Date.parse(o.dag), o.gelezen ?? 1, o.ster ?? 0).lastInsertRowid);
  const id = mail({ s: "Factuur mei", van: "jan@bakker.test", naam: "Jan de Boer", dag: "2026-05-10T10:00:00Z", tekst: "zie bijlage" });
  db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?, 'f.pdf', 'application/pdf', 1, 'x')").run(id);
  mail({ s: "Factuur juni", van: "kim@smid.test", naam: "Kim", dag: "2026-06-10T22:30:00Z", gelezen: 0, aan: "bram@filter.test" }); mail({ s: "Groet 100%", van: "jan@bakker.test", naam: "Jan de Boer", dag: "2026-06-11T10:00:00Z", ster: 1 });
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("filters in de zoekbalk, los en samen met woorden", async () => {
  assert.deepEqual(await zoek("factuur"), ["Factuur juni", "Factuur mei"]); assert.deepEqual(await zoek("van:jan"), ["Factuur mei", "Groet 100%"]); assert.deepEqual(await zoek('from:"de boer" factuur'), ["Factuur mei"]);
  assert.deepEqual(await zoek("aan:bram"), ["Factuur juni"]); assert.deepEqual(await zoek("heeft:bijlage"), ["Factuur mei"]); assert.deepEqual(await zoek("is:ongelezen"), ["Factuur juni"]); assert.deepEqual(await zoek("IS:ster van:jan"), ["Groet 100%"]);
  assert.deepEqual(await zoek("onderwerp:%"), ["Groet 100%"], "een procentteken is gewoon tekst");
  assert.deepEqual(await zoek("na:2026-06-11"), ["Factuur juni", "Groet 100%"], "half een 's nachts hier hoort bij de elfde"); assert.deepEqual(await zoek("voor:2026-06-10"), ["Factuur mei"]);
  for (const gek of ["van:", "re:zoiets", "na:gisteren", "is:raar", "http://x.test", '"', "van:\"x'); DROP"]) await zoek(gek);
});
