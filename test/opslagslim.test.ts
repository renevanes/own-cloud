/** Slimmer bewaren: op gebruik, zelf kiezen, en ingepakt in de opslag. De regels zelf, en een echte server met een nagebootste opslag. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import Database from "better-sqlite3";
import { DecryptStream, EncryptStream, encryptedSize } from "../src/cluster/crypto.js";
import { ingepakt } from "../src/cluster/klein.js";
import { TEMPO, magVanServer, per100, soortVan, tempoBij, teVerplaatsen, wachtdagen, type Lijsten } from "../src/cluster/lagen.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { vasteBestanden } from "../src/opslag/vast.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const DAG = 864e5, MB = 1024 ** 2, nu = Date.now(), F = "files/ab/" + "a".repeat(64);
const werk: StoreConfig = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" }, kopie: StoreConfig = { name: "scaleway-fr-par-backup", type: "s3", purpose: "backup", region: "fr-par" };
const base = fs.mkdtempSync(path.join(os.tmpdir(), "slim-")); test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const door = async (b: Buffer, ...s: NodeJS.ReadWriteStream[]) => { const uit: Buffer[] = []; await pipeline([Readable.from([b]), ...s, async (bron: AsyncIterable<Buffer>) => { for await (const c of bron) uit.push(c); }] as never); return Buffer.concat(uit); };

test("per soort kiezen gaat voor het profiel, en de besparing volgt de prijzen van je eigen opslag", () => {
  assert.deepEqual(["mail/raw/ab/x.eml", "mail/attachments/ab/x", "photos/originals/2020/01/x.jpg", F, "photos/thumbs/ab/x.webp"].map(soortVan), ["mail", "mail", "fotos", "bestanden", null]);
  assert.equal(tempoBij({ wijze: "profiel", dagen: 30 }, TEMPO[2]), TEMPO[2]); assert.equal(tempoBij({ wijze: "snel", dagen: 30 }, TEMPO[3]), null);
  assert.deepEqual(tempoBij({ wijze: "archief", dagen: 90 }, null), { dagen: 90, backup: "archief" });
  const prijs = () => 0.016, twee = [werk, kopie];
  assert.equal(per100({ dagen: 90, backup: "archief" }, twee, prijs).scheelt!.toFixed(2), "2.14"); assert.equal(per100(null, twee, prijs).scheelt, 0); assert.equal(per100({ dagen: 90, backup: "archief" }, twee, () => null).scheelt, null);
});

test("vaak gebruikt blijft langer, groot gaat eerder, en zonder slim telt alleen de tijd", () => {
  const g = (dagen: number) => ({ laatst: nu, dagen });
  assert.deepEqual([wachtdagen(90, MB, undefined, true), wachtdagen(90, 2e8, undefined, true), wachtdagen(90, 2e8, g(3), true), wachtdagen(90, MB, g(12), true), wachtdagen(90, 2e8, g(12), false)], [90, 45, 180, 360, 90]);
  const l: Lijsten = new Map([[werk.name, new Map([[F, { key: F, size: MB, at: nu - DAG }]])], ["b", new Map([[F, { key: F, size: MB }]])]]);
  const doe = (gebruik?: { laatst: number; dagen: number }) => teVerplaatsen(() => TEMPO[2], werk, l, { nu, alle: [werk, { ...kopie, name: "b" }], gebruikt: () => null, gebruik: () => gebruik, slim: true }).length;
  assert.equal(doe(), 0, "net binnen"); assert.equal(doe({ laatst: nu - 100 * DAG, dagen: 0 }), 1, "net binnen, maar elders al lang niet geopend"); assert.equal(doe({ laatst: nu - 100 * DAG, dagen: 5 }), 0, "vaak gebruikt");
});

test("een keuze op een map geldt voor alles erin, tot iets daaronder zelf kiest; snel wint", () => {
  const db = new Database(":memory:"); db.exec("CREATE TABLE files (id INTEGER PRIMARY KEY, parent_id INTEGER, path TEXT); CREATE TABLE opslag_vast (file_id INTEGER PRIMARY KEY, user_id INTEGER, wijze TEXT)");
  assert.equal(vasteBestanden(db).size, 0);
  db.exec(`INSERT INTO files VALUES (1,NULL,NULL),(2,1,NULL),(3,1,'a'),(4,2,'b'),(5,2,'c'),(6,NULL,'d'),(7,NULL,'a'); INSERT INTO opslag_vast VALUES (1,1,'goedkoop'),(2,1,'snel'),(5,1,'goedkoop'),(7,1,'snel')`);
  assert.deepEqual([...vasteBestanden(db)].sort(), [["a", "snel"], ["b", "snel"], ["c", "goedkoop"]]);
});

test("ingepakt en dan versleuteld: komt precies zo terug, en knoeien valt op", async () => {
  const key = crypto.randomBytes(32), tekst = Buffer.from(Array.from({ length: 120_000 }, (_, i) => `regel ${i} van een document met tekst\n`).join("")), abs = path.join(base, "tekst"); fs.writeFileSync(abs, tekst);
  const k = (await ingepakt(abs, `files/ab/${sha(tekst)}`, tekst.length, path.join(base, "tmp")))!; assert.ok(k.size < tekst.length / 3);
  const dicht = await door(fs.readFileSync(k.file), new EncryptStream(key, true)); assert.equal(dicht.length, encryptedSize(k.size));
  assert.ok((await door(dicht, new DecryptStream(key))).equals(tekst));
  assert.ok((await door(await door(tekst, new EncryptStream(key)), new DecryptStream(key))).equals(tekst), "gewoon blijft gewoon");
  const om = Buffer.from(dicht); om.write("EC1\n"); await assert.rejects(door(om, new DecryptStream(key)), "doen alsof het niet ingepakt is");
  await assert.rejects(door(dicht.subarray(0, dicht.length - 9), new DecryptStream(key)));
  const foto = crypto.randomBytes(2 * MB); fs.writeFileSync(abs, foto); assert.equal(await ingepakt(abs, `files/ab/${sha(foto)}`, foto.length, path.join(base, "tmp")), null, "wat niet kleiner wordt blijft zoals het is");
  assert.equal(await ingepakt(abs, F, foto.length, path.join(base, "tmp")), null);
  const l: Lijsten = new Map([["a", new Map([[F, { key: F, size: 40 }]])], ["b", new Map([[F, { key: F, size: 100 }]])]]); assert.equal(magVanServer(l, F, 100), false); assert.equal(magVanServer(l, F, 100, 40), true);
});

test("op een echte server: per soort, per map, ingepakt, en in het scherm te volgen", { timeout: 240_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "wachtwoord-voor-de-proef", stores = [werk, kopie].map((s, i): StoreConfig => ({ ...s, endpoint, bucket: ["werk", "kopie"][i], accessKey: "a", secretKey: "b" }));
  await new S3Store(stores[0]).createBucket(false); await new S3Store(stores[1]).createBucket(true);
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0 }, stores); t.after(async () => { killAll(h); await s3.close(); });
  const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const doe = async (pad: string, body?: unknown, method = body ? "PUT" : "GET") => { const r = await api(url, pad, { method, token, timeout: 60_000, body }); assert.equal(r.status, 200, r.text); return r.json; };
  const stuur = async (naam: string, inhoud: Buffer, map?: number) => {
    const f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
    const r = await fetch(`${url}/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": crypto.randomUUID() }, body: f }), j = await r.json() as any;
    assert.ok(j[0]?.id, JSON.stringify(j)); return { id: j[0].id as number, rel: `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}` };
  };
  const obj = (bucket: string, rel: string) => s3.buckets.get(bucket)!.objects.get(`blobs/${rel}`)?.at(-1), S = "/api/cluster/opslagsoorten", hier = (rel: string) => fs.existsSync(path.join(data, rel)), dagen = 90;
  const oudMaken = (rel: string) => fs.utimesSync(path.join(data, rel), (nu - 200 * DAG) / 1000, (nu - 200 * DAG) / 1000);

  // Bestanden goedkoop, mail snel, foto's zoals het profiel (dat er niet is). Tegelijk inpakken in de opslag.
  await doe(S, { fotos: { wijze: "profiel", dagen }, mail: { wijze: "snel", dagen }, bestanden: { wijze: "goedkoop", dagen } }); await doe(`${S}/opties`, { opslagInpakken: true });
  const map = (await doe("/api/bestanden/map", { naam: "Altijd bij de hand" }, "POST")).id as number; await doe(`/api/bestanden/${map}/opslag`, { keuze: "snel" });
  const tekst = Buffer.from(Array.from({ length: 80_000 }, () => `${crypto.randomInt(1e6)} een regel tekst in een document\n`).join("")), a = await stuur("verslag.txt", tekst), b = await stuur("vast.bin", crypto.randomBytes(2 * MB), map);
  await waitFor("in beide", () => ["werk", "kopie"].every((x) => obj(x, a.rel) && obj(x, b.rel)));
  assert.equal(obj("kopie", a.rel)!.klasse, "ONEZONE_IA"); assert.equal(obj("kopie", b.rel)!.klasse, undefined, "deze map blijft snel");
  oudMaken(a.rel); oudMaken(b.rel);
  await waitFor("van de server", () => !hier(a.rel)); assert.ok(hier(b.rel));
  const waar = await doe(`/api/bestanden/${a.id}/opslag`); assert.equal(waar.server, false); assert.equal(waar.dagen, 90); assert.deepEqual(waar.opslagen.map((x: any) => x.naam), stores.map((s) => s.name));
  assert.deepEqual((await doe(`/api/bestanden/${b.id}/opslag`)).van, { naam: "Altijd bij de hand", keuze: "snel" });

  // De hersteltest leest ook wat ingepakt is.
  assert.ok([200, 202].includes((await api(url, "/api/cluster/jobs", { method: "POST", token, body: { type: "drill" } })).status));
  const proef = await waitFor("hersteltest", async () => { const j = (await api(url, "/api/cluster/status", { token })).json?.jobs?.find((x: any) => x.type === "drill"); return ["done", "failed"].includes(j?.status) && j; }, 60_000); assert.equal(proef.status, "done", proef.error);

  const r = await fetch(`${url}/api/bestanden/${a.id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }); assert.ok(Buffer.from(await r.arrayBuffer()).equals(tekst), "openen haalt hem terug"); assert.ok(hier(a.rel));
  const g = (await doe(`/api/bestanden/${a.id}/opslag`)).gebruik; assert.equal(g.dagen, 1); assert.ok(g.laatst > nu);
  oudMaken(a.rel); await new Promise((x) => setTimeout(x, 7000)); assert.ok(hier(a.rel), "net door iemand geopend: de datum op de schijf doet er dan niet toe");

  const s = await doe(S); assert.equal(s.klein, 1); assert.equal(s.opties.opslagInpakken, true); assert.equal(s.gemeten, 1);
  assert.deepEqual(s.soorten.map((x: any) => x.wijze), ["profiel", "snel", "goedkoop"]); assert.deepEqual(s.soorten[2].wacht, { gewoon: 90, groot: 45, soms: 180, vaak: 360 });
  assert.deepEqual(s.log.map((x: any) => [x.wat, x.naar]), [["vast", "snel"], ["opslagInpakken", "aan"], ["mail", "snel"], ["bestanden", "goedkoop:90"]]); assert.deepEqual(s.vast.map((x: any) => x.naam), ["Altijd bij de hand"]);
  assert.ok(s.stand.opslag[1].soorten.bestanden.zuinig > 0);
  assert.equal((await api(url, S, { method: "PUT", token, body: { fotos: { wijze: "gratis", dagen }, mail: { wijze: "snel", dagen }, bestanden: { wijze: "snel", dagen } } })).status, 400);
});
