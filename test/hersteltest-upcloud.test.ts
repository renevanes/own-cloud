/**
 * 'hersteltest-upcloud': je cloud terughalen uit alleen de kopie bij UpCloud, met alleen het token van UpCloud en de noodsleutel. De herstelproef
 * draait echt, als los proces zoals op de tijdelijke server; UpCloud en zijn opslag zijn nagebootst. En 'terug-uit-upcloud': hetzelfde, maar dan echt.
 */
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";
import { api, freePort } from "./helpers/cluster.js";

const root = path.resolve(import.meta.dirname, ".."), base = fs.mkdtempSync(path.join(os.tmpdir(), "hersteltest-upcloud-"));
process.env.DATA_DIR = path.join(base, "cloud"); process.env.DISABLE_IMAP = "1";
const { db } = await import("../src/db.js");
const { entriesAfter, installReplication, lastSeq, setLease, setTerm } = await import("../src/cluster/changelog.js");
const { makeSnapshot, uploadSegment } = await import("../src/cluster/backup.js");
const { readManifest, recoverAdminConfig, saveAdminCopy } = await import("../src/cluster/admin.js"), { UpCloudProvider } = await import("../src/cluster/adapters/upcloud.js");
const { DEFAULT_POLICY, keysFor } = await import("../src/cluster/config.js");
const { encryptBuffer, sealJson } = await import("../src/cluster/crypto.js");
const { openOpdracht } = await import("../src/cluster/herstelproef.js");
const { makeStore } = await import("../src/cluster/stores.js");
const { mijnCloud } = await import("../src/console/mijncloud.js"), { SLEUTEL, verpakSleutel } = await import("../src/console/mijncloud-basis.js");
const { ProefFout } = await import("../src/console/hersteltest.js");

const NOOD = "een-noodsleutel-van-genoeg-tekens", KOPIE = "mijn-cloud-kopie", POST = "mijn-cloud-proef";
const s3 = fakeS3(), s3Url = `http://127.0.0.1:${await s3.listening}`;
const leeg = () => ({ lock: false, versioning: false, retentionDays: 0, objects: new Map() });
const upc = fakeServers("up-tok", { bucket: (b) => s3.buckets.set(b, leeg()), bucketWeg: (b) => s3.buckets.delete(b) });
process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
delete process.env.EIGEN_SCW_API;

/** Wat het opstartscript op een echte server doet: de herstelproef, of je cloud zelf, met de links uit de user-data. */
const poorten = new Map<string, number>(), clouds: ChildProcess[] = [], adresVan = (s: any) => s.ip_addresses.ip_address[0].address as string;
const startCloud = async (s: any) => {
  const env = Object.fromEntries([...s.user_data.matchAll(/^(NODE_ID|BOOTSTRAP_URL|JOIN_TOKEN)=(.*)$/gm)].map((m: string[]) => [m[1], m[2]])), http = await freePort(), dir = path.join(base, s.uuid);
  fs.mkdirSync(dir); poorten.set(adresVan(s), http);
  const log = fs.openSync(path.join(dir, "log"), "a");
  clouds.push(spawn(process.execPath, ["--import", "./scripts/ts.mjs", path.join(root, "src/main.ts")], { cwd: root, detached: true, stdio: ["ignore", log, log],
    env: { ...process.env, ...env, DATA_DIR: dir, HTTP_PORT: String(http), SMTP_PORT: String(await freePort()), CLUSTER_PORT: String(await freePort()), CLUSTER_CONFIG: "", CLUSTER_FAST: "1" } }));
};
const proeven: { s: any; k: ChildProcess; opdracht: ReturnType<typeof openOpdracht> }[] = [];
let bij: (s: any) => void = () => {};
const wachter = setInterval(() => {
  for (const s of upc.upc.values()) {
    if (s.gestart) continue;
    s.gestart = true; bij(s);
    const env = Object.fromEntries([...s.user_data.matchAll(/^(PROEF_URL|PROEF_TOKEN)=(.*)$/gm)].map((m: string[]) => [m[1], m[2]]));
    if (!env.PROEF_URL) { void startCloud(s); continue; }
    const dir = path.join(base, s.uuid), pad = decodeURIComponent(new URL(env.PROEF_URL).pathname).split("/").slice(2).join("/"); fs.mkdirSync(dir);
    const log = fs.openSync(path.join(dir, "log"), "a");
    proeven.push({ s, opdracht: openOpdracht(env.PROEF_TOKEN, s3.buckets.get(POST)!.objects.get(pad)!.at(-1)!.body!),
      k: spawn(process.execPath, ["--import", "./scripts/ts.mjs", path.join(root, "src/cluster/herstelproef.ts")], { cwd: root, detached: true, stdio: ["ignore", log, log], env: { ...process.env, ...env, DATA_DIR: dir, CLUSTER_CONFIG: "" } }) });
  }
}, 50);
after(async () => {
  clearInterval(wachter); db.close();
  for (const k of [...proeven.map((p) => p.k), ...clouds]) try { process.kill(-k.pid!, "SIGKILL"); } catch { /* al klaar */ }
  await s3.close(); await upc.close(); fs.rmSync(base, { recursive: true, force: true });
});

/** Een cloud met mail en een foto, waarvan de laatste mail pas na de volledige back-up kwam. */
const masterKey = crypto.randomBytes(32).toString("hex"), keys = keysFor({ masterKey });
const kopie = { name: "upcloud-kopie", type: "s3" as const, purpose: "backup" as const, endpoint: s3Url, region: "europe-2", bucket: KOPIE, accessKey: "van-de-cloud", secretKey: "x" };
const blob = async (rel: string, inhoud: Buffer) => { await makeStore(kopie).put(`blobs/${rel}`, await encryptBuffer(keys.blobs!, inhoud)); return rel; };
const sha = (b: Buffer) => crypto.createHash("sha256").update(b).digest("hex");
const mail = async (n: number) => {
  const raw = Buffer.from(`From: a@voorbeeld.nl\r\nTo: b@voorbeeld.nl\r\nSubject: Mail ${n}\r\nMessage-ID: <m${n}@voorbeeld.nl>\r\n\r\nHallo ${n}\r\n`);
  db.prepare("INSERT INTO messages(message_id,thread_key,folder,labels,to_addrs,cc_addrs,subject,date,raw_path,size,user_id) VALUES (?,?,'inbox','[]','[]','[]',?,?,?,?,1)")
    .run(`m${n}`, `m${n}`, `Mail ${n}`, 1_500_000_000_000 + n, await blob(`mail/raw/${sha(raw)}.eml`, raw), raw.length);
};
const manifest = (over = {}) => makeStore(kopie).put("manifest.enc", sealJson(keys.manifest!, { cluster: "mijn-cloud", state: "awake", term: 1, lastSeq: lastSeq(db), updated: Date.now(), leader: "n-1", nodes: [], topology: [], ...over }, "manifest"));

const regels: string[] = [];
const gemeld: any[] = [];
const o = { meld: async (u: any) => { gemeld.push(u); }, upcloudToken: "up-tok", wachtwoord: "", noodsleutel: NOOD, wachtMs: 50, maxWachtMs: 60_000, log: (s: string) => { regels.push(s); }, opslagUrl: () => s3Url,
  vraag: async () => { throw new Error("de echte cloud mag niets merken"); } };
/** Alles wat er staat, met de versie erbij: een bestand dat opnieuw geschreven is valt ook op. */
const inhoud = (b: string) => [...s3.buckets.get(b)!.objects].map(([k, v]) => `${k} ${v.map((x) => x.id)}`).sort();
const opgeruimd = () => {
  assert.equal([...upc.upc.values()].length, 0, "geen tijdelijke server over");
  assert.ok(!s3.buckets.has(POST), "geen postvak over");
  for (const d of upc.diensten.values()) for (const [naam, g] of d.gebruikers) assert.deepEqual(g.keys, [], `geen sleutel over van ${naam}`);
};

test("je cloud komt terug uit alleen de kopie bij UpCloud", { timeout: 180_000 }, async (t) => {
  await assert.rejects(mijnCloud("hersteltest-upcloud", o), /nog geen kopie bij UpCloud/);
  assert.equal(upc.diensten.size, 0, "een test zet niets klaar");
  upc.diensten.set("dienst-1", { dienst: { uuid: "dienst-1", name: "eigen-cloud-mijn-cloud", region: "europe-2", operational_state: "running", endpoints: [{ domain_name: "nep.upcloudobjects.com", mode: "api", type: "public" }] },
    buckets: ["mijn-cloud-gegevens", KOPIE], gebruikers: new Map(), haperde: true });
  for (const b of ["mijn-cloud-gegevens", KOPIE]) s3.buckets.set(b, leeg());

  installReplication(db); setTerm(db, 1); setLease(db, Date.now() + 600_000);
  for (let n = 1; n <= 40; n++) await mail(n);
  const foto = Buffer.from("89504e470d0a1a0a", "hex");
  db.prepare("INSERT INTO photos(filename,path,mime,size,sha256,taken_at,added,user_id) VALUES ('a.png',?,'image/png',?,?,1,1,1)").run(await blob(`photos/${sha(foto)}.png`, foto), foto.length, sha(foto));
  const vol = await makeSnapshot(db, keys.db!, base); await makeStore(kopie).put(vol.key, vol.open(), vol.size); vol.cleanup();
  const na = lastSeq(db);
  await mail(41);
  await uploadSegment([makeStore(kopie)], keys.db!, entriesAfter(db, na));
  await saveAdminCopy({ cluster: "mijn-cloud", domain: "mijn.voorbeeld.nl", masterKey, stores: [kopie], providers: {}, image: { ref: "ghcr.io/voorbeeld/cloud:latest" } } as any);
  await makeStore(kopie).put(SLEUTEL, verpakSleutel(masterKey, NOOD));
  await manifest();

  await t.test("alles compleet, en de kopie en de oude opslag blijven zoals ze zijn", async () => {
    const voor = inhoud(KOPIE); let lezer = "";
    bij = () => { lezer = upc.diensten.get("dienst-1").gebruikers.get("proef-lezen").keys[0].access_key_id; };
    const r = await mijnCloud("hersteltest-upcloud", o).catch((e) => { for (const p of proeven) console.error(fs.readFileSync(path.join(base, p.s.uuid, "log"), "utf8").slice(-3000)); console.error(e.details); throw e; });
    bij = () => {};
    assert.equal(r.draait, true);
    assert.deepEqual(inhoud(KOPIE), voor); assert.deepEqual(inhoud("mijn-cloud-gegevens"), []);
    // De server kreeg een sleutel die alleen kan lezen, en geen andere opslag dan de kopie.
    const { s, opdracht } = proeven[0];
    assert.deepEqual(upc.diensten.get("dienst-1").gebruikers.get("proef-lezen").policies, [{ name: "ECSS3ReadOnlyAccess" }]);
    assert.deepEqual([opdracht.store.bucket, opdracht.store.accessKey], [KOPIE, lezer]);
    assert.ok(!s.user_data.includes(masterKey) && !s.user_data.includes(NOOD) && !s.user_data.includes("geheim-"));
    assert.equal(s.zone, "de-fra1", "naast de opslag"); assert.ok(s.storage_devices.storage_device[0].size >= 50);
    assert.ok(!s.labels.label.some((l: any) => l.value === "mijn-cloud"), "hoort niet bij je cloud");
    const tekst = r.gezondheid!.join("\n");
    // De uitslag voor in de app, met de aantallen erbij; die staan niet in het openbare logboek.
    const [u] = gemeld; assert.deepEqual([gemeld.length, u.opslag, u.ok, u.stap, u.totaal, u.mist, u.stuk, u.inhoud], [1, "upcloud-kopie", true, "klaar", 42, 0, 0, { mails: 41, afspraken: 0, fotos: 1, bestanden: 0 }]); assert.ok(u.eind > u.begin && u.tot <= u.eind && !("run" in u));
    assert.match(tekst, new RegExp(`stand ${lastSeq(db)},`)); assert.match(tekst, /bestanden 42, ontbreken 0, beschadigd 0/); assert.match(tekst, /^mail: 41$/m);
    assert.ok(regels.some((x) => /Alles wat je echte cloud om .* had, zit erin/.test(x)));
    assert.ok(!regels.join("\n").replace(/\d+:\d+:\d+/g, "").match(/\b42\b|\b41\b|voorbeeld/), "geen aantallen en adressen in het openbare logboek");
    opgeruimd();
  });

  await t.test("een andere noodsleutel, een achterlopende kopie en een kapot bestand vallen op", async () => {
    await assert.rejects(mijnCloud("hersteltest-upcloud", { ...o, noodsleutel: "een-heel-andere-noodsleutel" }), /NOODSLEUTEL past niet/);
    assert.equal(proeven.length, 1, "dan ook geen server"); opgeruimd();

    const objecten = s3.buckets.get(KOPIE)!.objects, weg = [...objecten.keys()].filter((k) => k.startsWith("blobs/mail/"))[3], bewaard = objecten.get(weg)!;
    objecten.delete(weg);
    await assert.rejects(mijnCloud("hersteltest-upcloud", o), (e) => {
      assert.ok(e instanceof ProefFout); assert.match(e.message, /ontbreken bestanden/); assert.ok(!e.message.includes("mail/raw"));
      assert.match(e.details.join("\n"), new RegExp(`Ontbreekt: ${weg.slice(6)}`)); return true;
    });
    opgeruimd();
    objecten.set(weg, bewaard); assert.deepEqual([gemeld.length, gemeld[1].ok, gemeld[1].stap, gemeld[1].mist], [2, false, "bestanden", 1]);

    await manifest({ lastSeq: lastSeq(db) + 5 });
    await assert.rejects(mijnCloud("hersteltest-upcloud", o), /laatste wijzigingen ontbreken/); opgeruimd(); assert.deepEqual([gemeld[2].ok, gemeld[2].stap, gemeld[2].mist], [false, "achter", 0]);
  });

  await t.test("alles weg: je cloud komt met de noodsleutel terug uit de kopie, maar nooit naast een die nog leeft", async () => {
    // Hoe het bij jou staat: hoofdcloud bij Scaleway, reserve bij UpCloud, en opslag bij Scaleway die niet meer antwoordt.
    const nodes = [{ id: "n-1", kind: "data", provider: "scaleway", ipv4: "192.0.2.1", status: "ready" }, { id: "n-2", kind: "data", provider: "upcloud", ipv4: "192.0.2.2", status: "ready" }];
    await manifest({ nodes, term: 7 });
    const weg = { ...kopie, name: "scaleway-nl-ams-backup", endpoint: "http://127.0.0.1:1", bucket: "weg" };
    await makeStore(kopie).put("admin-config.enc", sealJson(keys.manifest!, { cluster: "mijn-cloud", domain: "mijn.voorbeeld.nl", masterKey, clusterPort: 7946, stores: [weg, kopie], providers: { scaleway: { secretKey: "x" } }, dns: [], policy: DEFAULT_POLICY, appEnv: {}, console: {}, image: { ref: "ghcr.io/voorbeeld/cloud:latest" } }, "admin-config"));
    const oud = await new UpCloudProvider({ token: "up-tok" }).create({ cluster: "mijn-cloud", nodeId: "n-2", kind: "data", region: "de-fra1", size: "1xCPU-2GB", userData: "" });
    upc.upc.get(oud.serverId).gestart = true;
    const stil = { ...o, stilMs: 0, webserver: async () => false, vraag: async (ip: string, _h: string, pad: string, body?: unknown) => { if (!poorten.has(ip)) throw new Error("geen antwoord"); return api(`http://127.0.0.1:${poorten.get(ip)}`, pad, { method: body ? "POST" : "GET", body }); } };

    await assert.rejects(mijnCloud("terug-uit-upcloud", { ...stil, vraag: async (ip) => { if (ip !== "192.0.2.1") throw new Error("weg"); return { status: 200, json: {} }; } }), /antwoordt gewoon/);
    await assert.rejects(mijnCloud("terug-uit-upcloud", { ...stil, stilMs: undefined }), /schreef om .* nog in de kopie/);
    assert.deepEqual([...upc.upc.keys()], [oud.serverId], "de oude server staat er nog, en er kwam niets bij");

    const r = await mijnCloud("terug-uit-upcloud", stil).catch((e) => { for (const s of upc.upc.values()) if (fs.existsSync(path.join(base, s.uuid, "log"))) console.error(fs.readFileSync(path.join(base, s.uuid, "log"), "utf8").slice(-3000)); throw e; });
    assert.equal(r.draait, true, regels.slice(-6).join("\n"));
    assert.ok(!upc.upc.has(oud.serverId), "de oude server kan nooit meer mee gaan leiden");
    assert.ok([...upc.schijven.values()].some((s) => s.title === "mijn-cloud oude schijf"), "zijn schijf is bewaard");
    // Alles is er weer: ook de mail van na de volledige back-up. De nieuwe cloud schrijft verder in de kopie.
    const nieuw = path.join(base, [...upc.upc.keys()][0], "eigen-cloud.sqlite"), daar = new Database(nieuw, { readonly: true });
    assert.equal(daar.prepare("SELECT COUNT(*) FROM messages").pluck().get(), 41); daar.close();
    const m = (await readManifest({ masterKey, stores: [kopie] } as any))!;
    assert.ok(m.term >= 27 && m.nodes.length === 1 && m.nodes[0].provider === "upcloud");
    const c = await recoverAdminConfig(masterKey, kopie);
    assert.deepEqual([c.stores.map((s) => s.name), Object.keys(c.providers)], [["upcloud-kopie"], ["upcloud"]]);

    // De andere acties kijken nu naar deze stand, niet naar de oude opslag van vroeger.
    await mijnCloud("status", { ...stil, domein: "mijn.voorbeeld.nl" }).then((x) => assert.equal(x.draait, true));
    await assert.rejects(mijnCloud("terug-uit-upcloud", stil), /antwoordt gewoon/);
    for (const d of upc.diensten.values()) assert.deepEqual(d.gebruikers.get("terughalen").keys, []);
  });
});
