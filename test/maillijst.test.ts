/** De lijst met mail leest alleen wat op het scherm komt, en nooit de tekst van de mails zelf. Wat erin staat blijft precies wat er in de tabel staat (src/mail/lijst.ts). */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "maillijst-"));
process.env.DATA_DIR = tmp;
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { leesmeter } = await import("./helpers/schermen.js");
const app = await buildApp();
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

interface Rij { id: number; user_id: number; folder: string; labels: string; date: number; is_read: number; is_starred: number; thread_key: string | null; subject: string; snippet: string; from_addr: string; from_name: string; to_addrs: string }
const MAPPEN = ["inbox", "sent", "archive", "trash", "spam", "drafts"], nu = Date.now(), AANTAL = 900;
let token = "", ander = 0, alle: Rij[] = [];
const later = new Map<number, { until: number; returned: number | null }>(), bijlagen = new Map<number, number>();
const haal = async (url: string) => { const r = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, `${url} ${r.body.slice(0, 300)}`); return r.json(); };

before(async () => {
  setPassword("long-test-password"); token = createToken();
  const r = await app.inject({ method: "POST", url: "/api/users", headers: { authorization: `Bearer ${token}` }, payload: { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false } });
  assert.equal(r.statusCode, 200, r.body); ander = r.json().user.id;
  const zet = db.prepare("INSERT INTO messages (message_id,thread_key,folder,labels,from_addr,from_name,to_addrs,subject,snippet,body_text,body_html,date,is_read,is_starred,size,user_id) VALUES (?,?,?,?,?,?,'[]',?,?,?,?,?,?,?,?,?)");
  const snooze = db.prepare("INSERT INTO mail_snooze (message_id,user_id,until,returned) VALUES (?,?,?,?)"), bijlage = db.prepare("INSERT INTO attachments (message_id,filename,mime,size,path) VALUES (?,'stuk.pdf','application/pdf',90000,?)");
  db.transaction(() => {
    for (let i = 0; i < AANTAL; i++) {
      const wie = i % 11 === 0 ? ander : 1, map = i % 3 ? MAPPEN[1 + (i % 5)] : "inbox";
      // Vaak dezelfde tijd, gedeelde gesprekken, ook tussen twee mensen, en soms helemaal geen gesprek.
      const id = Number(zet.run(`m${i}`, i % 13 ? `t${i % 200}` : null, map, i % 7 ? "[]" : '["Werk"]', `a${i % 40}@x.test`, `Naam ${i}`, `Bericht ${i}`, `Begin ${i}`, "woord ".repeat(50), i % 5 < 3 ? `<p>${"opmaak ".repeat(14_000)}</p>` : null,
        nu - Math.floor(i / 4) * 60_000, Number(i % 4 > 1), Number(i % 7 === 3), 100_000, wie).lastInsertRowid);
      if (i % 10 === 0) { bijlage.run(id, `mail/attachments/${i}`); bijlagen.set(id, 1); }
      if (map === "archive" && i % 4 === 0) { const s = { until: nu + (i % 50) * 3_600_000, returned: null }; snooze.run(id, wie, s.until, null); later.set(id, s); }
      if (map === "inbox" && i % 60 === 0) { const s = { until: nu - 1000, returned: nu - i }; snooze.run(id, wie, s.until, s.returned); later.set(id, s); }
    }
  })();
  alle = db.prepare("SELECT id,user_id,folder,labels,date,is_read,is_starred,thread_key,subject,snippet,from_addr,from_name,to_addrs FROM messages").all() as Rij[];
});

/** Wat er hoort te staan, rechtstreeks uit de tabel gerekend. */
const regel = (m: Rij) => ({ id: m.id, thread_key: m.thread_key, folder: m.folder, labels: m.labels, from_addr: m.from_addr, from_name: m.from_name, to_addrs: m.to_addrs, subject: m.subject, snippet: m.snippet, date: m.date, is_read: m.is_read, is_starred: m.is_starred,
  postvak: m.user_id, attachment_count: bijlagen.get(m.id) ?? 0, snoozed_until: later.get(m.id)?.returned === null ? later.get(m.id)!.until : null, returned: m.folder === "inbox" ? later.get(m.id)?.returned ?? null : null });
const wacht = (m: Rij) => later.get(m.id)?.returned === null, nieuwste = (a: Rij, b: Rij) => b.date - a.date || b.id - a.id;
const mijn = (f: (m: Rij) => boolean) => alle.filter((m) => m.user_id === 1 && f(m)).sort(nieuwste).map(regel);

test("elke lijst geeft precies wat er in de tabel staat, bladzijde voor bladzijde", async () => {
  const terug = mijn((m) => m.folder === "inbox" && later.has(m.id)).sort((a, b) => b.returned! - a.returned! || b.id - a.id);
  assert.ok(terug.length > 3);
  const soorten: [string, ReturnType<typeof mijn>][] = [
    ["folder=inbox", [...terug, ...mijn((m) => m.folder === "inbox" && !later.has(m.id))]],
    ["folder=archive", mijn((m) => m.folder === "archive" && !wacht(m))],
    ...["sent", "trash", "spam", "drafts"].map((f) => [`folder=${f}`, mijn((m) => m.folder === f)] as [string, ReturnType<typeof mijn>]),
    ["starred=1", mijn((m) => !!m.is_starred)], ["label=Werk", mijn((m) => m.labels !== "[]")], ["folder=inbox&label=Werk", mijn((m) => m.folder === "inbox" && m.labels !== "[]")],
    ["folder=sent&starred=1", mijn((m) => m.folder === "sent" && !!m.is_starred)], ["", mijn(() => true)], ["q=van:a3@x.test", mijn((m) => m.from_addr === "a3@x.test")],
  ];
  for (const [vraag, hoort] of soorten) {
    assert.ok(hoort.length, vraag);
    const eerste = await haal(`/api/mail/messages?limit=50&${vraag}`); assert.deepEqual(eerste, hoort.slice(0, 50), vraag);
    if (hoort.length <= 50) continue;
    const l = eerste.at(-1);
    assert.deepEqual(await haal(`/api/mail/messages?limit=50&${vraag}&before=${l.date}&beforeId=${l.id}`), hoort.slice(50, 100), `${vraag}, tweede bladzijde`);
  }
  const uitgesteld = mijn(wacht).sort((a, b) => a.snoozed_until! - b.snoozed_until! || a.id - b.id);
  assert.ok(uitgesteld.length > 10); assert.deepEqual(await haal("/api/mail/messages?folder=snoozed&limit=50"), uitgesteld.slice(0, 50));
});

test("een gesprek openen geeft alle berichten van dat gesprek, en alleen die van jou", async () => {
  const m = alle.find((x) => x.user_id === 1 && x.thread_key && alle.some((y) => y.user_id === ander && y.thread_key === x.thread_key))!;
  const hoort = alle.filter((x) => x.user_id === 1 && x.thread_key === m.thread_key).sort((a, b) => a.date - b.date || a.id - b.id).map(regel);
  assert.ok(hoort.length > 2); assert.deepEqual((await haal(`/api/mail/messages/${m.id}/bekijk`)).thread, hoort);
});

test("vijftig mails met veel opmaak in de lijst: de tekst blijft op de schijf", async (t) => {
  const meter = leesmeter(db); if (!meter.kan) return t.skip("dit kan alleen op Linux");
  db.pragma("wal_checkpoint(TRUNCATE)");
  for (const vraag of ["folder=inbox", "folder=archive", "folder=snoozed", "starred=1", "label=Werk"]) {
    const { uit, mb, per } = await meter.meet(() => haal(`/api/mail/messages?limit=50&${vraag}`));
    assert.ok(uit.length > 20, `${vraag}: ${uit.length}`);
    // Met de tekst erbij is dit ruim 2 MB.
    assert.ok(mb < 0.8, `${vraag}: ${mb.toFixed(2)} MB\n${per.slice(0, 3).map((p) => `${p.mb.toFixed(2)} ${p.vraag.slice(0, 200)}`).join("\n")}`);
    t.diagnostic(`${vraag}: ${mb.toFixed(2)} MB`);
  }
});
