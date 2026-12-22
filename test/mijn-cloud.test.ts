/** Mijn cloud (src/console/mijncloud.ts): opzetten met alleen geheimen, tegen een nep-UpCloud, nep-S3 en nep-deSEC. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deriveKey, openJson, sealJson } from "../src/cluster/crypto.js";
import { keysFor, type ClusterConfig } from "../src/cluster/config.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mijncloud-"));
const { mijnCloud, openSleutel, aangenomenNamen } = await import("../src/console/mijncloud.js");
const WW = "een-heel-lang-wachtwoord";
const BUCKET = "mijn-cloud-gegevens";

test("mijn cloud: opzetten, status, opnieuw en een ander adres", { timeout: 120_000 }, async (t) => {
  const s3 = fakeS3();
  const S3 = `http://127.0.0.1:${await s3.listening}`;
  const upc = fakeServers("up-tok", { bucket: (b) => s3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }) });
  const domeinen: string[] = [];
  const bezet = new Set(["rene.dedyn.io"]);
  const desec = http.createServer((req, res) => {
    let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => {
      const json = (s: number, x: unknown) => { res.writeHead(s, { "content-type": "application/json" }); res.end(JSON.stringify(x)); };
      if (req.headers.authorization !== "Token de-tok") return json(401, {});
      if (req.method === "GET") return json(200, domeinen.map((name) => ({ name })));
      const { name } = JSON.parse(b);
      if (bezet.has(name)) return json(400, { name: ["This domain name is unavailable."] });
      domeinen.push(name); json(201, { name });
    });
  });
  const dPort = await new Promise<number>((r) => desec.listen(0, "127.0.0.1", () => r((desec.address() as { port: number }).port)));
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  process.env.EIGEN_DESEC_URL = `http://127.0.0.1:${dPort}`;
  t.after(async () => { await s3.close(); await upc.close(); desec.close(); delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_DESEC_URL; });

  let leeft = true;
  const vragen: string[] = [], regels: string[] = [];
  const o = {
    upcloudToken: "up-tok", desecToken: "de-tok", wachtwoord: WW, eigenaar: "Rene", wachtMs: 5, maxWachtMs: 100,
    log: (s: string) => { regels.push(s); }, opslagUrl: () => S3,
    vraag: async (ip: string, host: string, pad: string, body?: any) => {
      vragen.push(`${host}${pad}`);
      if (!leeft) throw new Error("geen antwoord");
      return pad === "/api/login" ? { status: body.password === WW ? 200 : 401, json: {} } : { status: 200, json: { ok: true } };
    },
  };
  const object = (k: string) => s3.buckets.get(BUCKET)?.objects.get(k)?.at(-1)?.body ?? null;
  const laatste = () => {
    const srv = [...upc.upc.values()].at(-1);
    const node = srv.labels.label.find((l: any) => l.key === "node").value;
    const token = /JOIN_TOKEN=([0-9a-f]{64})/.exec(srv.user_data)![1];
    return { srv, cfg: openJson<ClusterConfig>(deriveKey(Buffer.from(token, "hex"), "bootstrap"), object(`bootstrap/${node}.enc`)!, "bootstrap") };
  };

  await assert.rejects(mijnCloud("opzetten", { ...o, desecToken: "" }), /DESEC_TOKEN ontbreekt/);
  await assert.rejects(mijnCloud("opzetten", { ...o, wachtwoord: "kort" }), /minstens 16/);
  assert.deepEqual(await mijnCloud("status", o), { domein: null, draait: false });
  assert.equal(upc.diensten.size, 0, "status maakt niets aan");

  // Eerste keer: eigen naam bezet, dus de tweede keuze; één server en één opslag in een ander EU-land.
  const r = await mijnCloud("opzetten", o);
  assert.deepEqual(r, { domein: "rene-cloud.dedyn.io", draait: true });
  assert.equal(upc.upc.size, 1);
  const { srv, cfg } = laatste();
  assert.equal(srv.zone, "nl-ams1");
  assert.equal(srv.plan, "2xCPU-4GB");
  assert.equal(srv.storage_devices.storage_device[0].size, 50);
  for (const geheim of ["up-tok", "de-tok", WW, cfg.masterKey!]) assert.ok(!srv.user_data.includes(geheim), "geen geheimen in het opstartscript");
  assert.equal(cfg.policy.minDataNodes, 1);
  assert.equal(cfg.policy.witnesses, 0);
  assert.equal(cfg.stores[0].country, "DE");
  assert.equal(cfg.initialSettings?.mail_from, "rene@rene-cloud.dedyn.io");
  assert.match(cfg.initialSettings!.password_hash, /^scrypt\$/);
  assert.equal(openSleutel(object("beheer/sleutel.json")!, WW), cfg.masterKey);
  const gebruikers = [...upc.diensten.values()][0].gebruikers;
  assert.equal(gebruikers.get("beheer").keys.length, 0, "tijdelijke sleutel weer weg");
  assert.deepEqual(gebruikers.get("cloud").keys.map((k: any) => k.access_key_id), [cfg.stores[0].accessKey]);
  assert.ok(!regels.join("\n").match(/dedyn|198\.51|up-tok|geheim-/), "logboek zonder adressen en sleutels");

  // Nog een keer: niets dubbel, en 'opnieuw' weigert bij een gezonde cloud.
  assert.equal((await mijnCloud("opzetten", o)).draait, true);
  assert.equal(upc.upc.size, 1);
  const manifest = { cluster: "mijn-cloud", state: "awake", term: 4, lastSeq: 9, updated: Date.now(), leader: "x", topology: [], nodes: [{ id: "x", kind: "data", provider: "upcloud", region: "nl-ams1", country: "NL", ipv4: "198.51.100.1", status: "ready" }] };
  const zetManifest = (m: object) => s3.buckets.get(BUCKET)!.objects.set("manifest.enc", [{ id: "null", body: sealJson(keysFor(cfg).manifest!, m, "manifest"), lockedUntil: 0 }]);
  zetManifest(manifest);
  await assert.rejects(mijnCloud("opnieuw", o), /draait gewoon/);
  await assert.rejects(mijnCloud("status", { ...o, wachtwoord: "een-ander-lang-wachtwoord" }), /past niet bij je bestaande cloud/);

  // Server antwoordt niet meer: vervangen en terughalen uit de back-up, met dezelfde sleutel en een hogere term.
  leeft = false;
  await assert.rejects(mijnCloud("opnieuw", o), /antwoordt nog niet/);
  assert.equal(upc.upc.size, 1);
  assert.notEqual(laatste().srv.uuid, srv.uuid);
  assert.equal(laatste().cfg.masterKey, cfg.masterKey);
  assert.equal(laatste().cfg.bootstrapTerm, 5);
  assert.equal(laatste().cfg.initialSettings, undefined, "wachtwoord en instellingen komen uit de back-up");

  // Ander adres kiezen: pas met 'opnieuw', daarna geldt het nieuwe adres.
  leeft = true;
  const ander = { ...o, domein: "vanes.dedyn.io" };
  await assert.rejects(mijnCloud("opzetten", ander), /Kies 'opnieuw'/);
  assert.equal((await mijnCloud("opnieuw", ander)).domein, "vanes.dedyn.io");
  assert.equal(laatste().cfg.domain, "vanes.dedyn.io");
  assert.equal(laatste().cfg.dns[0].zone, "vanes.dedyn.io");
  assert.equal(laatste().cfg.adminOverride?.settings.mail_from, "rene@vanes.dedyn.io");
  assert.equal((await mijnCloud("status", o)).domein, "vanes.dedyn.io", "blijft zo zonder de instelling");

  // Servers bij een andere aanbieder: hier geen tweede leider starten.
  zetManifest({ ...manifest, nodes: [{ ...manifest.nodes[0], provider: "hetzner" }] });
  upc.upc.clear();
  await assert.rejects(mijnCloud("opzetten", { ...o, domein: "vanes.dedyn.io" }), /andere aanbieder/);
  assert.equal(upc.upc.size, 0);
});

test("mijn cloud: aangenomen namen", () => {
  assert.equal(aangenomenNamen("renevanes")[0], "renevanes.dedyn.io");
  assert.equal(aangenomenNamen("")[0], "mijn-eigen-cloud.dedyn.io");
});
