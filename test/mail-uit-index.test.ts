/** Een grote mailbox mag de cloud niet stilzetten: wat vaak loopt, mag nooit de hele tabel met berichten (en alle teksten) lezen. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "uit-index-"));
process.env.DATA_DIR = tmp;
const vragen = new Set<string>(), echt = Database.prototype.prepare;
Database.prototype.prepare = function (this: Database.Database, q: string) { if (/\b(messages|bijlage_tekst|file_text)\b/.test(q)) vragen.add(q); return echt.call(this, q); } as typeof echt;
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting } = await import("../src/db.js");
const { drainDocumenten } = await import("../src/documenttekst.js");
const { inpakRonde } = await import("../src/opslag/inpakken.js");
const { leesNieuwsbrieven } = await import("../src/mail/nieuwsbrieven.js");
const app = await buildApp();
after(async () => { Database.prototype.prepare = echt; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("mappen, lijsten, opslag en nieuwsbrieven lezen niet alle mail", async () => {
  const zet = db.prepare("INSERT INTO messages (message_id,folder,labels,from_addr,to_addrs,subject,body_text,date,size,is_starred,user_id,raw_path) VALUES (?,?,?,'a@x.nl','[]',?,'tekst',?,?,?,1,?)"), nu = Date.now();
  for (let i = 0; i < 40; i++) zet.run(`m${i}`, i % 4 ? "archive" : "inbox", i % 5 ? "[]" : '["Werk"]', `Bericht ${i}`, i < 20 ? nu - i * 1000 : 1e12 + i, 100, Number(i === 7), i === 3 ? "mail/raw/weg" : null);
  setPassword("long-test-password"); const token = createToken();
  const haal = async (url: string) => { const r = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, url); return r.json(); };
  vragen.clear();
  const mappen = await haal("/api/mail/folders");
  assert.deepEqual(mappen.labels, ["Werk"]); assert.equal(mappen.folders.find((f: { folder: string }) => f.folder === "archive").total, 30);
  const ids = async (vraag: string) => (await haal(`/api/mail/messages?limit=50${vraag}`)).map((m: { subject: string }) => m.subject);
  assert.equal((await ids(""))[0], "Bericht 0"); assert.equal((await ids("&folder=inbox")).length, 10); assert.equal((await ids("&label=Werk")).length, 8); assert.deepEqual(await ids("&starred=1"), ["Bericht 7"]);
  assert.equal((await haal(`/api/mail/messages/${db.prepare("SELECT id FROM messages WHERE message_id='m0'").pluck().get()}`)).subject, "Bericht 0");
  assert.equal((await haal("/api/opslag")).delen.find((d: { id: string }) => d.id === "mail").bytes, 4000);
  // Hoort een gesprek in een andere omgeving, dan telt en leest elke omgeving apart: ook dat mag alleen uit indexen.
  const doe = async (method: "POST", url: string, payload?: object) => { const r = await app.inject({ method, url, payload, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, url + r.body); return r.json(); };
  db.exec("UPDATE messages SET thread_key = message_id"); await doe("POST", "/api/omgevingen/begin");
  const omg = (await haal("/api/omgevingen")).lijst as { id: number; naam: string }[], werk = omg.find((o) => o.naam === "Werk")!.id, thuis = omg[0].id;
  await doe("POST", `/api/omgevingen/${werk}/breng`, { keuze: [{ soort: "bericht", ids: db.prepare("SELECT id FROM messages WHERE message_id IN ('m0', 'm1')").pluck().all() }] });
  assert.deepEqual((await haal(`/api/mail/folders?omgeving=${werk}`)).labels, ["Werk"]); assert.equal((await haal(`/api/mail/folders?omgeving=${thuis}`)).folders.find((f: { folder: string }) => f.folder === "inbox").total, 9);
  for (const o of [werk, thuis]) for (const v of ["", "&folder=inbox", "&label=Werk", "&starred=1"]) await ids(`${v}&omgeving=${o}`);
  await haal("/api/postvakken");
  while (await leesNieuwsbrieven()); // eerst dit jaar, dan is hij klaar en onthoudt dat
  assert.deepEqual(JSON.parse(getSetting("nieuwsbrieven_gelezen")!), { hoog: 40, laag: 0 });
  await inpakRonde();
  await drainDocumenten();
  assert.ok(vragen.size > 8);
  for (const q of vragen) {
    if (!/^\s*(SELECT|WITH)/i.test(q)) continue;
    const plan = (echt.call(db, `EXPLAIN QUERY PLAN ${q}`).all(...Array((q.match(/\?/g) ?? []).length).fill(1)) as { detail: string }[]).map((r) => r.detail);
    // In deze tabellen staan de teksten zelf: wat elke tien seconden kijkt wat al gelezen is, mag alleen de kleine index lezen.
    for (const regel of plan) assert.doesNotMatch(regel, /^(SCAN|SEARCH) (t|bijlage_tekst|file_text)( |$)(?!.*COVERING INDEX)/, `${q}\n${plan.join("\n")}`);
    // Labels van een deel van je mail: per bericht opzoeken leest de hele rij, met alle tekst.
    if (/json_each\((l\.)?labels\)/.test(q)) for (const regel of plan) assert.doesNotMatch(regel, /^SEARCH messages (?!.*COVERING INDEX)/, `${q}\n${plan.join("\n")}`);
    for (const regel of plan) assert.doesNotMatch(regel, /^SEARCH messages (?!.*COVERING).*\(user_id=\?\)$/, q), assert.doesNotMatch(regel, /^SCAN (messages|m)( |$)(?!.*COVERING INDEX)/, `${q}\n${plan.join("\n")}`);
  }
});
