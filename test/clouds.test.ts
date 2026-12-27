/** Mijn clouds: wat is ingesteld, een sleutel invullen (alleen als hij werkt), en nooit een oude server laten opruimen. */
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "clouds-"));
Object.assign(process.env, { DATA_DIR: tmp, MAIL_DOMAINS: "clouds.test", MAIL_FROM: "rene@clouds.test", SMTP_PORT: "0", SESSION_SECRET: "geheim-voor-de-test" });
const GOED = "goed-token-van-hetzner", PW = "vier losse woorden achterelkaar";
let servers: any[] = [], methodes: string[] = [];
const hz = http.createServer((req, res) => {
  methodes.push(req.method!);
  const ok = req.headers.authorization === `Bearer ${GOED}`;
  res.writeHead(ok ? 200 : 401, { "content-type": "application/json" });
  res.end(JSON.stringify(!ok ? { error: {} } : req.url!.startsWith("/server_types") ? { server_types: [] } : { servers }));
});
await new Promise<void>((r) => hz.listen(0, "127.0.0.1", r));
process.env.EIGEN_HETZNER_API = `http://127.0.0.1:${(hz.address() as { port: number }).port}`;

const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { adapters, getAdapter } = await import("../src/cluster/adapters.js");
const { verbruikCheck } = await import("../src/cluster/verbruik.js");
const { STAPPEN } = await import("../web/shared/cloudstappen.js" as string);

/** Een cluster zoals dat van Rene: hoofdcloud en opslag bij Scaleway, zonder sleutel om er servers te maken. */
const beleid = { placement: [] as { provider: string }[] };
const nodes = [{ id: "n-1", kind: "data", provider: "scaleway", region: "nl-ams-1", server_id: "s-1", status: "ready" }];
const svc = {
  db, raft: { isLeader: () => true, status: () => ({ leaderId: "n-1" }) }, nodes: () => nodes, policy: () => beleid, event() {},
  cfg: { cluster: "mijn-cloud", domain: "clouds.test", dns: [], providers: {} as Record<string, Record<string, string>>,
    stores: [{ name: "scaleway-nl-ams", type: "fs", purpose: "replica" }, { name: "scaleway-fr-par-backup", type: "fs", purpose: "backup" }] },
  getSetting: () => null,
  async zetBeheer(w: object) { Object.assign(this.cfg, w); },
};
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown, t = token) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: t ? { authorization: `Bearer ${t}` } : {} }); return { code: r.statusCode, tekst: r.body, json: r.json() }; };
const cloud = async (id: string) => (await vraag("GET", "/api/cluster/clouds")).json.clouds.find((c: { id: string }) => c.id === id);
const vul = (velden: object, password = PW) => vraag("PUT", "/api/security/clouds/hetzner", { velden, password });

before(async () => { app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); });
after(async () => { await app.close(); hz.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("elke aanbieder heeft stappen, met een link om te beginnen", () => {
  const ids = adapters().filter((a) => !a.testOnly && a.id !== "custom").map((a) => a.id);
  assert.deepEqual(Object.keys(STAPPEN).sort(), [...ids].sort());
  for (const id of ids) assert.match(STAPPEN[id][0].url, /^https:\/\//, id);
});

test("zonder cluster zie je de aanbieders, maar vul je niets in", async () => {
  const r = await vraag("GET", "/api/cluster/clouds");
  assert.equal(r.json.enabled, false); assert.ok(r.json.clouds.length >= 10);
  assert.equal((await vul({ token: GOED })).code, 400);
  assert.equal((await vraag("GET", "/api/cluster/clouds", undefined, "")).code, 401);
  setClusterService(svc as never);
});

test("wat in gebruik is, met plek en doel", async () => {
  assert.deepEqual((await cloud("scaleway")).rollen, [{ soort: "hoofd", plek: "Amsterdam" }, { soort: "opslag", plek: "Amsterdam" }, { soort: "back-up", plek: "Parijs" }]);
  assert.equal((await cloud("scaleway")).sleutel, false);
  assert.deepEqual([(await cloud("hetzner")).rollen, (await cloud("hetzner")).sleutel], [[], false]);
});

test("een sleutel: alleen met wachtwoord, alleen als hij werkt, en hij komt nooit terug", async () => {
  assert.equal((await vul({ token: GOED }, "fout wachtwoord")).code, 400);
  assert.match((await vul({ token: " " })).json.error, /^Vul nog in: /);
  const fout = await vul({ token: "verkeerd-token" });
  assert.equal(fout.code, 400); assert.doesNotMatch(fout.tekst, /verkeerd-token/);
  assert.deepEqual(svc.cfg.providers, {});

  assert.equal((await vul({ token: ` ${GOED} `, api: "http://127.0.0.1:1" })).code, 200);
  assert.deepEqual(svc.cfg.providers, { hetzner: { token: GOED, uitApp: "1" } }, "een ander adres komt er niet in");
  assert.equal((await cloud("hetzner")).sleutel, true);
  assert.doesNotMatch((await vraag("GET", "/api/cluster/clouds")).tekst, new RegExp(GOED));
  assert.ok(methodes.every((m) => m === "GET"), "controleren leest alleen");
  // Ook niet in de lijst met verzoeken, zelfs niet als hash.
  assert.equal(db.prepare("SELECT COUNT(*) FROM api_operations WHERE url LIKE '%clouds/hetzner'").pluck().get(), 0);
});

test("een sleutel die je verbruik niet mag lezen wordt bewaard, en dat hoor je meteen", async (t) => {
  const s = getAdapter("hetzner")!.servers!; t.after(() => { delete s.account; });
  const aanbieder = (uitleg?: string) => { s.account = async () => (uitleg ? { spent: null, balance: null, uitleg, magNiet: true } : { spent: 1, balance: null }); };
  db.prepare("INSERT INTO aanbieder_rekening (aanbieder, tegoed, gelezen, gevraagd, uitleg) VALUES ('hetzner', NULL, 0, 99, 'mag niet')").run();
  aanbieder("Zet het recht aan."); const nee = await vul({ token: GOED });
  assert.deepEqual([nee.code, nee.json.magVerbruik, svc.cfg.providers.hetzner.token], [200, false, GOED]);
  assert.deepEqual(db.prepare("SELECT gevraagd, uitleg FROM aanbieder_rekening").get(), { gevraagd: 0, uitleg: null }, "met de nieuwe sleutel meteen opnieuw vragen");
  const r = (await vraag("POST", "/api/cluster/clouds/hetzner/controle", {})).json.controles.at(-1);
  assert.deepEqual([r.id, r.ok, r.detail, r.wat], ["verbruik-mag-niet", null, "Zet het recht aan.", "servers"]);
  aanbieder(); assert.equal((await vul({ token: GOED })).json.magVerbruik, true);
  assert.equal((await verbruikCheck(getAdapter("hetzner")!, { token: "x" }))[0].ok, true);
  s.account = async () => { throw new Error("even weg"); }; assert.equal((await verbruikCheck(getAdapter("hetzner")!, { token: "x" }))[0].id, "verbruik", "even weg is geen ontbrekend recht");
  delete s.account; assert.deepEqual(await verbruikCheck(getAdapter("hetzner")!, { token: "x" }), []);
});

test("een sleutel die niet meer werkt valt op", async () => {
  svc.cfg.providers.hetzner.token = "ingetrokken";
  const r = await vraag("POST", "/api/cluster/clouds/hetzner/controle", { vers: true });
  assert.equal(r.json.controles.find((x: { id: string }) => x.id === "login").ok, false);
  svc.cfg.providers.hetzner.token = GOED;
});

test("een bewaarde oude server blijft staan: dan geen sleutel", async () => {
  svc.cfg.providers = {};
  servers = [{ id: 42, labels: { node: "n-oud", cluster: "mijn-cloud" } }];
  const r = await vul({ token: GOED });
  assert.equal(r.code, 409); assert.match(r.json.error, /oude server/); assert.deepEqual(svc.cfg.providers, {});
  servers = []; assert.equal((await vul({ token: GOED })).code, 200);
});

test("weghalen kan niet zolang je cloud er servers wil", async () => {
  beleid.placement = [{ provider: "hetzner" }];
  assert.equal((await vraag("DELETE", "/api/security/clouds/hetzner")).code, 409);
  beleid.placement = [];
  assert.equal((await vraag("DELETE", "/api/security/clouds/hetzner")).code, 200);
  assert.deepEqual(svc.cfg.providers, {});
});

test("bij een cloud van een aanbieder blijf je van zijn sleutel af", async () => {
  svc.cfg.providers = { hetzner: { token: "x", api: "https://dienst.test" } };
  assert.equal((await cloud("hetzner")).beheerd, true);
  assert.equal((await vul({ token: GOED })).code, 409);
  assert.equal((await vraag("DELETE", "/api/security/clouds/hetzner")).code, 409);
});
