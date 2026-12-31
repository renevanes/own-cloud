/** Wanneer raakt een server vol? De server die als eerste vol is telt, een import is geen groei, en wat nog binnenkomt telt mee. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "voorspel-"));
Object.assign(process.env, { DATA_DIR: path.join(tmp, "data"), MAIL_DOMAINS: "vol.test", MAIL_FROM: "rene@vol.test" });
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { onthoud, perDag, vult, vultKort } = await import("../src/opslag/verloop.js");
const { eersteVol } = await import("../src/opslag/voorspelling.js");
const { haaldeBinnen, komtNog } = await import("../src/opslag/onderweg.js");
const { ruimteStraks, straksCheck } = await import("../src/opslag/ruimtestraks.js");
const { schijfmeter } = await import("../src/schijfruimte.js");
const { vertaalBericht } = await import("../src/taal/berichten.js");
const { drainImports } = await import("../src/import/persistent.js");
type Schijf = import("../src/opslag/schijf.js").Schijf;

const DAG = 864e5, GB = 1e9, NU = Date.now(); let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const call = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}`, ...(Buffer.isBuffer(payload) ? { "content-type": "application/octet-stream" } : {}) } }); return { status: r.statusCode, json: r.json() }; };
before(async () => { app = await buildApp(); setPassword("een-goed-wachtwoord-123"); token = createToken(undefined, "test"); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

let begin = NU + 1000 * DAG;
/** Een nieuwe reeks dagen: hoeveel er elke dag bij kwam, en op welke dagen een import liep. */
const reeks = (erbij: number[], import_: number[] = []) => {
  begin += 100 * DAG; let som = 20 * GB; const punt = (dag: number, haalt: boolean) => onthoud({ totaal: 100 * GB, vrij: 80 * GB, gebruikt: som, gespaard: 0, gemeten: begin + dag * DAG, delen: [{ id: "fotos", bytes: som, aantal: 1 }] } as Schijf, haalt);
  // Het vorige punt is honderd dagen oud; genoeg nieuwe punten duwen de oude eruit.
  for (let i = 0; i < 35; i++) punt(i, true);
  erbij.forEach((n, i) => { som += n; punt(35 + i, import_.includes(i)); });
};

test("groei per dag: pas na een paar dagen, zonder import, en een uitschieter telt niet als elke dag", () => {
  reeks([GB, GB]); assert.equal(perDag(), undefined, "nog te kort gemeten"); assert.equal(vult()!.perDag, undefined);
  reeks([GB, GB, GB, GB]); assert.equal(perDag(), GB); assert.equal(vult()!.perDag, GB); assert.notEqual(vultKort(vult()!), vultKort({ ...vult()!, perDag: 3 * GB }));
  reeks([GB, 30 * GB, 30 * GB, GB, GB], [1, 2]); assert.equal(perDag(), GB, "de dagen van een import tellen niet mee");
  reeks([0.1 * GB, 0.1 * GB, 0.1 * GB, 40 * GB, 0.1 * GB]); assert.ok(perDag()! < 0.3 * GB, "één grote map is geen groei per dag");
  reeks([GB, GB, -40 * GB, GB, GB, GB]); assert.ok(perDag()! > 0 && perDag()! < GB, "één keer opruimen maakt niet dat hij niet groeit");
  reeks([-GB, -GB, -GB, -GB]); assert.equal(perDag(), 0);
});

test("de server die als eerste vol raakt telt, niet de server die het werk doet", () => {
  const a = { id: "a", naam: "Server Amsterdam", totaal: 200 * GB, vrij: 101 * GB, perDag: GB }, b = { id: "b", naam: "Server Praag", totaal: 100 * GB, vrij: 9 * GB, perDag: GB };
  assert.deepEqual([eersteVol([a, b])!.id, eersteVol([a, b])!.dagen], ["b", 8]); assert.equal(eersteVol([{ ...a, perDag: 0 }]), null); assert.equal(eersteVol([{ ...a, perDag: undefined }]), null, "een oudere versie zegt het niet");
  assert.deepEqual([eersteVol([a, b], 3 * GB)!.dagen, eersteVol([a, b], 3 * GB)!.past], [5, true]); assert.deepEqual([eersteVol([a, b], 20 * GB)!.id, eersteVol([a, b], 20 * GB)!.past], ["b", false]);
  assert.equal(eersteVol([a, b], 5 * GB)!.past, false, "het zou net passen, maar wat kan wachten stopt eerder: er blijft plek voor nieuwe mail");
  assert.equal(eersteVol([{ ...b, perDag: undefined }], 3 * GB), null, "het past, en hoe hard hij groeit weten we niet");
});

test("Gezondheid noemt de server, of past wat er nog komt", () => {
  const s = (naam: string, vrij: number, perDag?: number) => ({ id: naam, naam, totaal: 100 * GB, vrij: vrij * GB, vult: { at: 1, meest: { id: "mail" as const, bytes: 1 }, ...(perDag === undefined ? {} : { perDag: perDag * GB }) } });
  assert.equal(ruimteStraks([s("Server Amsterdam", 50, 0), s("Server Praag", 50)], 0), null);
  assert.deepEqual(ruimteStraks([s("Server Amsterdam", 90, 1), s("Server Praag", 7, 1)], 0)!.detail, "Als het zo doorgaat is Server Praag over ongeveer 6 dagen vol"); assert.equal(ruimteStraks([s("Server Amsterdam", 90, 1)], 0)!.status, "ok");
  assert.equal(ruimteStraks([s("Server Amsterdam", 2.5, 1)], 0)!.detail, "Als het zo doorgaat is de schijf binnen twee dagen vol");
  for (const [l, en] of [[[s("Server Amsterdam", 90, 1), s("Server Praag", 7, 1)], "At this rate Server Praag is full in about 6 days"], [[s("Server Amsterdam", 7, 1)], "At this rate the disk is full in about 6 days"]] as const) assert.equal(vertaalBericht("en", ruimteStraks([...l], 0)!.detail, { los: true }), en);
  const vol = ruimteStraks([s("Server Amsterdam", 90, 1), s("Server Praag", 12)], 30 * GB)!; assert.equal(vol.status, "warn"); assert.match(vol.detail, /nog ongeveer 30,0 GB.*niet op Server Praag: daar is 12,0 GB vrij/); assert.match(vertaalBericht("en", vol.detail, { los: true }), /^About 30\.0 GB is still.*Server Praag, which has 12\.0 GB free\.$/);
});

test("de leider meet zijn eigen schijf en rekent de andere servers mee; zonder cluster telt alleen deze", (t) => {
  const echt = schijfmeter.ruimte; t.after(() => { schijfmeter.ruimte = echt; }); schijfmeter.ruimte = () => ({ totaal: 100 * GB, vrij: 60 * GB }); reeks([GB, GB, GB, GB]);
  const praag = { id: "p", naam: "Server Praag", totaal: 100 * GB, vrij: 9 * GB, vult: { at: 1, meest: { id: "mail" as const, bytes: 1 }, perDag: 2 * GB } };
  assert.equal(straksCheck(undefined)!.status, "ok"); assert.equal(straksCheck({ hier: "Server Amsterdam", anderen: [praag] })!.detail, "Als het zo doorgaat is Server Praag over ongeveer 4 dagen vol");
  schijfmeter.ruimte = () => ({ totaal: 100 * GB, vrij: 5 * GB }); assert.equal(straksCheck({ hier: "Server Amsterdam", anderen: [{ ...praag, vrij: 80 * GB }] })!.detail, "Als het zo doorgaat is Server Amsterdam over ongeveer 4 dagen vol");
  schijfmeter.ruimte = () => null; assert.equal(straksCheck(undefined), null);
});

test("een import: wat er nog komt wordt minder als het binnen is, en daarna is het nul", async () => {
  assert.equal(komtNog(), 0); assert.equal(haaldeBinnen(NU - DAG), false);
  const data = Buffer.from(Array.from({ length: 30 }, (_, i) => `From x@y Mon Jan 01 00:00:00 +0000 2024\r\nMessage-ID: <v-${i}@x>\r\nSubject: v ${i}\r\nDate: Mon, 01 Jan 2024 10:00:00 +0000\r\n\r\n${"z".repeat(20_000)}\r\n\r\n`).join(""));
  const u = (await call("POST", "/api/import/uploads", { name: "v.mbox", size: data.length })).json; assert.equal(komtNog(), Math.round(data.length * 2.2)); assert.equal(komtNog(Date.now() + 3 * DAG), 0, "een vergeten upload telt niet");
  assert.equal((await call("PUT", `/api/import/uploads/${u.id}?offset=0`, data)).status, 200); assert.equal(komtNog(), Math.round(data.length * 1.2)); assert.equal(haaldeBinnen(NU - DAG), true);
  assert.equal((await call("POST", "/api/import/start", {})).status, 200); await drainImports(); for (;;) { const s = (await call("GET", "/api/import/status")).json; if (!s.running) { assert.equal(s.status, "done", s.error); break; } await new Promise((r) => setTimeout(r, 30)); }
  assert.equal(komtNog(), 0); assert.equal(haaldeBinnen(NU - DAG), true, "vandaag liep er een import"); assert.equal(haaldeBinnen(Date.now() + DAG, Date.now() + 2 * DAG), false);
  // Halverwege gepauzeerd: wat al binnen is telt niet nog eens.
  db.prepare("INSERT INTO import_uploads VALUES ('half',1,'h.mbox',1000000,1000000,?)").run(Date.now()); const { zonderArchieven } = await import("../src/opslag/onderweg.js");
  db.prepare("INSERT INTO import_jobs (id,user_id,uploads,status,progress,created,updated) VALUES ('h',1,'[\"half\"]','paused',?,?,?)").run(JSON.stringify({ had: zonderArchieven(1) - 400_000 }), Date.now(), Date.now()); assert.equal(komtNog(), 800_000);
  db.exec("DELETE FROM import_jobs; DELETE FROM import_uploads;");
});

test("oude mail die nog binnenkomt telt mee, en een postvak dat al dagen niet lukt niet", () => {
  const bron = { id: "b1", provider: "imap", address: "oud@vol.test", host: "imap.vol.test", user: "oud", password: "x", on: true, days: 0, since: null, folder: "", folders: [] };
  const zet = (lastOk: number, imported: number, klaar = false) => setSetting("mailkopie_stand_b1", JSON.stringify({ boxes: {}, counts: { imported, failed: 0 }, lastOk, progress: { done: klaar ? 1 : 0, total: 1 } }));
  setSetting("mailkopie_bronnen", JSON.stringify([bron])); zet(Date.now(), 100); assert.equal(haaldeBinnen(Date.now() + DAG, Date.now()), true); assert.equal(komtNog(), 0, "nog nooit geteld");
  setSetting("overzetten_telling", JSON.stringify({ b1: { at: 1, address: bron.address, totaal: 1100, hier: 100, bytes: 10 * GB, jaren: [], klaar: false, keus: "null:", opgehaald: 100 } }));
  assert.equal(komtNog(), 18 * GB); zet(Date.now(), 600); assert.equal(komtNog(), 9 * GB, "de helft is intussen binnen"); zet(Date.now() - 5 * DAG, 600); assert.equal(komtNog(), 0); zet(Date.now(), 1100, true); assert.equal(komtNog(), 0);
});
