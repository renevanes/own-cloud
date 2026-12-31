/** Een server weghalen als de eigenaar zijn DNS zelf bijhoudt: je cloud kijkt of de DNS klopt en haalt pas dan iets weg. */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { PROFIELEN, type Voorkeur } from "../src/cluster/afweging.js";
import { api, killAll, servers, startFirstNode, waitFor, zetWachtwoord } from "./helpers/cluster.js";
import { dnsServer } from "./helpers/dns.js";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "profieladres-"));
const keuze = (id: string, w: Partial<Voorkeur> = {}): Voorkeur => ({ profiel: id, ...PROFIELEN.find((p) => p.id === id)!.v, max: null, zelf: false, ...w });
const OUD = "192.0.2.1", NIEUW = "192.0.2.2", MIN = 60_000, DAG = 1440 * MIN;

test("de DNS lezen: wat erbij moet, wat weg moet en of het klopt", async (t) => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js"); // eerst de server: de onderdelen hebben elkaar over en weer nodig
  const { kijkAdres } = await import("../src/cluster/adreshand.js");
  const regels: Record<string, string[]> = {}, dns = await dnsServer(regels, 900);
  process.env.EIGEN_DNS_PROEF = dns.adres; t.after(() => { delete process.env.EIGEN_DNS_PROEF; });
  const kijk = () => kijkAdres("proef.nl", [{ ipv4: NIEUW, ipv6: null }], [OUD]);
  assert.deepEqual(await kijk(), { goed: false, erbij: [NIEUW], weg: [], ttl: 0 }, "een naam die niet bestaat");
  regels["cloud.proef.nl"] = [OUD]; assert.deepEqual(await kijk(), { goed: false, erbij: [NIEUW], weg: [OUD], ttl: 900 });
  regels["cloud.proef.nl"] = [OUD, NIEUW]; assert.deepEqual(await kijk(), { goed: false, erbij: [], weg: [OUD], ttl: 900 });
  regels["cloud.proef.nl"] = [NIEUW]; assert.equal((await kijk())!.goed, true, "zonder mail is er geen regel voor mail");
  regels["mail.proef.nl"] = [OUD]; assert.deepEqual(await kijk(), { goed: false, erbij: [NIEUW], weg: [OUD], ttl: 900 }, "mail telt ook");
  regels["cloud.proef.nl"] = ["198.51.100.7"]; regels["mail.proef.nl"] = [NIEUW]; assert.equal((await kijk())!.goed, false, "een onbekend adres is niet goed");
  dns.dicht(); assert.equal(await kijk(), null, "geen antwoord is niet hetzelfde als geen regel");
});

test("stap voor stap: vragen, wachten tot het klopt, testen, en teruggaan zonder een server weg te halen waar de DNS naar wijst", async (t) => {
  process.env.DATA_DIR = path.join(base, "los");
  await import("../src/server.js");
  const { default: Database } = await import("better-sqlite3");
  const { profielRonde } = await import("../src/cluster/profiel.js");
  const { opzoek } = await import("../src/cluster/adreshand.js");
  const web = http.createServer((_q, a) => a.end("ok")); await new Promise<void>((k) => web.listen(0, "127.0.0.1", k)); t.after(() => web.close());
  let wijst = [OUD], ttl = 60; const echt = opzoek.vraag; opzoek.vraag = async () => [{ ips: wijst, ttl }]; t.after(() => { opzoek.vraag = echt; });

  const maak = () => {
    const db = new Database(":memory:"), inst = new Map<string, string>();
    db.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT, after TEXT, error TEXT, attempts INTEGER DEFAULT 0, created INTEGER, updated INTEGER)");
    db.prepare("INSERT INTO cluster_jobs (id, type, state, status) VALUES ('j1', 'spawn', ?, 'done')").run(JSON.stringify({ nodeId: "n2" }));
    const rij = (id: string, ipv4: string) => ({ id, kind: "data", provider: "proef", region: "a", ipv4, ipv6: null, status: "ready", api_url: `http://127.0.0.1:${(web.address() as AddressInfo).port}` });
    const svc = { db, self: { id: "n2" }, dnsDirty: false, elders: { lijst: [] }, raft: { isLeader: () => true, status: () => ({ leaderId: "n2" }) }, nodes: () => [rij("n1", OUD), rij("n2", NIEUW)], event: () => {},
      getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), recoveryInfo: () => ({ stores: [{ lag: 0 }], pendingBlobs: 0 }), cfg: { domain: "proef.nl", providers: {}, dns: [], stores: [] } };
    const nu = Date.now(), werk = () => JSON.parse(inst.get("plaats_werk")!), zet = (w: object) => inst.set("plaats_werk", JSON.stringify({ ...werk(), ...w }));
    inst.set("plaats_werk", JSON.stringify({ fase: "kijk", begonnen: nu, sinds: nu, vanzelf: false, servers: [], vorige: [], weg: ["n1"], spawn: ["j1"], beleid: '{"minDataNodes":9}', voorkeur: null, bedrag: 1 }));
    const taken = () => (db.prepare("SELECT type, params FROM cluster_jobs WHERE id != 'j1' ORDER BY rowid").all() as { type: string; params: string }[]).map((j) => `${j.type}${JSON.parse(j.params || "{}").nodeId ?? ""}`);
    // Elke ronde een nieuw object: dan is het vorige antwoord van de DNS vergeten.
    return { db, inst, werk, zet, taken, ronde: (hier = "n2") => profielRonde({ ...svc, self: { id: hier } } as never) };
  };
  /** Zover dat de hersteltest loopt, met de DNS op de nieuwe server. */
  const totTest = async () => { const x = maak(); wijst = [NIEUW]; await x.ronde(); x.zet({ adres: { ...x.werk().adres, goed: Date.now() - 31 * MIN } }); await x.ronde(); assert.deepEqual(x.taken(), ["drill"]); return x; };

  const a = maak();
  await a.ronde(); assert.equal(a.werk().adres.goed, null); assert.deepEqual(a.taken(), [], "de DNS wijst nog naar de oude");
  wijst = [OUD, NIEUW]; await a.ronde(); assert.equal(a.werk().adres.goed, null, "allebei is ook nog niet goed");
  a.zet({ sinds: Date.now() - 3 * DAG }); await a.ronde(); assert.equal(a.werk().fase, "kijk", "de eigenaar heeft langer de tijd dan een dag");
  wijst = [NIEUW]; await a.ronde(); assert.ok(a.werk().adres.goed); assert.deepEqual(a.taken(), [], "eerst wachten tot niemand het oude adres nog kent");
  wijst = [OUD]; await a.ronde(); assert.equal(a.werk().adres.goed, null, "teruggezet telt niet meer");
  ttl = 7200; await a.ronde(); wijst = [NIEUW]; ttl = 60; await a.ronde();
  a.zet({ adres: { ...a.werk().adres, goed: Date.now() - 31 * MIN } }); await a.ronde(); assert.deepEqual(a.taken(), [], "het oude antwoord mocht twee uur bewaard worden");
  a.zet({ adres: { ...a.werk().adres, goed: Date.now() - 121 * MIN } }); await a.ronde(); assert.deepEqual(a.taken(), ["drill"]);
  a.db.exec("UPDATE cluster_jobs SET status = 'done'"); await a.ronde(); assert.deepEqual(a.taken(), ["drill", "removen1"]); assert.equal(a.werk().fase, "weg");

  const b = await totTest();
  b.db.exec("UPDATE cluster_jobs SET status = 'failed' WHERE type = 'drill'"); await b.ronde();
  assert.equal(b.werk().fase, "mislukt"); assert.match(b.werk().fout, /allebei draaien/); assert.deepEqual(b.taken(), ["drill"], "de DNS wijst naar de nieuwe: die blijft"); assert.equal(b.inst.get("cluster_policy"), undefined);

  const c = await totTest(); wijst = [OUD];
  c.db.exec("UPDATE cluster_jobs SET status = 'failed' WHERE type = 'drill'"); await c.ronde();
  assert.equal(c.werk().fase, "mislukt"); assert.deepEqual(c.taken(), ["drill", "removen2"], "de DNS wijst naar de oude: de nieuwe gaat weer weg"); assert.equal(c.inst.get("cluster_policy"), '{"minDataNodes":9}');

  const d = maak(); await d.ronde(); d.zet({ adres: { ...d.werk().adres, sinds: Date.now() - 15 * DAG } }); await d.ronde();
  assert.match(d.werk().fout, /niet op tijd aangepast/); assert.deepEqual(d.taken(), ["removen2"]);

  // Een grote cloud is na een dag nog niet over. Zolang er bestanden bij komen gaat het door; staat het een dag stil, dan gaat alles terug.
  const e = maak(), dagen = (n: number) => Date.now() - n * DAG; await e.ronde("n1"); wijst = [NIEUW];
  e.zet({ sinds: dagen(3), adres: { sinds: dagen(3), goed: dagen(3), ttl: 60 }, voortgang: { rest: 500, at: Date.now() - 60 * MIN } }); await e.ronde("n1");
  assert.equal(e.werk().fase, "kijk"); assert.equal(e.werk().lang, true, "één keer gezegd dat het langer duurt, met wat het kost"); assert.deepEqual(e.taken(), []);
  e.zet({ voortgang: { rest: 500, at: dagen(1) - MIN } }); await e.ronde("n1");
  assert.equal(e.werk().fase, "mislukt"); assert.match(e.werk().fout, /een dag lang niet verder/);
});

test("echt: zonder DNS-koppeling gaat de server pas weg als de DNS klopt", { skip: process.env.SKIP_CLUSTER === "1", timeout: 240_000 }, async (t) => {
  const regels: Record<string, string[]> = { "cloud.test.nl": ["192.0.2.9"] }, dns = await dnsServer(regels, 1);
  process.env.EIGEN_DNS_PROEF = dns.adres;
  const h = await startFirstNode(path.join(base, "cluster"), { minDataNodes: 1, witnesses: 0, placement: [] }, undefined, []);
  t.after(() => { killAll(h); dns.dicht(); delete process.env.EIGEN_DNS_PROEF; });
  const url = `http://127.0.0.1:${h.first.http}`, pad = "/api/cluster/profiel", PW = "vier losse woorden achterelkaar";
  await waitFor("gestart", async () => (await api(url, "/api/health").catch(() => null))?.status, 60_000);
  const token: string = await waitFor("inloggen", async () => { await zetWachtwoord(h, PW); return (await api(url, "/api/login", { method: "POST", body: { password: PW } })).json?.token; }, 60_000, 1000);
  const vraag = (method: string, p = "", body?: unknown) => api(url, pad + p, { method, body, token, timeout: 60_000 }), lees = async () => (await vraag("GET")).json;
  const klaar = (n: number) => waitFor(`klaar met ${n}`, async () => { const j = await lees(); assert.notEqual(j.werk?.fase, "mislukt", j.werk?.fout); return j.werk?.fase === "klaar" && Object.keys(servers(h.base)).length === n && j; }, 90_000, 500);
  const doe = async (id: string) => { await waitFor("gekozen", async () => (await vraag("PUT", "", keuze(id))).status === 200); const { plan } = await lees(); assert.equal((await vraag("POST", "/doen", { wat: plan.wat, bedrag: plan.bedrag })).status, 200); return plan; };

  await doe("gewoon"); const twee = await klaar(2);
  assert.deepEqual([twee.adresVanzelf, twee.adres.nodig, twee.adres.erbij], [false, false, ["127.0.0.1"]], "na afloop staat er wat er nog in de DNS moet");

  const plan = await doe("zuinig"); assert.match(plan.letOp.join(" "), /zelf je DNS/); assert.equal(plan.weg.length, 2);
  const wacht = await waitFor("de vraag om de DNS", async () => { const j = await lees(); return j.adres?.nodig && j; }, 60_000);
  assert.deepEqual([wacht.werk.fase, wacht.adres.goed, wacht.adres.erbij, wacht.adres.domein], ["kijk", false, ["127.0.0.1"], "test.nl"]);
  await new Promise((r) => setTimeout(r, 8000)); assert.equal(Object.keys(servers(h.base)).length, 2, "er gaat niets weg zolang de DNS niet klopt");
  regels["cloud.test.nl"] = ["127.0.0.1"]; assert.deepEqual((await vraag("POST", "/adres", {})).json, { goed: true, leesbaar: true });
  assert.equal((await klaar(0)).adres, null, "en daarna is er niets meer aan te passen");
});
