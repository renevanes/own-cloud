/** Elke scheidsrechter een eigen sleutel (src/cluster/getuigesleutel.ts): hij leest alleen wat voor hem is, en er kan er een bij zijn van voor deze versie. */
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { test, type TestContext } from "node:test";
import { bereik } from "../src/cluster/bereik.js";
import { adminProof } from "../src/cluster/admin.js";
import { keysFor, type ClusterConfig } from "../src/cluster/config.js";
import { Getuigeslot, magLid, vanAnder } from "../src/cluster/getuigesleutel.js";
import { alsLid, lidKop, lidVan, nuEigen, openMsg, rpc, sealMsg, sleutelVanLid } from "../src/cluster/transport.js";
import { keuzes, type Gedraaid } from "../src/cluster/vorige.js";
import { api, killAll, servers, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "getuigesleutel-")); test.after(() => fs.rmSync(base, { recursive: true, force: true }));
const master = "ab".repeat(32), k = keysFor({ masterKey: master }).cluster, samen = keysFor({ clusterKey: k.toString("hex") }).cluster, van = (id: string) => alsLid(Buffer.from(sleutelVanLid(k, id)!), id);
const w1 = { id: "n-w1", kind: "witness" };

/** Een scheidsrechter zoals service.ts hem draait. `oud`: van een versie van voor de eigen sleutel. */
async function getuige(t: TestContext, id: string, o: { oud?: boolean; eigen?: boolean } = {}) {
  const file = path.join(base, `${id}-${crypto.randomUUID()}.json`), staat = { gezien: [] as string[], zwijgt: false, sleutels: [] as string[] };
  const cfg = { nodeId: id, kind: "witness", clusterKey: (o.eigen ? sleutelVanLid(k, id)! : k).toString("hex"), ...(o.eigen ? { eigenSleutel: true } : {}) } as ClusterConfig;
  let slot = new Getuigeslot(cfg, file, keysFor(cfg).cluster);
  const srv = http.createServer((q, s) => { const st: Buffer[] = []; q.on("data", (d) => st.push(d)); q.on("end", () => {
    const body = Buffer.concat(st); let m: Record<string, unknown>, key = samen;
    try { if (o.oud) m = openMsg(samen, body); else { const b = slot.open(body); m = b.m; key = b.key; } } catch { s.writeHead(401, lidKop(!o.oud && slot.eigen ? id : undefined)); return void s.end("geweigerd"); }
    staat.gezien.push(String(m.type)); staat.sleutels.push(key.equals(samen) ? "samen" : "eigen"); if (key !== samen) assert.equal(q.headers["x-eigen-bewijs"], undefined, "met zijn eigen sleutel gaat er geen bewijs mee");
    const uit = m.type === "eigenSleutel" && !o.oud ? slot.krijg(m.sleutel) : { ok: true, id }; if (staat.zwijgt) return void s.destroy();
    s.end(sealMsg(key, uit));
  }); });
  await new Promise<void>((r) => srv.listen(0, "127.0.0.1", r)); t.after(() => { srv.closeAllConnections(); srv.close(); });
  return Object.assign(staat, { url: `http://127.0.0.1:${(srv.address() as AddressInfo).port}`, cfg, file, opSchijf: () => JSON.parse(fs.readFileSync(file, "utf8")) as ClusterConfig,
    herstart: () => { const c = JSON.parse(fs.readFileSync(file, "utf8")) as ClusterConfig; slot = new Getuigeslot(c, file, keysFor(c).cluster); } });
}

test("elke scheidsrechter leest alleen zijn eigen berichten, en kan bij een server met gegevens alleen aansluiten", () => {
  const a = van("n-w1"), b = van("n-w2"); assert.ok(!a.equals(b) && !a.equals(k)); assert.ok(sleutelVanLid(keysFor({ masterKey: master }).cluster, "n-w1")!.equals(a), "elke server leidt dezelfde af");
  assert.ok(!sleutelVanLid(keysFor({ masterKey: "cd".repeat(32) }).cluster, "n-w1")!.equals(a), "in een andere cloud met dezelfde naam is het een andere sleutel"); assert.equal(sleutelVanLid(samen, "n-w1"), null, "zonder hoofdsleutel is er niets af te leiden");
  for (const [lees, schrijf] of [[a, k], [a, b], [b, a], [k, a]]) assert.throws(() => openMsg(lees, sealMsg(schrijf, { type: "append" })));
  const kop = lidKop("n-w1"), binnen = (m: unknown, koppen: Record<string, unknown> = kop) => vanAnder(k, sealMsg(a, m), koppen);
  assert.ok(magLid(binnen({ type: "join", nodeId: "n-w1" }))); assert.ok(!magLid(binnen({ type: "join", nodeId: "n-w2" })), "niet als een ander");
  for (const type of ["status", "clusterSummary", "append", "vote", "deliverMail", "adminJob", "nodeInfo"]) assert.ok(!magLid(binnen({ type, nodeId: "n-w1" })), type);
  assert.throws(() => binnen({ type: "join", nodeId: "n-w1" }, {})); assert.throws(() => binnen({ type: "join", nodeId: "n-w2" }, lidKop("n-w2"))); assert.deepEqual([lidVan({ "x-eigen-lid": "n-w1" }), lidVan({ "x-eigen-lid": "a b" }), lidVan({ "x-eigen-lid": ["a"] }), lidVan({})], ["n-w1", null, null, null]);
});

test("een scheidsrechter met een eigen sleutel, een van een oudere versie, en een die er een krijgt", async (t) => {
  const nieuw = await getuige(t, "n-w1", { eigen: true }), oud = await getuige(t, "n-w1", { oud: true }), over = await getuige(t, "n-w1"), vraag = (g: { url: string }, m: unknown = { type: "append" }) => rpc<{ ok: boolean }>(k, g.url, m, 2000, w1);
  assert.ok((await vraag(nieuw)).ok); assert.deepEqual(nieuw.sleutels, ["eigen"]);
  // De oudere kent alleen de gedeelde sleutel. Dat wordt onthouden, dus het kost maar één keer een extra vraag.
  assert.ok((await vraag(oud)).ok); assert.ok((await vraag(oud)).ok); assert.deepEqual(oud.sleutels, ["samen", "samen"]);
  // Zijn antwoord valt weg: hij kent dan allebei de sleutels, en wie de nieuwe nog niet kent kan er ook na een herstart nog bij.
  assert.ok((await vraag(over)).ok); const geef = { type: "eigenSleutel", sleutel: sleutelVanLid(k, "n-w1")!.toString("hex") }; over.zwijgt = true; await assert.rejects(vraag(over, geef)); over.zwijgt = false; over.herstart(); assert.ok((await vraag(over)).ok); assert.equal(over.sleutels.at(-1), "samen"); assert.equal(over.opSchijf().vorigeSleutel, k.toString("hex"));
  assert.ok((await vraag(over, geef)).ok); nuEigen(over.url, "n-w1"); assert.ok((await vraag(over)).ok); assert.equal(over.sleutels.at(-1), "eigen"); assert.deepEqual([over.opSchijf().vorigeSleutel, over.opSchijf().eigenSleutel, over.opSchijf().clusterKey], [undefined, true, geef.sleutel]);
  await assert.rejects(rpc(samen, over.url, { type: "append" }, 2000), /401/, "met de gedeelde sleutel kom je er nu niet meer in"); over.herstart(); assert.ok((await vraag(over)).ok);
  // Een tweede sleutel neemt hij nooit aan.
  assert.ok((await vraag(over, { type: "eigenSleutel", sleutel: "00".repeat(32) })).ok); assert.equal(over.opSchijf().clusterKey, geef.sleutel);
});

test("Beheer weet alleen het adres: alleen de vraag hoe het gaat gaat dan met de sleutel van wie zegt wie hij is", async (t) => {
  const g = await getuige(t, "n-w1", { eigen: true }); assert.ok(await rpc(k, g.url, { type: "status" }, 2000));
  await assert.rejects(rpc(k, g.url, { type: "append", entries: ["van jou"] }, 2000), /401/); assert.deepEqual(g.gezien, ["status"], "een bericht met je gegevens gaat nooit op verzoek met een andere sleutel");
  assert.equal(await bereik({ masterKey: master, clusterPort: 1 } as ClusterConfig, { nodes: [{ id: "n-w1", kind: "witness", provider: "x", region: null, country: null, ipv4: null, clusterUrl: g.url, status: "ready" }] }, null), "weg", "een scheidsrechter die antwoordt is nog geen cloud");
});

test("een eigen sleutel pas als ook elke versie waar je cloud naar terug kan hem kent", () => {
  const v = (version: string, getuige?: boolean): Gedraaid => ({ version, image: null, caddyImage: null, at: Date.now() - 1000, ...(getuige ? { getuige } : {}) }), mag = (l: Gedraaid[]) => keuzes(l, "1.4", null).every((g) => g.getuige);
  assert.deepEqual([mag([]), mag([v("1.4", true)]), mag([v("1.3"), v("1.4", true)]), mag([v("1.3", true), v("1.4", true)])], [true, true, false, true]);
});

test("in een echte cloud: een scheidsrechter van voor deze versie krijgt een eigen sleutel, en daarna neemt de reserve het nog steeds over", { timeout: 300_000 }, async (t) => {
  process.env.EIGEN_VERSION = "1.4"; const h = await startFirstNode(path.join(base, "cluster"), { witnesses: 0 }); t.after(() => killAll(h)); const url = h.cfg.advertise.clusterUrl, echt = keysFor(h.cfg).cluster;
  type Knoop = { id: string; kind: string; status: string }; const klaar = (kind: string) => waitFor(`een ${kind}`, async () => (await rpc<{ nodes?: Knoop[] }>(echt, url, { type: "clusterSummary" }, 3000)).nodes?.find((n) => n.kind === kind && n.status === "ready" && n.id !== "n-first"), 90_000);
  const stuur = async (type: string, veld: string, wat: unknown) => assert.ok((await rpc<{ ok: boolean }>(echt, url, { type, [veld]: wat, proof: adminProof(h.cfg.masterKey!, wat) }, 5000)).ok), draaide = (l: unknown[]) => stuur("adminConfig", "update", { stores: h.cfg.stores, providers: h.cfg.providers, dns: h.cfg.dns, settings: { versies_gedraaid: JSON.stringify(l) } });
  // Je cloud kan nog terug naar een versie die een eigen sleutel niet kent: dan krijgt een nieuwe scheidsrechter de gedeelde, zoals altijd.
  const reserve = (await klaar("data")).id; await draaide([{ version: "1.3", image: null, caddyImage: null, at: Date.now() - 60_000 }]); await stuur("setPolicy", "policy", { witnesses: 1 });
  const wid = (await klaar("witness")).id, plek = (id: string) => path.join(Object.values(servers(h.base)).find((s) => s.nodeId === id)!.dir, "data", "cluster.json"), lees = (id = wid) => JSON.parse(fs.readFileSync(plek(id), "utf8")) as ClusterConfig, zijn = sleutelVanLid(echt, wid)!;
  assert.deepEqual([lees().clusterKey, lees().eigenSleutel], [echt.toString("hex"), undefined]);
  // Kan dat niet meer, dan geeft de leider hem een eigen, en vergeet hij de gedeelde.
  await draaide([]); await waitFor("een eigen sleutel", () => { const n = lees(); return n.eigenSleutel && !n.vorigeSleutel && n.clusterKey === zijn.toString("hex"); }, 60_000); assert.ok(!fs.readFileSync(plek(wid), "utf8").includes(echt.toString("hex")));
  const key = alsLid(Buffer.from(zijn), wid);
  for (const type of ["status", "clusterSummary", "deliverMail", "nodeInfo", "append", "vote", "adminJob"]) await assert.rejects(rpc(key, url, { type }, 3000), /: 403/, type);
  assert.deepEqual(await rpc(key, url, { type: "join", nodeId: wid, token: "x" }, 3000), { ok: false, error: "onbekende node of token" });
  // De hoofdserver valt weg: met zijn stem neemt de reserve het over, en wat bevestigd was is er.
  await zetWachtwoord(h, "Een-lang-wachtwoord-9"); const ander = lees(reserve).advertise; process.kill(-h.first.pid, "SIGKILL");
  await waitFor("de reserve leidt", async () => (await rpc<{ role: string }>(echt, ander.clusterUrl, { type: "status" }, 2000)).role === "leader", 60_000); assert.equal((await api(ander.apiUrl!, "/api/login", { method: "POST", body: { password: "Een-lang-wachtwoord-9" } })).status, 200);
});
