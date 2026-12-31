/** Bestanden archiveren: de regels, en een echte server met een nagebootste opslag waar iets uit het archief halen even duurt. */
import { test } from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import sharp from "sharp";
import { NOG_EVEN, laagBijSchrijven, magVanServer, rijp, teVerplaatsen, type Lijsten, type Tempo } from "../src/cluster/lagen.js";
import { S3Store, type StoreConfig } from "../src/cluster/stores.js";
import { gekozen, gekozenVoor, keuzeVoor } from "../src/opslag/vast.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { api, killAll, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const DAG = 864e5, MB = 1024 ** 2, nu = Date.now(), F = "files/ab/" + "a".repeat(64);
const werk: StoreConfig = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" }, kopie: StoreConfig = { name: "scaleway-fr-par-backup", type: "s3", purpose: "backup", region: "fr-par" }, upcloud: StoreConfig = { name: "upcloud-kopie", type: "s3", purpose: "backup", region: "europe-1" };
const base = fs.mkdtempSync(path.join(os.tmpdir(), "archief-")); test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const ARCHIEF: Tempo = { dagen: NOG_EVEN, backup: "zuinig", sinds: nu - DAG }, DIEP: Tempo = { dagen: NOG_EVEN, backup: "archief", sinds: nu - DAG, diep: true };

test("gearchiveerd gaat meteen, en wat daarna weer open was blijft nog een week", () => {
  const g = (laatst: number) => ({ laatst, dagen: 12 });
  assert.deepEqual([rijp(ARCHIEF, MB, undefined, nu, nu, true), rijp(ARCHIEF, MB, g(nu - 2 * DAG), nu, nu, true), rijp(ARCHIEF, MB, g(nu - DAG / 2), 0, nu, true), rijp(ARCHIEF, MB, g(nu - DAG / 2), 0, nu + 8 * DAG, true)], [true, true, false, true]);
});

test("diep mag overal in het archief en opent dan niet meteen; gewoon archiveren nooit", () => {
  const alle = [werk, kopie, upcloud];
  assert.deepEqual(alle.map((s) => laagBijSchrijven(DIEP, s, alle, F, MB)), ["gewoon", "archief", "gewoon"]);
  assert.deepEqual([kopie, { ...kopie, name: "scaleway-nl-ams-backup", region: "nl-ams" }].map((s, _i, l) => laagBijSchrijven(DIEP, s, l, F, MB)), ["archief", "archief"]);
  assert.equal(laagBijSchrijven(DIEP, kopie, [kopie], F, MB), "gewoon", "met één opslag niet");
  const l = (a: string | undefined, b: string | undefined): Lijsten => new Map([[werk.name, new Map([[F, { key: F, size: MB, klasse: a, at: nu }]])], [kopie.name, new Map([[F, { key: F, size: MB, klasse: b }]])]]);
  assert.equal(magVanServer(l("GLACIER", "GLACIER"), F, MB), false); assert.equal(magVanServer(l("GLACIER", "GLACIER"), F, MB, undefined, true), true);
  assert.equal(magVanServer(new Map([...l("GLACIER", "GLACIER")].slice(1)), F, MB, undefined, true), false, "altijd twee kopieën, ook diep");
  const naar = (t: Tempo | null | undefined, klasse?: string, nodig = true) => teVerplaatsen(() => t, werk, l(klasse, undefined), { nu, alle: [werk, kopie], gebruikt: () => null, slim: true, nodig: () => nodig }).map((w) => w.naar);
  assert.deepEqual([naar(ARCHIEF), naar(DIEP), naar(DIEP, "ONEZONE_IA"), naar(DIEP, "GLACIER"), naar(ARCHIEF, "ONEZONE_IA")], [["zuinig"], ["archief"], ["archief"], [], []]);
  assert.deepEqual([naar(undefined, "GLACIER"), naar(ARCHIEF, "GLACIER"), naar(null, "GLACIER"), naar(undefined, "GLACIER", false)], [["gewoon"], ["gewoon"], ["gewoon"], []], "niet meer diep: eruit, maar niet als het bestand weg is");
  assert.deepEqual(teVerplaatsen(() => DIEP, werk, new Map([...l(undefined, undefined)].slice(0, 1)), { nu, alle: [werk, kopie], gebruikt: () => null }), [], "nooit als enige kopie");
});

test("de snelste keuze wint, en diep kan alleen als iedereen met deze inhoud dat koos", () => {
  const db = new Database(":memory:"); db.exec(`CREATE TABLE files (id INTEGER PRIMARY KEY, parent_id INTEGER, path TEXT, name TEXT, size INTEGER, sha256 TEXT); CREATE TABLE opslag_vast (file_id INTEGER PRIMARY KEY, user_id INTEGER, wijze TEXT);
    CREATE TABLE opslag_archief (file_id INTEGER PRIMARY KEY, user_id INTEGER, sinds INTEGER, door TEXT); CREATE TABLE archief_beeld (sha256 TEXT PRIMARY KEY, path TEXT);
    INSERT INTO files VALUES (1,NULL,NULL,'Oud',0,NULL),(2,1,NULL,'Toch niet',0,NULL),(3,1,'a','a.bin',9,'a'),(4,2,'b','b.bin',9,'b'),(5,1,'c','c.bin',9,'c'),(6,NULL,'c','kopie van c',9,'c'),(7,1,'d','d.jpg',9,'d'),(8,1,'e','e.bin',9,'e'),(9,NULL,'e','e.bin',9,'e');
    INSERT INTO opslag_vast VALUES (1,1,'diep'),(2,1,'gewoon'),(9,1,'snel'); INSERT INTO opslag_archief VALUES (1,1,1000,'zelf')`);
  const uit = () => Object.fromEntries([...gekozen(db)].map(([rel, k]) => [rel, k.wijze]));
  assert.deepEqual(uit(), { a: "diep", b: "gewoon", c: "archief", d: "archief", e: "snel" }, "een foto wacht tot zijn voorbeeld bewaard is");
  db.exec("INSERT INTO archief_beeld VALUES ('d', 'files/thumbs/d.webp')"); assert.equal(uit().d, "diep"); assert.equal(gekozen(db).get("a")!.sinds, 1000);
  assert.deepEqual(["a", "b", "c", "e"].map((r) => gekozenVoor(db, r)?.wijze), ["diep", "gewoon", "archief", "snel"]);
  const van = keuzeVoor(db); assert.deepEqual([van(3), van(4)?.wijze, van(6), van(null)], [{ wijze: "diep", van: 1, sinds: 1000 }, "gewoon", undefined, undefined]);
  db.exec("UPDATE opslag_vast SET wijze = 'iets nieuws' WHERE file_id = 1"); assert.equal(uit().a, "goedkoop", "een keuze van een nieuwere versie");
});

test("op een echte server: vooraf zien, archiveren, terughalen en er weer uit", { timeout: 240_000 }, async (t) => {
  const s3 = fakeS3(), endpoint = `http://127.0.0.1:${await s3.listening}`, PW = "wachtwoord-voor-de-proef", stores = [werk, kopie].map((s, i): StoreConfig => ({ ...s, endpoint, bucket: ["werk", "kopie"][i], accessKey: "a", secretKey: "b" }));
  await new S3Store(stores[0]).createBucket(false); await new S3Store(stores[1]).createBucket(true); s3.st.terugMs = 6000;
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0 }, stores); t.after(async () => { killAll(h); await s3.close(); });
  const url = h.cfg.advertise.apiUrl!, data = path.join(h.first.dir, "data");
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const vraag = (pad: string, body?: unknown, method = body ? "POST" : "GET") => api(url, pad, { method, token, timeout: 60_000, body }), doe = async (pad: string, body?: unknown, method?: string) => { const r = await vraag(pad, body, method); assert.equal(r.status, 200, r.text); return r.json; };
  const stuur = async (naam: string, inhoud: Buffer, map?: number) => {
    // Nog niet bevestigd op een drukke machine: hetzelfde verzoek nog eens, met hetzelfde nummer (net als `api`).
    const nummer = crypto.randomUUID(), zet = async () => { const f = new FormData(); f.append("file", new Blob([new Uint8Array(inhoud)]), naam);
      return await (await fetch(`${url}/api/bestanden/upload${map ? `?map=${map}` : ""}`, { method: "POST", headers: { authorization: `Bearer ${token}`, "idempotency-key": nummer }, body: f })).json() as any; };
    let j = await zet(); for (const tot = Date.now() + 20_000; j.uncertain && Date.now() < tot; j = await zet()) await new Promise((klaar) => setTimeout(klaar, 300));
    assert.ok(j[0]?.id, JSON.stringify(j)); return { id: j[0].id as number, rel: `files/${sha(inhoud).slice(0, 2)}/${sha(inhoud)}`, inhoud };
  };
  const obj = (bucket: string, rel: string) => s3.buckets.get(bucket)!.objects.get(`blobs/${rel}`)?.at(-1), hier = (rel: string) => fs.existsSync(path.join(data, rel)), A = "/api/bestanden/archief";
  const lees = (id: number) => fetch(`${url}/api/bestanden/${id}/inhoud/x`, { headers: { authorization: `Bearer ${token}` } }), nieuweMap = async (naam: string, map?: number) => (await doe("/api/bestanden/map", { naam, ...(map ? { map } : {}) })).id as number;
  const rij = async (map: number, id: number) => (await doe(`/api/bestanden?map=${map}`)).items.find((f: any) => f.id === id);

  const oud = await nieuweMap("Oud"), samen = await nieuweMap("Samen", oud), groot = await stuur("groot.bin", crypto.randomBytes(2 * MB), oud), klein = await stuur("klein.txt", Buffer.from("kort"), oud), deel = await stuur("deel.bin", crypto.randomBytes(2 * MB), samen);
  const foto = await stuur("foto.jpg", await sharp(crypto.randomBytes(900 * 900 * 3), { raw: { width: 900, height: 900, channels: 3 } }).jpeg({ quality: 100 }).toBuffer(), oud);
  await doe("/api/security/file-links", { open: true, password: PW }); await doe(`/api/bestanden/${samen}/links`, { dagen: 7 });
  await waitFor("in beide", () => [groot, deel, foto].every((f) => obj("werk", f.rel) && obj("kopie", f.rel)));

  // Vooraf: wat je deelt telt apart, en diep scheelt meer.
  const v = await doe(`${A}/vooraf`, { ids: [oud, groot.id] });
  assert.deepEqual([v.kan.diep, v.kan.werk, v.gedeeld, v.zonder.aantal, v.met.aantal, v.zonder.klein], [true, true, 1, 3, 4, 1]); assert.equal(v.zonder.server, 2 * MB + foto.inhoud.length);
  assert.ok(v.zonder.diep.scheelt > v.zonder.archief.scheelt && v.zonder.archief.scheelt > 0); assert.ok(v.zonder.diep.terug > 0);
  assert.equal((await vraag(A, { ids: [samen], wijze: "archief" })).status, 409, "alleen gedeeld: eerst zelf ja zeggen");

  // Archief: van de server, goedkoper in de werkopslag, en openen kan gewoon.
  const r = await doe(A, { ids: [oud], wijze: "archief" }); assert.deepEqual([r.aantal, r.overgeslagen], [3, 1]);
  await waitFor("gearchiveerd", () => !hier(groot.rel) && obj("werk", groot.rel)!.klasse === "ONEZONE_IA"); assert.ok(hier(klein.rel)); assert.ok(hier(deel.rel)); assert.equal(obj("werk", deel.rel)!.klasse, undefined, "wat je deelt blijft staan");
  assert.deepEqual((await rij(oud, groot.id)).opslag, { wijze: "archief", ver: true }); assert.equal((await rij(oud, samen)).opslag, undefined);
  const waar = await doe(`/api/bestanden/${groot.id}/opslag`); assert.deepEqual([waar.opent, waar.archief, waar.van], ["ophalen", "archief", { naam: "Oud", keuze: "archief" }]); assert.ok(waar.opslagen[0].kosten > 0);
  assert.ok(Buffer.from(await (await lees(groot.id)).arrayBuffer()).equals(groot.inhoud)); assert.ok(hier(groot.rel), "openen haalt hem terug, en dan blijft hij even");

  // Diep: ook de back-up van nieuwe bestanden. Dan is wachten nodig, en gebeurt er niets tot je erom vraagt.
  await doe(A, { ids: [oud], wijze: "diep" }); const nieuw = await stuur("nieuw.bin", crypto.randomBytes(2 * MB), oud);
  await waitFor("diep", () => [groot, foto, nieuw].every((f) => !hier(f.rel) && obj("werk", f.rel)?.klasse === "GLACIER"), 60_000); assert.equal(obj("kopie", nieuw.rel)!.klasse, "GLACIER");
  assert.equal((await fetch(`${url}/api/bestanden/${foto.id}/mini`, { headers: { authorization: `Bearer ${token}` } })).status, 200); assert.ok(hier(`files/thumbs/${sha(foto.inhoud).slice(0, 2)}/${sha(foto.inhoud)}.webp`), "het voorbeeld blijft");
  assert.equal((await doe(`/api/bestanden/${groot.id}/opslag`)).opent, "ophalen", "de oude back-up leest nog meteen");
  const dicht = await lees(nieuw.id); assert.equal(dicht.status, 409); assert.match(((await dicht.json()) as any).error, /diepe archief/); assert.equal(obj("kopie", nieuw.rel)!.terug, undefined, "terughalen kost geld: nooit vanzelf");
  const wacht = await doe(`/api/bestanden/${nieuw.id}/opslag`); assert.equal(wacht.opent, "wachten"); assert.ok(wacht.terugKost > 0); assert.equal(wacht.komt, null);

  // Terughalen: je ziet dat het loopt, en daarna staat het klaar.
  assert.deepEqual(await doe(`${A}/terug`, { ids: [nieuw.id] }), { klaar: 0, komt: 1 }); assert.equal((await rij(oud, nieuw.id)).opslag.komt, true);
  const loopt = (await doe(A)).terug[0]; assert.deepEqual([loopt.aantal, loopt.klaar, loopt.naam], [1, 0, "nieuw.bin"]);
  await waitFor("terug", () => hier(nieuw.rel), 40_000); assert.ok(Buffer.from(await (await lees(nieuw.id)).arrayBuffer()).equals(nieuw.inhoud)); await waitFor("klaar", async () => (await doe(A)).terug[0].klaar === 1);
  assert.deepEqual((await rij(oud, nieuw.id)).opslag, { wijze: "diep" }, "het blijft in het archief");

  // Dezelfde inhoud ergens anders: dan wacht niemand meer.
  await stuur("kopie.bin", foto.inhoud); await waitFor("uit het diepe archief", () => obj("werk", foto.rel)!.klasse !== "GLACIER", 60_000);

  const lijst = await doe(A); assert.deepEqual(lijst.items.map((i: any) => [i.naam, i.wijze, i.door, i.aantal]), [["Oud", "diep", "zelf", 4]]);
  await doe(`${A}/terug`, { ids: [oud], blijvend: true }); await waitFor("er weer uit", () => [groot, foto, nieuw].every((f) => hier(f.rel) && obj("werk", f.rel)!.klasse !== "GLACIER"), 40_000);
  assert.deepEqual((await doe(A)).items, []); assert.equal((await rij(oud, groot.id)).opslag, undefined); assert.equal((await vraag(`${A}/terug`, { ids: [oud], blijvend: true })).status, 409);
});
