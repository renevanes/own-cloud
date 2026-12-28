/** Mijn cloud (src/console/mijncloud.ts): opzetten met alleen geheimen, tegen een nep-UpCloud, nep-S3 en nep-deSEC. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { deriveKey, openJson, sealJson } from "../src/cluster/crypto.js";
import { keysFor, type ClusterConfig } from "../src/cluster/config.js";
import { caddyfile } from "../src/cluster/cloudinit.js";
import { fakeS3 } from "./helpers/fake-s3.js";
import { fakeServers } from "./helpers/fake-servers.js";

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "mijncloud-"));
const { mijnCloud } = await import("../src/console/mijncloud.js"), { openSleutel } = await import("../src/console/mijncloud-basis.js");
const WW = "een-heel-lang-wachtwoord";
const BUCKET = "mijn-cloud-gegevens";

test("mijn cloud: opzetten, status, opnieuw en een ander adres", { timeout: 120_000 }, async (t) => {
  const s3 = fakeS3();
  const S3 = `http://127.0.0.1:${await s3.listening}`;
  let faaltNu = () => false;
  const upc = fakeServers("up-tok", { bucket: (b) => s3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }), vernieuwFaalt: () => faaltNu() });
  const domeinen = ["vanes.nl"];
  const desec = http.createServer((req, res) => {
    const goed = req.headers.authorization === "Token de-tok";
    res.writeHead(goed ? 200 : 401, { "content-type": "application/json" });
    res.end(JSON.stringify(goed ? domeinen.map((name) => ({ name })) : {}));
  });
  const dPort = await new Promise<number>((r) => desec.listen(0, "127.0.0.1", () => r((desec.address() as { port: number }).port)));
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  process.env.EIGEN_DESEC_URL = `http://127.0.0.1:${dPort}`;
  t.after(async () => { await s3.close(); await upc.close(); desec.close(); delete process.env.EIGEN_UPCLOUD_API; delete process.env.EIGEN_DESEC_URL; });

  let leeft = true, web = false;
  const vragen: string[] = [], regels: string[] = [];
  const o = {
    upcloudToken: "up-tok", desecToken: "de-tok", wachtwoord: WW, webserver: async () => web, wachtMs: 5, maxWachtMs: 100,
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

  await assert.rejects(mijnCloud("opzetten", { ...o, upcloudToken: "" }), /UPCLOUD_TOKEN ontbreekt/);
  await assert.rejects(mijnCloud("opzetten", { ...o, wachtwoord: "kort" }), /minstens 16/);
  assert.deepEqual(await mijnCloud("status", o), { domein: null, draait: false });
  assert.equal(upc.diensten.size, 0, "status maakt niets aan");

  // Eerste keer: het enige domein bij deSEC; één server en één opslag in een ander EU-land.
  const r = await mijnCloud("opzetten", o);
  assert.deepEqual(r, { domein: "vanes.nl", draait: true });
  assert.equal(upc.upc.size, 1);
  const { srv, cfg } = laatste();
  assert.equal(srv.zone, "nl-ams1");
  assert.equal(srv.plan, "2xCPU-4GB");
  assert.equal(srv.storage_devices.storage_device[0].size, 50);
  for (const geheim of ["up-tok", "de-tok", WW, cfg.masterKey!]) assert.ok(!srv.user_data.includes(geheim), "geen geheimen in het opstartscript");
  assert.equal(cfg.policy.minDataNodes, 1);
  assert.equal(cfg.policy.witnesses, 0);
  assert.equal(cfg.stores[0].country, "DE");
  assert.equal(cfg.initialSettings?.mail_from, "rene@vanes.nl");
  assert.match(cfg.initialSettings!.password_hash, /^scrypt\$/);
  assert.equal(openSleutel(object("beheer/sleutel.json")!, { wachtwoord: WW }), cfg.masterKey);
  const gebruikers = [...upc.diensten.values()][0].gebruikers;
  assert.equal(gebruikers.get("beheer").keys.length, 0, "tijdelijke sleutel weer weg");
  assert.deepEqual(gebruikers.get("cloud").keys.map((k: any) => k.access_key_id), [cfg.stores[0].accessKey]);
  assert.ok(!regels.join("\n").match(/vanes|198\.51|up-tok|geheim-/), "logboek zonder adressen en sleutels");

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
  domeinen.push("mijn.vanes.nl");
  const ander = { ...o, domein: "mijn.vanes.nl" };
  await assert.rejects(mijnCloud("opzetten", ander), /Kies 'opnieuw'/);
  assert.equal((await mijnCloud("opnieuw", ander)).domein, "mijn.vanes.nl");
  assert.equal(laatste().cfg.domain, "mijn.vanes.nl");
  assert.equal(laatste().cfg.dns[0].zone, "mijn.vanes.nl");
  assert.equal(laatste().cfg.adminOverride?.settings.mail_from, "rene@mijn.vanes.nl");
  assert.equal((await mijnCloud("status", o)).domein, "mijn.vanes.nl", "blijft zo zonder de instelling");

  // Noodknop voor de firewall van UpCloud.
  const vuur = () => laatste().srv;
  await mijnCloud("firewall-dicht", { ...o, domein: "mijn.vanes.nl" });
  assert.equal(vuur().firewall, "on");
  await mijnCloud("status", o);
  assert.ok(regels.includes("✓ De firewall bij UpCloud staat dicht"));
  await mijnCloud("firewall-open", { ...o, domein: "mijn.vanes.nl" });
  assert.equal(vuur().firewall, "off");

  // Vernieuwen: dezelfde server en hetzelfde adres, een nieuwe versleutelde schijf, en de oude blijft tot je hem weghaalt.
  const mijn = { ...o, domein: "mijn.vanes.nl" }, oud = laatste(), oudeSchijf = oud.srv.storage_devices.storage_device[0].storage, adres = oud.srv.ip_addresses.ip_address[0].address;
  zetManifest({ ...manifest, nodes: [{ ...manifest.nodes[0], ipv4: adres }], topology: [{ kind: "data", provider: "upcloud", region: "nl-ams1", size: "2xCPU-4GB" }] });
  faaltNu = () => true;
  await assert.rejects(mijnCloud("vernieuwen", mijn), /de oude schijf zit er weer in/);
  assert.equal(laatste().srv.storage_devices.storage_device[0].storage, oudeSchijf);
  assert.equal(laatste().srv.state, "started");
  // De echte API weigert vaak de eerste poging en doet het daarna wel.
  let nogWeigeren = 1;
  faaltNu = () => nogWeigeren-- > 0;
  await mijnCloud("vernieuwen", mijn);
  assert.equal(upc.upc.size, 1);
  const nieuw = laatste();
  assert.equal(nieuw.srv.uuid, oud.srv.uuid);
  assert.equal(nieuw.srv.state, "started");
  assert.notEqual(nieuw.cfg.nodeId, oud.cfg.nodeId);
  assert.equal(nieuw.cfg.advertise.ipv4, adres);
  assert.equal(nieuw.cfg.selfInfo?.serverId, oud.srv.uuid);
  assert.equal(nieuw.cfg.bootstrapTerm, manifest.term + 20);
  assert.equal(nieuw.cfg.masterKey, cfg.masterKey);
  assert.equal(nieuw.srv.labels.label.find((l: any) => l.key === "cluster").value, "mijn-cloud");
  assert.equal(upc.schijven.get(nieuw.srv.storage_devices.storage_device[0].storage).encrypted, "yes");
  assert.equal(upc.schijven.get(oudeSchijf).title, "mijn-cloud oude schijf");
  await assert.rejects(mijnCloud("vernieuwen", mijn), /oude-schijf-weg/);
  leeft = false;
  await assert.rejects(mijnCloud("oude-schijf-weg", mijn), /blijft de oude schijf/);
  leeft = true;
  await mijnCloud("oude-schijf-weg", mijn);
  assert.ok(!upc.schijven.has(oudeSchijf));
  assert.ok(upc.schijven.has(nieuw.srv.storage_devices.storage_device[0].storage), "de schijf in gebruik blijft");
  // Te oude back-up: niets aanraken.
  zetManifest({ ...manifest, updated: Date.now() - 3600e3, nodes: [{ ...manifest.nodes[0], ipv4: adres }] });
  await assert.rejects(mijnCloud("vernieuwen", mijn), /ouder dan tien minuten/);
  assert.equal(laatste().srv.state, "started");

  // Servers bij een andere aanbieder: hier geen tweede leider starten.
  zetManifest({ ...manifest, nodes: [{ ...manifest.nodes[0], provider: "hetzner" }] });
  upc.upc.clear();
  await assert.rejects(mijnCloud("opzetten", { ...o, domein: "mijn.vanes.nl" }), /andere aanbieder/);
  assert.equal(upc.upc.size, 0);
});

test("mijn cloud: zonder deSEC, met één eigen DNS-regel", { timeout: 60_000 }, async (t) => {
  const s3 = fakeS3();
  const S3 = `http://127.0.0.1:${await s3.listening}`;
  const upc = fakeServers("up-tok", { bucket: (b) => s3.buckets.set(b, { lock: false, versioning: false, retentionDays: 0, objects: new Map() }) });
  process.env.EIGEN_UPCLOUD_API = `http://127.0.0.1:${await upc.listening}/upc`;
  t.after(async () => { await s3.close(); await upc.close(); delete process.env.EIGEN_UPCLOUD_API; });
  let certificaat = false;
  const regels: string[] = [];
  const o = { upcloudToken: "up-tok", wachtwoord: WW, wachtMs: 5, maxWachtMs: 200, log: (s: string) => { regels.push(s); }, opslagUrl: () => S3, webserver: async () => true,
    vraag: async () => { if (!certificaat) throw new Error("geen certificaat"); return { status: 200, json: {} }; } };
  await assert.rejects(mijnCloud("opzetten", o), /CLOUD_DOMEIN/);
  assert.equal(upc.upc.size, 0);
  const met = { ...o, domein: "mijn.esape.nl" };
  assert.deepEqual(await mijnCloud("opzetten", met), { domein: "mijn.esape.nl", draait: false, wachtOpDns: true });
  assert.match(regels.join("\n"), /A-record/);
  const srv = [...upc.upc.values()][0];
  const node = srv.labels.label.find((l: any) => l.key === "node").value;
  const token = /JOIN_TOKEN=([0-9a-f]{64})/.exec(srv.user_data)![1];
  const cfg = openJson<ClusterConfig>(deriveKey(Buffer.from(token, "hex"), "bootstrap"), s3.buckets.get(BUCKET)!.objects.get(`bootstrap/${node}.enc`)!.at(-1)!.body!, "bootstrap");
  assert.deepEqual(cfg.dns, []);
  assert.ok(!caddyfile(cfg)!.includes("tls {"), "certificaat over poort 80, zonder DNS-sleutel");

  // DNS-regel later gezet: herstarten haalt meteen het certificaat, zonder de server te vervangen.
  const adres = srv.ip_addresses.ip_address[0].address;
  assert.equal((await mijnCloud("herstarten", { ...met, zoekAdres: async () => ["192.0.2.1"] })).wachtOpDns, true);
  assert.equal(srv.herstart, undefined, "eerst de DNS-regel");
  const goed = { ...met, zoekAdres: async () => [adres] };
  await mijnCloud("status", goed);
  assert.match(regels.at(-1)!, /De DNS-regel klopt/);
  assert.equal((await mijnCloud("herstarten", { ...goed, vraag: async () => { if (!srv.herstart) throw new Error("geen certificaat"); return { status: 200, json: {} }; } })).draait, true);
  assert.equal(srv.herstart, 1);
  certificaat = true;
  await assert.rejects(mijnCloud("herstarten", goed), /draait gewoon/);
  const st = await mijnCloud("status", met);
  assert.equal(st.draait, true);
  assert.match(st.ip!, /^198\.51\.100\./, "het IP-adres komt terug voor de DNS-regel, maar niet in het logboek");
  assert.ok(!regels.join("\n").includes(st.ip!));

  // Bijwerken via het webadres: inloggen, opdracht geven, wachten tot de nieuwe versie draait, en weer uitloggen.
  const stand = (current: string, extra = {}) => ({ update: { current, mode: "auto", window: [3, 5], failed: null, running: null, ...extra } });
  const cloud = (standen: any[], update = { status: 200, json: {} as any }) => {
    const paden: string[] = [];
    return { paden, vraag: async (_ip: string, _host: string, pad: string, body?: any, token?: string) => {
      paden.push(pad);
      if (pad === "/healthz") return { status: 200, json: { ok: true } };
      if (pad === "/api/login/info") return { status: 200, json: { version: "1.56" } };
      if (pad === "/api/login") return body.password === WW ? { status: 200, json: { token: "tok" } } : { status: 401, json: {} };
      assert.equal(token, "tok", pad);
      if (pad === "/api/cluster/update") return update;
      if (pad === "/api/logout") return { status: 200, json: {} };
      const s = standen.length > 1 ? standen.shift() : standen[0];
      if (!s) throw new Error("even weg");
      return { status: 200, json: s };
    } };
  };
  await mijnCloud("status", { ...met, vraag: cloud([]).vraag });
  assert.ok(regels.includes("  Versie 1.56"));
  // Wat er mis is bij Gezondheid: alleen op verzoek, niet in het logboek, en daarna weer uitgelogd.
  const checks = [{ id: "disk", title: "Vrije schijfruimte", status: "warn", detail: "2 GB vrij" }, { id: "tls", title: "HTTPS", status: "ok", detail: "goed" }];
  const gezond = cloud([{ checks }]), metGezond = await mijnCloud("status", { ...met, vraag: gezond.vraag, metGezondheid: true });
  assert.deepEqual(metGezond.gezondheid, ["warn disk: Vrije schijfruimte. 2 GB vrij"]);
  assert.equal(gezond.paden.at(-1), "/api/logout");
  assert.ok(!regels.join("\n").includes("schijfruimte"));
  const oudeFout = { failed: { version: "1.55", at: 1 } };
  const goedeUpdate = cloud([stand("1.56", oudeFout), stand("1.56", oudeFout), null, stand("1.57", { running: {} }), stand("1.57")]);
  await mijnCloud("bijwerken", { ...met, vraag: goedeUpdate.vraag });
  assert.match(regels.at(-1)!, /draait nu versie 1\.57/);
  assert.equal(goedeUpdate.paden.at(-1), "/api/logout");
  await mijnCloud("bijwerken", { ...met, vraag: cloud([stand("1.57")], { status: 400, json: { error: "Je servers draaien al de nieuwste versie" } }).vraag });
  assert.match(regels.at(-1)!, /de nieuwste versie/);
  await assert.rejects(mijnCloud("bijwerken", { ...met, vraag: cloud([stand("1.57"), stand("1.57", { failed: { version: "1.58", at: 2 } })]).vraag }), /1\.58 startte niet goed/);
  await assert.rejects(mijnCloud("bijwerken", { ...met, vraag: async (_i: string, _h: string, pad: string) => ({ status: pad === "/healthz" ? 200 : 401, json: {} }) }), /Nu bijwerken/);
  assert.equal(upc.upc.size, 1);
});

test("na vernieuwen telt de levende node, zodat de cloud zijn eigen server nooit opruimt", async () => {
  const { perServer } = await import("../src/cluster/service.js");
  const oud = { id: "n-oud", server_id: "s1", status: "removed" }, nieuw = { id: "n-nieuw", server_id: "s1", status: "ready" };
  assert.equal(perServer([oud, nieuw]).get("s1")!.id, "n-nieuw");
  assert.equal(perServer([nieuw, oud]).get("s1")!.id, "n-nieuw");
  assert.equal(perServer([oud]).get("s1")!.status, "removed");
});

test("de workflow: alleen wat je cloud zelf doet, gaat zonder goedkeuring en dus zonder sleutels", async () => {
  const yml = fs.readFileSync(path.resolve(import.meta.dirname, "../.github/workflows/mijn-cloud.yml"), "utf8"), lijsten = [...yml.matchAll(/fromJSON\('(\[[^']+\])'\)/g)].map((m) => JSON.parse(m[1]));
  const { ZONDER_SLEUTELS } = await import("../src/console/metpasje.js");
  assert.deepEqual(lijsten, [ZONDER_SLEUTELS, ZONDER_SLEUTELS]);
  assert.match(yml, /environment: .*'noodgeval'/);
});
