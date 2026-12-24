/** Inpakken en koppelen op de schijf (src/ingepakt.ts, src/opslag/inpakken.ts): het scheelt ruimte, en niemand merkt er iets van. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import { request } from "undici";
import { DecryptStream } from "../src/cluster/crypto.js";
import { keysFor } from "../src/cluster/config.js";
import { signGet } from "../src/cluster/transport.js";
import { api, killAll, startFirstNode, waitFor } from "./helpers/cluster.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-inpakken-"));
process.env.DATA_DIR = path.join(tmp, "data");
process.env.MAIL_DOMAINS = "inpakken.test";
process.env.MAIL_FROM = "owner@inpakken.test";
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, getSetting, setSetting } = await import("../src/db.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { addFile } = await import("../src/bestanden/store.js");
const { inpakRonde, veegMee, VEEG } = await import("../src/opslag/inpakken.js");
const { schijf, wisResten } = await import("../src/opslag/schijf.js");
const { ensureLocal } = await import("../src/blobs.js");
const { pakIn } = await import("../src/ingepakt.js");
let app: Awaited<ReturnType<typeof buildApp>>, owner: string;
const DAG = 864e5, data = (rel: string) => path.join(process.env.DATA_DIR!, rel), sha = (b: Buffer | string) => crypto.createHash("sha256").update(b).digest("hex");
const get = (url: string) => app.inject({ method: "GET", url, headers: { authorization: `Bearer ${owner}` } });
const oud = (rel: string) => { const t = (Date.now() - 9 * DAG) / 1000; fs.utimesSync(data(rel), t, t); };
const brief = (naam: string, bijlage: Buffer | string, bestand = "gegevens.csv") => Buffer.from(["From: a@b.test", "To: owner@inpakken.test", `Subject: ${naam}`, `Message-ID: <${naam}@b.test>`, "MIME-Version: 1.0", "Content-Type: multipart/mixed; boundary=x", "", "--x", "", "hallo", "--x", "Content-Type: application/octet-stream", "Content-Transfer-Encoding: base64", `Content-Disposition: attachment; filename="${bestand}"`, "", Buffer.from(bijlage).toString("base64").replace(/(.{76})/g, "$1\r\n"), "--x--", ""].join("\r\n"));
const mail = async (naam: string, bijlage: Buffer | string, bestand?: string) => {
  const raw = brief(naam, bijlage, bestand), id = (await storeRawMessage(raw))!;
  return { id, raw, eml: db.prepare("SELECT raw_path FROM messages WHERE id=?").pluck().get(id) as string, bijlage: db.prepare("SELECT id, path FROM attachments WHERE message_id=?").get(id) as { id: number; path: string } };
};
/** Zet een bestand in Bestanden en geeft zijn rij. */
const bestand = (name: string, inhoud: Buffer) => { const f = path.join(tmp, name); fs.writeFileSync(f, inhoud); addFile(f, { owner: 1, parent: null, name, size: inhoud.length, sha256: sha(inhoud) }); return db.prepare("SELECT id, path FROM files ORDER BY id DESC LIMIT 1").get() as { id: number; path: string }; };

before(async () => { app = await buildApp(); setPassword("long-test-password"); owner = createToken(); });
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("oude mail en documenten worden ingepakt, en openen gaat precies zoals eerst", async () => {
  const csv = "naam;bedrag\n".repeat(20_000), m = await mail("oud", csv), nieuw = await mail("nieuw", "x;y\n".repeat(20_000)), ruis = await mail("ruis", crypto.randomBytes(60_000));
  for (const r of [m.eml, m.bijlage.path, ruis.bijlage.path]) oud(r);
  const voor = (await schijf(true)).delen.find((d) => d.id === "mail")!.bytes, r = await inpakRonde();
  assert.equal(r.ingepakt, 2); assert.ok(r.bytes > 100_000);
  for (const rel of [m.eml, m.bijlage.path]) { assert.ok(!fs.existsSync(data(rel))); assert.ok(fs.existsSync(data(rel) + ".gz")); }
  for (const rel of [nieuw.eml, nieuw.bijlage.path, ruis.bijlage.path]) assert.ok(fs.existsSync(data(rel)), "pas gebruikt, of het helpt niet");
  const s = await schijf(true), na = s.delen.find((d) => d.id === "mail")!.bytes;
  assert.equal(voor - na, r.bytes); assert.ok(Math.abs(s.gespaard - r.bytes) <= 8192, `${s.gespaard} ${r.bytes}`); assert.ok(!s.delen.some((d) => d.id === "resten"));

  const rauw = await get(`/api/mail/messages/${m.id}/raw`); assert.ok(rauw.rawPayload.equals(m.raw)); assert.ok(!fs.existsSync(data(m.eml)), "lezen laat hem ingepakt");
  const twee = await Promise.all([get(`/api/mail/attachments/${m.bijlage.id}`), get(`/api/mail/attachments/${m.bijlage.id}`)]);
  for (const b of twee) assert.equal(b.body, csv);
  assert.ok(fs.existsSync(data(m.bijlage.path))); assert.ok(!fs.existsSync(data(m.bijlage.path) + ".gz"));
  assert.equal((await inpakRonde()).ingepakt, 0, "net geopend: een week met rust");
});

test("beschadigd, in de wachtrij of net geopend: het origineel blijft staan", async () => {
  const m = await mail("veilig", "veilig;\n".repeat(9000)), abs = data(m.eml), hash = sha(m.raw);
  assert.equal(await pakIn(abs, sha("iets anders"), () => true), 0); assert.equal(await pakIn(abs, hash, () => false), 0);
  const p = pakIn(abs, hash, () => true); assert.equal(await ensureLocal(m.eml), abs); assert.equal(await p, 0); assert.ok(fs.existsSync(abs));
  db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER NOT NULL)"); db.prepare("INSERT INTO blob_queue VALUES (?, 1)").run(m.eml); oud(m.eml);
  await inpakRonde(); assert.ok(fs.existsSync(abs)); db.exec("DROP TABLE blob_queue");
  assert.deepEqual(fs.readdirSync(path.dirname(abs)).filter((f) => f.endsWith(".part")), []);
});

test("een bijlage die ook in Bestanden staat, neemt één keer ruimte in; één van de twee wissen laat de ander heel", async () => {
  const pdf = crypto.randomBytes(50_000), m = await mail("dubbel", pdf, "folder.pdf"), f = bestand("folder.pdf", pdf), rel = f.path;
  assert.notEqual(fs.statSync(data(rel)).ino, fs.statSync(data(m.bijlage.path)).ino);
  const r = await inpakRonde(); assert.equal(r.gekoppeld, 1); assert.ok(r.bytes >= 50_000);
  assert.equal(fs.statSync(data(rel)).ino, fs.statSync(data(m.bijlage.path)).ino); assert.equal((await inpakRonde()).gekoppeld, 0);
  await app.inject({ method: "DELETE", url: `/api/mail/messages/${m.id}`, headers: { authorization: `Bearer ${owner}` } }); await app.inject({ method: "DELETE", url: `/api/mail/messages/${m.id}`, headers: { authorization: `Bearer ${owner}` } });
  assert.ok(!fs.existsSync(data(m.bijlage.path))); assert.ok((await get(`/api/bestanden/${f.id}/inhoud/x`)).rawPayload.equals(pdf));
});

test("wissen en resten kennen ook ingepakte bestanden, en een andere server veegt mee", async () => {
  const m = await mail("weg", "weg;\n".repeat(9000)); oud(m.eml); await inpakRonde(); assert.ok(fs.existsSync(data(m.eml) + ".gz"));
  assert.equal(await wisResten(Date.now() + 2 * DAG), 0);
  const los = sha("los"), rest = `mail/raw/${los.slice(0, 2)}/${los}.eml`; fs.mkdirSync(path.dirname(data(rest)), { recursive: true }); fs.writeFileSync(data(rest) + ".gz", zlib.gzipSync("x".repeat(5000)));
  assert.equal(await veegMee(Date.now() + 2 * DAG), 0); assert.ok(fs.existsSync(data(rest) + ".gz"), "niemand vroeg erom");
  setSetting(VEEG, String(Date.now())); assert.ok(getSetting(VEEG)); assert.ok(await veegMee(Date.now() + 2 * DAG) > 0);
  assert.ok(!fs.existsSync(data(rest) + ".gz")); assert.ok(fs.existsSync(data(m.eml) + ".gz")); assert.equal(await veegMee(Date.now() + 2 * DAG), 0);
  const { wisBerichten } = await import("../src/mail/store.js"); wisBerichten([m.id]); assert.ok(!fs.existsSync(data(m.eml) + ".gz"));
});

test("in een cluster: een ingepakt bestand telt als aanwezig, en gaat gewoon uitgepakt naar een andere server en naar de opslag", { timeout: 180_000 }, async (t) => {
  const h = await startFirstNode(path.join(tmp, "cluster"), { minDataNodes: 1, witnesses: 0 }), url = h.cfg.advertise.apiUrl!, map = path.join(h.first.dir, "data");
  t.after(() => killAll(h));
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const { execFileSync } = await import("node:child_process"), PW = "wachtwoord-voor-de-proef";
  const token: string = await waitFor("inloggen", async () => { execFileSync(process.execPath, ["--import", "tsx", "src/setPassword.ts", PW], { env: { ...process.env, DATA_DIR: map }, stdio: "pipe" }); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const inhoud = Buffer.from("regel;\n".repeat(5000)), f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), "lijst.csv");
  const j = await (await fetch(`${url}/api/bestanden/upload`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f })).json() as any;
  const rel = `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}`, abs = path.join(map, rel), opslag = path.join(tmp, "cluster", "store-replica", "blobs", rel);
  await waitFor("in de opslag", () => fs.existsSync(opslag));
  const pak = () => { fs.writeFileSync(abs + ".gz", zlib.gzipSync(inhoud)); fs.rmSync(abs); };
  pak();
  const r = await request(`${h.cfg.advertise.clusterUrl}/cluster/blob?p=${encodeURIComponent(rel)}&t=${signGet(keysFor(h.cfg).cluster, rel)}`); assert.equal(r.statusCode, 200);
  const stukken: Buffer[] = []; for await (const c of r.body.pipe(new DecryptStream(keysFor(h.cfg).blobs!))) stukken.push(c as Buffer);
  assert.ok(Buffer.concat(stukken).equals(inhoud));
  // Een beschadigd ingepakt bestand komt terug uit de opslag.
  pak(); fs.writeFileSync(abs + ".gz", "kapot, en langer dan achttien bytes");
  const terug = await fetch(`${url}/api/bestanden/${j[0].id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); assert.ok(Buffer.from(await terug.arrayBuffer()).equals(inhoud));
});
