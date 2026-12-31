/**
 * Mail die je binnenhaalt en al jaren oud is, telt hier meteen als oud: anders staat je hele oude postvak eerst drie maanden op de schijf van elke
 * server. Nieuwe post telt altijd als nieuw, wat een afzender ook als datum opgeeft. En een reserve ruimt tijdens het binnenhalen ook op.
 */
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "oudemail-"));
Object.assign(process.env, { NODE_ENV: "test", DATA_DIR: tmp, MAIL_DOMAINS: "oud.test", MAIL_FROM: "rene@oud.test" });
const { db, getSetting, setSetting } = await import("../src/db.js");
await import("../src/server.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { EncryptStream, encryptedSize } = await import("../src/cluster/crypto.js");
const { S3Store } = await import("../src/cluster/stores.js");
const { Elders } = await import("../src/cluster/verdelen.js");
const { fetchBlob, verdeel } = await import("../src/cluster/service/bestanden.js");
const { VANZELF } = await import("../src/opslag/vanzelf.js");
const { storeRawMessage } = await import("../src/mail/store.js");
const { connectImap, pullBox } = await import("../src/mail/ophalen.js");
const { importGmailMbox } = await import("../src/import/gmail.js");
const { newProgress, processTakeout } = await import("../src/import/takeout.js");
const { alOud } = await import("../src/opslag/gebruik.js");
const { fakeS3 } = await import("./helpers/fake-s3.js");
const { freePort } = await import("./helpers/cluster.js");
const { ZipArchive } = await import("archiver");
const hoodiecrow = (await import("hoodiecrow-imap")).default as (o: unknown) => any;

const DAG = 864e5, MB = 1024 ** 2, TOEN = Date.parse("2012-03-04T10:00:00Z"), sleutel = crypto.randomBytes(32), s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`;
let mist = false, leider = true;
runtime.isLeader = () => leider; runtime.featureMissing = () => mist; runtime.featuresBlocked = () => null;
db.exec("CREATE TABLE IF NOT EXISTS blob_queue (rel TEXT PRIMARY KEY, added INTEGER NOT NULL)");
const statfs = fs.statfsSync;
after(async () => { fs.statfsSync = statfs; await s3.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { mist = false; leider = true; setSetting("opslag_opties", ""); for (const t of ["attachments", "messages", "files", "blob_queue", "bestand_gebruik"]) db.exec(`DELETE FROM ${t}`); });

/** Een mail met een bijlage. */
const mail = (id: string, datum: number, bijlage = crypto.randomBytes(MB * 1.5)) => Buffer.from(`Message-ID: <${id}@daar.test>\r\nFrom: Piet <piet@daar.test>\r\nTo: rene@oud.test\r\nSubject: ${id}\r\nDate: ${new Date(datum).toUTCString().replace("GMT", "+0000")}\r\nMIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="g"\r\n\r\n--g\r\nContent-Type: text/plain\r\n\r\nHoi\r\n--g\r\nContent-Type: application/octet-stream; name="film.bin"\r\nContent-Disposition: attachment; filename="film.bin"\r\nContent-Transfer-Encoding: base64\r\n\r\n${bijlage.toString("base64").replace(/.{76}/g, "$&\r\n")}\r\n--g--\r\n`);
const paden = (id: string) => { const m = db.prepare("SELECT id, raw_path FROM messages WHERE message_id = ?").get(`<${id}@daar.test>`) as { id: number; raw_path: string }; return [m.raw_path, ...db.prepare("SELECT path FROM attachments WHERE message_id = ?").pluck().all(m.id) as string[]]; };
const laatst = (rel: string) => db.prepare("SELECT laatst FROM bestand_gebruik WHERE rel = ?").pluck().get(rel) as number | undefined;
const beide = (id: string) => paden(id).map(laatst);

test("binnengehaald telt de datum van de mail, voor het bericht en de bijlage; gewone post telt als nieuw", async () => {
  await storeRawMessage(mail("oud", TOEN), { oud: true }); assert.deepEqual(beide("oud"), [TOEN, TOEN]);
  await storeRawMessage(mail("post", TOEN), { inbound: true }); assert.deepEqual(beide("post"), [undefined, undefined], "een afzender kan elke datum opgeven");
  await storeRawMessage(mail("klein", TOEN, Buffer.from("x")), { oud: true }); assert.deepEqual(beide("klein"), [undefined, undefined], "klein gaat nooit van de server: dat hoeft niet onthouden");
  await storeRawMessage(mail("laat", TOEN), { oud: true, datum: Date.now() - 5000 }); assert.deepEqual(beide("laat"), [undefined, undefined], "daar pas net binnen");
  await storeRawMessage(mail("later", TOEN), { oud: true, datum: TOEN + 400 * DAG }); assert.deepEqual(beide("later"), [TOEN + 400 * DAG, TOEN + 400 * DAG], "bij twijfel de nieuwste");
  setSetting("opslag_opties", JSON.stringify({ oud: false })); await storeRawMessage(mail("uit", TOEN), { oud: true }); assert.deepEqual(beide("uit"), [undefined, undefined], "uitgezet bij Slim bewaren"); setSetting("opslag_opties", "");
  mist = true; await storeRawMessage(mail("mist", TOEN), { oud: true }); assert.deepEqual(beide("mist"), [undefined, undefined], "nog niet elke server kent dit");
});

test("dezelfde bijlage vaker: de nieuwste mail telt, en wat hier al stond blijft zoals het was", async () => {
  const film = crypto.randomBytes(MB * 1.5), rel = () => paden("a")[1];
  await storeRawMessage(mail("a", TOEN, film), { oud: true }); await storeRawMessage(mail("b", TOEN + 50 * DAG, film), { oud: true }); assert.equal(laatst(rel()), TOEN + 50 * DAG);
  await storeRawMessage(mail("c", TOEN - 50 * DAG, film), { oud: true }); assert.equal(laatst(rel()), TOEN + 50 * DAG);
  await storeRawMessage(mail("d", Date.now(), film), { inbound: true }); assert.ok(Date.now() - laatst(rel())! < 60_000, "vandaag opnieuw gekregen: weer nieuw");

  const twee = crypto.randomBytes(MB * 1.5); await storeRawMessage(mail("e", Date.now(), twee), { inbound: true }); await storeRawMessage(mail("f", TOEN, twee), { oud: true });
  assert.equal(laatst(paden("f")[1]), undefined, "de bijlage kwam hier al met een nieuwe mail"); assert.equal(laatst(paden("f")[0]), TOEN, "het bericht zelf is wel oud");
  const dubbel = `files/ab/${"a".repeat(64)}`, zet = (naam: string) => db.prepare("INSERT INTO files (user_id, name, size, sha256, path, created, updated) VALUES (1,?,1,'a',?,1,1)").run(naam, dubbel);
  zet("een"); zet("twee"); alOud(dubbel, TOEN); assert.equal(laatst(dubbel), undefined, "zo ging het bij Bestanden al");
});

test("uit een back-up van Google: een mailbox en losse berichten", async () => {
  const mbox = path.join(tmp, "alles.mbox"); fs.writeFileSync(mbox, Buffer.concat([Buffer.from("From 1@xxx Sun Mar 04 10:00:00 +0000 2012\r\n"), mail("mbox", TOEN), Buffer.from("\r\n")]));
  assert.equal((await importGmailMbox(mbox)).added, 1); assert.deepEqual(beide("mbox"), [TOEN, TOEN]);
  const z = new ZipArchive(), zip = path.join(tmp, "takeout.zip"); z.append(mail("los", TOEN), { name: "Takeout/Mail/los.eml" }); await new Promise<void>((r) => { z.pipe(fs.createWriteStream(zip)).on("close", () => r()); void z.finalize(); });
  await processTakeout([{ path: zip, name: "takeout.zip" }], tmp, newProgress(), () => {}); assert.deepEqual(beide("los"), [TOEN, TOEN]);
});

test("uit een ander postvak: de oude mail is oud, en wat daar daarna binnenkomt is nieuw", async () => {
  const imap = hoodiecrow({ users: { rene: { password: "geheim" } }, storage: { INBOX: { messages: [{ raw: mail("imap", TOEN), internaldate: "04-Mar-2012 10:00:00 +0000" }] } } }), port = await freePort();
  await new Promise<void>((r) => imap.listen(port, r));
  const client = await connectImap({ host: "127.0.0.1", port, secure: false, user: "rene", password: "geheim" }); let state: any = null;
  const haal = () => pullBox(client, { path: "INBOX", state, save: (s) => { state = structuredClone(s); }, since: null, counts: { imported: 0, failed: 0 }, options: () => ({}), stop: () => false });
  try {
    await haal(); assert.deepEqual(beide("imap"), [TOEN, TOEN]);
    imap.appendMessage("INBOX", [], "04-Mar-2012 10:00:00 +0000", mail("vers", TOEN).toString("latin1")); await haal(); assert.deepEqual(beide("vers"), [undefined, undefined]);
  } finally { await client.logout().catch(() => {}); await new Promise<void>((r) => imap.close(() => r())); }
});

test("een reserve met 10% vrij komt tijdens het binnenhalen vanzelf boven 15%, en houdt nieuwe mail", async () => {
  const configs = [["scaleway-nl-ams", "replica", "nl-ams"], ["scaleway-fr-par-backup", "backup", "fr-par"]].map(([name, purpose, region]) => ({ name, type: "s3", purpose, region, endpoint, bucket: name, accessKey: "a", secretKey: "b" }) as import("../src/cluster/stores.js").StoreConfig);
  for (const c of configs) await new S3Store(c).createBucket(c.purpose === "backup");
  // Alles kwam op de hoofdserver binnen en staat in allebei de opslagplaatsen.
  for (let i = 0; i < 6; i++) await storeRawMessage(mail(`oud${i}`, TOEN), { oud: true }); await storeRawMessage(mail("nieuw", Date.now()), { inbound: true });
  const ids = [...Array(6).keys()].map((i) => `oud${i}`), rels = [...ids, "nieuw"].flatMap(paden);
  for (const rel of rels) for (const c of configs) { const b = fs.readFileSync(path.join(tmp, rel)); await new S3Store(c).put(`blobs/${rel}`, Readable.from([b]).pipe(new EncryptStream(sleutel)), encryptedSize(b.length)); }
  db.exec("DELETE FROM blob_queue"); setSetting(VANZELF, JSON.stringify({ stand: "aan", vanaf: 1 }));

  const dir = path.join(tmp, "reserve"), timers: Record<string, number> = { verdeel: Date.now() }; fs.mkdirSync(dir);
  const vol = () => rels.reduce((n, rel) => n + (fs.statSync(path.join(dir, rel), { throwIfNoEntry: false })?.size ?? 0), 0), totaal = rels.reduce((n, rel) => n + fs.statSync(path.join(tmp, rel)).size, 0) / 0.9, vrij = () => 1 - vol() / totaal;
  fs.statfsSync = ((d: string) => (d === dir ? { bsize: 1, blocks: totaal, bavail: totaal - vol(), bfree: totaal - vol() } : statfs(d))) as typeof fs.statfsSync;
  leider = false;
  const reserve = { db, dataDir: dir, timers, elders: new Elders(dir), stores: configs.map((c) => new S3Store(c)), bronnen: [], cfg: { stores: configs, providers: {} }, keys: { blobs: sleutel, cluster: sleutel }, self: { id: "n2" }, raft: { isLeader: () => false, leader: () => null, members: [], role: "follower" }, verdeelt: false, verdeling: null, fetching: new Map(), inArchief: new Map(), zoektocht: { gevonden() {}, nergens() {}, heeftNiet() {} },
    getSetting, setSettingRaw: setSetting, referencedBlobs: async () => rels, due: (w: string, ms: number) => { if ((timers[w] ?? 0) + ms > Date.now()) return false; timers[w] = Date.now(); return true; }, verdeelNu() { timers.verdeel = 0; }, haalOp() {}, event() {}, gewonePrijs: () => null, nodes: () => [] } as any;
  for (const rel of rels) assert.equal(await fetchBlob(reserve, rel), true);
  assert.ok(vrij() < 0.11, `vooraf ${vrij()}`); assert.equal(timers.verdeel, 0, "de volgende ronde wacht geen zes uur");
  verdeel(reserve); for (let i = 0; reserve.verdeelt && i < 200; i++) await new Promise((r) => setTimeout(r, 50));
  assert.ok(vrij() > 0.15, `daarna ${vrij()}`); assert.ok(paden("nieuw").every((rel) => fs.existsSync(path.join(dir, rel))), "nieuwe mail blijft op de server");
  const terug = paden("oud0")[1]; assert.equal(await fetchBlob(reserve, terug), true); assert.deepEqual(fs.readFileSync(path.join(dir, terug)), fs.readFileSync(path.join(tmp, terug)), "en oude mail opent nog");
});
