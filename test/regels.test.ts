/** Mailregels met meer voorwaarden en acties, eigen labels, en meerdere berichten tegelijk. */
import { test, before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fakePostvak } from "./helpers/fake-postvak.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "regels-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "huis.test", MAIL_FROM: "rene@huis.test", SESSION_SECRET: "geheim-voor-de-test", SMTP_RELAY: "" });
const { ImapFlow } = await import("imapflow");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { deliverInbound, withEnvelope } = await import("../src/mail/inbound.js");
const { pullBox } = await import("../src/mail/ophalen.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { deleteUserData } = await import("../src/users.js");

let app: Awaited<ReturnType<typeof buildApp>>, owner = "", lid = "", lidId = 0, n = 0;
const call = (method: string, url: string, payload?: unknown, token = owner) => app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } });
const ok = async (method: string, url: string, payload?: unknown, token = owner) => { const r = await call(method, url, payload, token); assert.equal(r.statusCode, 200, r.body); return r.json(); };
const text = (o: { from?: string; subject?: string; cc?: string; body?: string; file?: boolean; id?: string } = {}) => [`Message-ID: <${o.id ?? `r${++n}`}@x.test>`, `From: ${o.from ?? "Shop <info@shop.test>"}`, "To: rene@huis.test", ...(o.cc ? [`Cc: ${o.cc}`] : []), `Subject: ${o.subject ?? "Factuur 12"}`, "MIME-Version: 1.0",
  ...(o.file ? ['Content-Type: multipart/mixed; boundary="b"', "", "--b", "Content-Type: text/plain", "", o.body ?? "Hallo", "--b", 'Content-Type: application/pdf; name="f.pdf"', 'Content-Disposition: attachment; filename="f.pdf"', "", "x", "--b--", ""] : ["Content-Type: text/html", "", `<p>${o.body ?? "Hallo"}</p>`])].join("\r\n");
const receive = async (o: Parameters<typeof text>[0] = {}, to = "rene@huis.test") => (await deliverInbound(withEnvelope(Buffer.from(text(o)), [to]), { local: true, ip: "10.0.0.5" }))[0];
const row = (id: number) => { const r = db.prepare("SELECT folder, labels, is_read, is_starred FROM messages WHERE id=?").get(id) as any; return [r.folder, JSON.parse(r.labels), r.is_read, r.is_starred]; };

before(async () => {
  app = await buildApp(); setPassword("een-lang-wachtwoord"); owner = createToken();
  lidId = (await ok("POST", "/api/users", { name: "Lid", localpart: "lid", password: "lid-wachtwoord-1", invite: false })).user.id;
  lid = (await ok("POST", "/api/login", { user: "lid", password: "lid-wachtwoord-1" })).token;
});
beforeEach(() => { for (const t of ["mail_rules", "mail_rule_extra", "mail_labels", "messages"]) db.prepare(`DELETE FROM ${t}`).run(); });
after(async () => { await app.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("alle voorwaarden moeten kloppen; labels, gelezen en ster tellen op, de eerste map wint", async () => {
  await ok("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "shop.test" }, { field: "attachment", pattern: "" }], folder: "archive", label: "Facturen", read: true });
  await ok("POST", "/api/mail/rules", { conditions: [{ field: "body", pattern: "BETALEN" }], folder: "", label: "Geld", star: true });
  await ok("POST", "/api/mail/rules", { field: "subject", pattern: "factuur", folder: "trash" });
  assert.deepEqual(row(await receive({ file: true, body: "Graag betalen" })), ["archive", ["Facturen", "Geld"], 1, 1]);
  assert.deepEqual(row(await receive({ subject: "Hoi", body: "Graag <b>betalen</b>" })), ["inbox", ["Geld"], 0, 1], "ook in opgemaakte mail");
  assert.deepEqual(row(await receive({})), ["trash", [], 0, 0]);
  assert.deepEqual(row(await receive({}, "lid@huis.test")), ["inbox", [], 0, 0], "regels zijn van één gebruiker");
  const rules = await ok("GET", "/api/mail/rules");
  assert.deepEqual([rules[0].conditions.length, rules[0].folder, rules[1].folder, rules[2].field], [2, "archive", null, "subject"]);
});

test("wijzigen, ook op de inbox van nu, en verwijderen; een lege regel kan niet", async () => {
  const a = await receive({ cc: "team@x.test" }), b = await receive({ subject: "Iets anders", from: "x@y.test" });
  const { id, changed } = await ok("POST", "/api/mail/rules", { conditions: [{ field: "to", pattern: "team@" }], label: "Team", existing: true });
  assert.equal(changed, 1); assert.deepEqual(row(a)[1], ["Team"]); assert.deepEqual(row(b)[1], []);
  assert.equal((await ok("PUT", `/api/mail/rules/${id}`, { field: "from", pattern: "y.test", folder: "archive", existing: true })).changed, 1);
  assert.equal(row(b)[0], "archive"); assert.equal(db.prepare("SELECT COUNT(*) FROM mail_rule_extra").pluck().get(), 0);
  assert.equal((await call("PUT", `/api/mail/rules/${id}`, { field: "from", pattern: "y", folder: "trash" }, lid)).statusCode, 404);
  assert.equal((await call("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: " " }], folder: "trash" })).statusCode, 400);
  assert.equal((await call("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "a" }], folder: "" })).statusCode, 400);
  await ok("DELETE", `/api/mail/rules/${id}`); assert.deepEqual(await ok("GET", "/api/mail/rules"), []);
});

test("Geen spam laat een eigen regel voor die afzender staan", async () => {
  await ok("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "info@shop.test" }], label: "Shop" });
  await ok("POST", `/api/mail/messages/${await receive()}/spam`, { spam: true });
  assert.deepEqual((await ok("GET", "/api/mail/rules")).map((r: any) => [r.folder, r.label]), [[null, "Shop"], ["spam", null]]);
});

test("opgehaalde mail: regels wel voor nieuwe mail, niet voor het archief", async () => {
  const box = await fakePostvak("rene@elders.test", { password: "p" });
  const { host, port } = new URL("imap://" + box.address.replace(/^\w+:\/\//, ""));
  const client = new ImapFlow({ host: host.split(":")[0], port: Number(port), secure: false, doSTARTTLS: false, auth: { user: "rene@elders.test", pass: "p" }, logger: false } as any);
  await client.connect();
  try {
    await ok("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "shop" }], folder: "archive", label: "Shop", read: true });
    let state: any = null;
    const pull = (folder: "inbox" | "archive" = "inbox") => pullBox(client, { path: "INBOX", state, save: (s) => { state = { ...s }; }, since: null, counts: { imported: 0, failed: 0 }, options: () => ({ folder, labels: ["Elders"] }), stop: () => false });
    const by = (id: string) => row(db.prepare("SELECT id FROM messages WHERE message_id=?").pluck().get(`<${id}@x.test>`) as number);
    await client.append("INBOX", text({ id: "oud" })); await pull();
    await client.append("INBOX", text({ id: "nieuw" })); await pull();
    assert.deepEqual(by("nieuw"), ["archive", ["Elders", "Shop"], 1, 0]);
    await client.append("INBOX", text({ id: "weg" })); await pull("archive");
    assert.deepEqual(by("oud"), ["inbox", ["Elders"], 0, 0]);
    assert.deepEqual(by("weg"), ["archive", ["Elders"], 0, 0]);
  } finally { await client.logout().catch(() => {}); await box.close(); }
});

test("labels maken, hernoemen, samenvoegen en weghalen; regels gaan mee", async () => {
  assert.equal((await ok("POST", "/api/mail/labels", { name: "  Werk " })).name, "Werk");
  assert.equal((await ok("POST", "/api/mail/labels", { name: "werk" })).name, "Werk", "andere hoofdletters is hetzelfde label");
  const a = await receive(), b = await receive({}, "lid@huis.test");
  assert.equal((await ok("POST", "/api/mail/bulk", { ids: [a, b], addLabel: "WERK" })).changed, 1, "niet bij een ander");
  assert.deepEqual([row(a)[1], row(b)[1]], [["Werk"], []]);
  await ok("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "z" }], label: "werk" });
  await ok("PUT", "/api/mail/labels", { from: "Werk", to: "Kantoor" });
  assert.deepEqual(row(a)[1], ["Kantoor"]); assert.equal((await ok("GET", "/api/mail/rules"))[0].label, "Kantoor");
  assert.deepEqual((await ok("GET", "/api/mail/folders")).labels, ["Kantoor"]); assert.deepEqual((await ok("GET", "/api/mail/folders", undefined, lid)).labels, []);
  await ok("PUT", "/api/mail/labels", { from: "Kantoor", to: "" });
  assert.deepEqual(row(a)[1], []); assert.deepEqual(await ok("GET", "/api/mail/rules"), []); assert.deepEqual((await ok("GET", "/api/mail/folders")).labels, []);
});

test("meerdere berichten: oude stand komt terug, ook van later terugzien", async () => {
  const a = await receive(), b = await receive(), until = Date.now() + 864e5;
  await ok("POST", `/api/mail/messages/${b}/snooze`, { until });
  assert.deepEqual((await ok("POST", "/api/mail/bulk", { ids: [a, b], folder: "trash", is_read: true })).before, [{ id: a, folder: "inbox", until: null }, { id: b, folder: "archive", until }]);
  assert.deepEqual([row(a)[0], row(a)[2], row(b)[0]], ["trash", 1, "trash"]);
  assert.equal(db.prepare("SELECT COUNT(*) FROM mail_snooze").pluck().get(), 0);
});

test("zolang niet alle servers bij zijn, alleen eenvoudige regels; bij opzeggen gaat alles weg", async () => {
  const real = runtime.featureMissing;
  (runtime as any).featureMissing = (f: string) => f === "mailregels-v2";
  try {
    assert.equal((await call("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "a" }], label: "X" })).statusCode, 409);
    await ok("POST", "/api/mail/rules", { field: "from", pattern: "a", folder: "archive" });
  } finally { (runtime as any).featureMissing = real; }
  await ok("POST", "/api/mail/rules", { conditions: [{ field: "from", pattern: "a" }], label: "X" }, lid);
  deleteUserData(lidId);
  assert.equal(db.prepare("SELECT (SELECT COUNT(*) FROM mail_rule_extra) + (SELECT COUNT(*) FROM mail_labels)").pluck().get(), 0);
});
