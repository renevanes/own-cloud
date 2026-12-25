/** Reisverzoek: de mail met het formulier vinden, de pdf aan de Kluis geven, en het antwoord klaarzetten bij Concepten zonder iets te versturen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "reisverzoek-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test" });
const { buildApp } = await import("../src/server.js"), { setPassword, createToken } = await import("../src/auth.js"), { db } = await import("../src/db.js");
const PDF = Buffer.from("%PDF-1.4\nproef"), DAG = 864e5;
let app: Awaited<ReturnType<typeof buildApp>>, ik = "", lid = "";
const call = (method: string, url: string, payload?: unknown, token = ik) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = (r: any, s = 200) => { assert.equal(r.statusCode, s, r.body); return r.json(); };
function mail(o: { subject: string; naam: string; folder?: string; dagen?: number; body?: string; user?: number }) {
  const id = Number(db.prepare("INSERT INTO messages (message_id, thread_key, folder, from_addr, from_name, to_addrs, cc_addrs, subject, body_text, date, user_id) VALUES (?, ?, ?, 'ander@voorbeeld.test', 'Ander', '[]', '[]', ?, ?, ?, ?)")
    .run(`<${Math.random()}@x>`, String(Math.random()), o.folder ?? "inbox", o.subject, o.body ?? "", Date.now() - (o.dagen ?? 1) * DAG, o.user ?? 1).lastInsertRowid);
  const rel = `mail/proef-${id}.pdf`; fs.mkdirSync(path.join(tmp, "mail"), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), PDF);
  return { id, pdf: Number(db.prepare("INSERT INTO attachments (message_id, filename, mime, size, path) VALUES (?, ?, 'application/octet-stream', ?, ?)").run(id, o.naam, PDF.length, rel).lastInsertRowid) };
}
const lijst = async (t = ik) => ok(await call("GET", "/api/kluis/reisverzoek", undefined, t)).items;

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); ik = createToken();
  ok(await call("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })); lid = ok(await call("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
  assert.equal((await call("GET", "/api/kluis/reisverzoek")).statusCode, 404); ok(await call("PUT", "/api/uitbreidingen/reisverzoek", { aan: true, anderen: true })); ok(await call("PUT", "/api/uitbreidingen/reisverzoek", { aan: true }, lid));
});
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alleen mails met een pdf die erop lijkt, van jezelf en niet te oud", async () => {
  const a = mail({ subject: "Vakantie", naam: "Toestemming-voor-reizen_met_een-minderjarige.pdf" }), b = mail({ subject: "Zomer", naam: "scan.PDF", body: "Kun je de reistoestemming tekenen?", dagen: 5, folder: "archive" });
  mail({ subject: "Reistoestemming", naam: "foto.jpg" }); mail({ subject: "Factuur", naam: "factuur.pdf" }); mail({ subject: "Reistoestemming", naam: "oud.pdf", dagen: 90 }); mail({ subject: "Reistoestemming", naam: "weg.pdf", folder: "trash" });
  assert.deepEqual((await lijst()).map((x: any) => x.mail), [a.id, b.id]); assert.deepEqual(await lijst(lid), []);
  const r = await call("GET", `/api/kluis/reisverzoek/pdf/${a.pdf}`); assert.deepEqual(r.rawPayload, PDF); ok(await call("GET", `/api/kluis/reisverzoek/pdf/${a.pdf}`, undefined, lid), 404);
});

test("het antwoord staat klaar bij Concepten, aan de afzender, en wordt niet verstuurd", async () => {
  const [v] = await lijst(), stuur = (o: object = {}, t = ik) => call("POST", `/api/kluis/reisverzoek/${v.mail}/antwoord`, { tekst: "Hierbij het formulier.", bijlagen: [{ naam: "formulier.pdf", base64: PDF.toString("base64") }], ...o }, t);
  assert.equal(v.concept, false); ok(await stuur({ bijlagen: [{ naam: "x.pdf", base64: Buffer.from("geen pdf hier").toString("base64") }] }), 400); ok(await stuur({ bijlagen: [] }), 400); ok(await stuur({}, lid), 404); ok(await stuur({ aan: "iemand@anders.test" }), 400);
  ok(await stuur()); ok(await stuur({ tekst: "Met verbeterd formulier." }));
  const c = ok(await call("GET", "/api/mail/drafts")); assert.equal(c.length, 1);
  assert.deepEqual({ ...c[0].mail, attachments: c[0].mail.attachments.map((x: any) => x.filename) }, { to: ["ander@voorbeeld.test"], cc: [], bcc: [], subject: "Re: Vakantie", text: "Met verbeterd formulier.", replyToId: v.mail, attachments: ["formulier.pdf"] });
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_outbox").pluck().get(), 0); assert.equal((await lijst())[0].concept, true);
});
