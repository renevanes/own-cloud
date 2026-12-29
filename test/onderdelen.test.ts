/** Alle onderdelen (src/cluster/onderdelen): wat hoort bij je cloud, wat zit waaraan vast, wat veranderde er en waardoor. Met een nagebootste aanbieder. */
import { test, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import Fastify from "fastify";
import type { RuwOnderdeel } from "../src/cluster/onderdelen/soorten.js";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-onderdelen-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { FEITEN, SOORTEN, LeesFout } = await import("../src/cluster/onderdelen/soorten.js");
const { alles, onderdelen, logVan } = await import("../src/cluster/onderdelen/bewaard.js");
const { net, onderdelenRonde, werkBij } = await import("../src/cluster/onderdelen/ronde.js");
const { onderdelenRoutes } = await import("../src/cluster/onderdelen/routes.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => { db.exec("DELETE FROM onderdelen; DELETE FROM onderdeel_log; DELETE FROM cluster_jobs"); });

const UUR = 3600e3, MIN = 60_000, NU = Date.UTC(2026, 11, 29, 12), TOKEN = "heel-geheim-token-1234";
type Stuk = RuwOnderdeel;
/** Eén cloud met een server en een opslag bij "proef", en een account waar meer in staat. */
function proef(t: { after: (f: () => void) => void }) {
  const st = { vragen: 0, dicht: false, mis: new Set<string>(), l: [
    { soort: "server", nummer: "s1", naam: "eigen", regio: "a", stand: "aan", type: "klein", maand: 5, labels: { cluster: "thuis", node: "n1" }, aan: [{ soort: "schijf", nummer: "d1" }, { soort: "netwerk", nummer: "net" }], feiten: { ipv4: ["1.1.1.1"] }, ruw: { id: "s1", notitie: `token ${TOKEN}` } },
    { soort: "schijf", nummer: "d1", naam: "schijf", stand: "vast", gb: 25 }, { soort: "schijf", nummer: "d2", naam: "thuis oude schijf", stand: "los", gb: 25 }, { soort: "schijf", nummer: "d3", naam: "van iets anders", stand: "los", gb: 100 },
    { soort: "adres", nummer: "a1", naam: "1.1.1.1", stand: "los", feiten: { ipv4: ["1.1.1.1"] } }, { soort: "adres", nummer: "a2", naam: "2.2.2.2", stand: "los", feiten: { ipv4: ["2.2.2.2"] } },
    { soort: "netwerk", nummer: "net", naam: "default" }, { soort: "server", nummer: "s2", naam: "webshop", stand: "aan", aan: [{ soort: "netwerk", nummer: "net" }, { soort: "schijf", nummer: "d4" }] }, { soort: "schijf", nummer: "d4", naam: "webshop", stand: "vast" },
    { soort: "server", nummer: "s3", naam: "oud", stand: "uit", labels: { cluster: "thuis", node: "n0" } }, { soort: "kopie", nummer: "k1", naam: "kopie van de server", aan: [{ soort: "server", nummer: "s1" }] },
  ] as Stuk[] };
  t.after(registerAdapter({ id: "proef", name: "Proef", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "Aa 1", city: "Aa", country: "NL" }], create: () => { throw new Error("niet echt"); }, fetchSizes: async () => [],
    onderdelen: (_f, lees) => { st.vragen++; if (st.dicht) throw new LeesFout("nee", 401); for (const s of SOORTEN) void lees(s, async () => { if (st.mis.has(s)) throw new LeesFout("nee", 403); return structuredClone(st.l.filter((x) => x.soort === s)); }); },
  } }));
  t.after(registerAdapter({ id: "zones", name: "Zones", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, dns: {
    connect: async () => ({ nameservers: [] }), create: () => { throw new Error("niet echt"); }, onderdelen: (_f, lees) => void lees("dns", async () => [{ soort: "dns", nummer: "77", naam: "x.nl", stand: "goed", feiten: { records: ["cloud A 1.1.1.1"] } }]),
  } }));
  const inst = new Map<string, string>(), nodes = [{ id: "n1", name: "Thuisserver", kind: "data", provider: "proef", region: "a", size: "klein", server_id: "s1", ipv4: "1.1.1.1", ipv6: null, api_url: "https://1.1.1.1", status: "ready", monthly_cost: 5 }];
  const svc = { db, raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }) }, opslagMaten: [], getSetting: (k: string) => inst.get(k), setSettingRaw: (k: string, v: string) => void inst.set(k, v), nodes: () => nodes,
    cfg: { cluster: "thuis", domain: "x.nl", providers: { proef: { token: TOKEN } }, dns: [{ type: "zones", name: "dns", token: "y" }], stores: [{ name: "nas", type: "fs", purpose: "backup", dir: "/mnt/nas" }] } } as any;
  net.certificaat = async () => ({ namen: ["cloud.x.nl"], uitgever: "Let's Encrypt", van: NU - 30 * 24 * UUR, tot: NU + 60 * 24 * UUR, nummer: "AA:BB" });
  const vind = (nummer: string) => { const r = alles(svc, true).find((x) => x.nummer === nummer); assert.ok(r, nummer); return r; };
  const log = (nummer: string) => logVan(svc, vind(nummer).id, 1e15, 50).map(({ wat, oud, nieuw, door }) => ({ wat, oud, nieuw, door })).reverse();
  return { st, svc, nodes, inst, vind, log };
}

test("wat bij je cloud hoort, wat ervan is overgebleven, en wat van iets anders in je account is", async (t) => {
  const { svc, vind } = proef(t);
  await onderdelenRonde(svc, NU);
  const hoort = (n: string) => { const r = vind(n); return `${r.hoort}${r.los ? " los" : ""}`; };
  assert.deepEqual(["s1", "d1", "a1", "net", "k1"].map(hoort), ["cloud", "cloud", "cloud", "cloud", "cloud"], "de server en alles wat eraan vastzit");
  assert.deepEqual(["d2", "s3"].map(hoort), ["rest los", "rest los"], "draagt onze naam, maar niets gebruikt het");
  assert.deepEqual(["s2", "d4", "d3", "a2"].map(hoort), ["account", "account", "account los", "account los"], "een andere server op hetzelfde netwerk is niet van ons");
  // Een server heet zoals in je cloud, en je komt er ook met zijn nummer daar.
  assert.equal(vind("s1").naam, "Thuisserver");
  // Het adres hing volgens de aanbieder nergens aan, maar is wel van deze server. Een DNS-regel wijst ook naar hem.
  const aan = vind("s1").aan.map((id) => alles(svc).find((x) => x.id === id)!.nummer).sort();
  assert.deepEqual(aan, ["77", "a1", "d1", "k1", "net"]);
  assert.deepEqual(vind("cloud.x.nl").aan, [vind("77").id], "certificaat bij het domein");
  assert.equal(vind("/mnt/nas").hier!.wie, "nas");
  // Voor Kosten: alleen uit de tabel, en een prijs alleen als de aanbieder hem noemt.
  assert.deepEqual(onderdelen(svc).find((x) => x.naam === "Thuisserver"), { id: vind("s1").id, soort: "server", aanbieder: "proef", regio: "a", naam: "Thuisserver", type: "klein", gb: null, los: false, hoort: "cloud", maand: 5 });
  assert.equal(db.prepare("SELECT COUNT(*) FROM onderdeel_log").pluck().get(), 0, "de eerste keer is alles nieuw voor ons, maar niet echt nieuw");
});

test("nooit een geheim in de database of in een antwoord", async (t) => {
  const { svc } = proef(t);
  await onderdelenRonde(svc, NU);
  assert.ok(!JSON.stringify(db.prepare("SELECT * FROM onderdelen").all()).includes(TOKEN));
});

test("wat er veranderde en waardoor", async (t) => {
  const { svc, st, nodes, vind, log } = proef(t);
  await onderdelenRonde(svc, NU);
  await onderdelenRonde(svc, NU + 30 * MIN); assert.equal(st.vragen, 1, "binnen het uur niet opnieuw");
  st.l[0].type = "groot"; st.l[0].ramGb = 8; st.l = st.l.filter((x) => x.nummer !== "d3"); st.l.push({ soort: "schijf", nummer: "d9", naam: "nieuw", stand: "los" }); st.l[8].naam = "winkel";
  await onderdelenRonde(svc, NU + UUR);
  assert.deepEqual(log("s1"), [{ wat: "type", oud: "klein", nieuw: "groot", door: "buiten" }], "je cloud deed niets, dus dit is met de hand gedaan");
  assert.deepEqual(vind("s1").anders, [{ wat: "type", hier: "klein", daar: "groot" }]);
  assert.deepEqual(log("d9"), [{ wat: "nieuw", oud: null, nieuw: null, door: "account" }]);
  assert.deepEqual(log("d3"), [{ wat: "weg", oud: null, nieuw: null, door: "account" }]); assert.ok(vind("d3").weg);
  // Verhuisde je cloud de server zelf, dan staat dat erbij.
  db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES ('j', 'move', '{}', '{}', 'done', ?, ?)").run(NU + UUR + MIN, NU + UUR + 2 * MIN);
  st.l[0].type = nodes[0].size = "klein"; st.l.push({ soort: "schijf", nummer: "d3", naam: "van iets anders", stand: "los", gb: 100 });
  await onderdelenRonde(svc, NU + UUR + 7 * MIN); assert.equal(st.vragen, 3, "na een taak meteen kijken");
  assert.equal(log("s1").at(-1)!.door, "taak:move"); assert.deepEqual(vind("s1").anders, []);
  assert.equal(log("d3").at(-1)!.wat, "terug"); assert.equal(vind("d3").weg, null);
});

test("mag de sleutel iets niet zien, of lukt het even niet, dan verdwijnt er niets", async (t) => {
  const { svc, st, inst, vind } = proef(t);
  await onderdelenRonde(svc, NU);
  st.mis.add("schijf"); await onderdelenRonde(svc, NU + UUR);
  assert.equal(vind("d1").weg, null); assert.deepEqual(JSON.parse(inst.get("onderdelen_gelezen")!).bij.proef.gemist, [{ soort: "schijf", waarom: "mag-niet" }]);
  st.dicht = true; await onderdelenRonde(svc, NU + 2 * UUR);
  assert.equal(vind("s1").weg, null); assert.deepEqual(vind("s1").anders, [], "niet kunnen kijken is iets anders dan niet gevonden"); assert.equal(JSON.parse(inst.get("onderdelen_gelezen")!).bij.proef.dicht, "mag-niet");
});

test("een server die je cloud kent maar de aanbieder niet meer, valt op", async (t) => {
  const { svc, st, vind } = proef(t);
  st.l = st.l.filter((x) => x.nummer !== "s1"); await onderdelenRonde(svc, NU);
  assert.deepEqual(vind("s1").anders.map((a) => a.wat), ["weg"]); assert.equal(vind("s1").hoort, "cloud");
});

test("wat je cloud zelf weet gaat vaker mee, en schrijft niets als er niets verandert", async (t) => {
  const { svc, inst, log, vind } = proef(t);
  werkBij(svc, NU - MIN); const eerst = vind("x.nl").id; // nog voor de eerste keer bij de aanbieder
  await onderdelenRonde(svc, NU); assert.notEqual(vind("77").id, eerst); assert.equal(alles(svc, true).filter((r) => r.soort === "dns").length, 1, "hetzelfde domein, niet twee keer");
  const voor = db.prepare("SELECT total_changes()").pluck().get();
  werkBij(svc, NU + 10 * MIN); assert.equal(db.prepare("SELECT total_changes()").pluck().get(), voor);
  inst.set("node_info", JSON.stringify({ n1: { version: "1.311" } })); werkBij(svc, NU + 15 * MIN);
  inst.set("node_info", JSON.stringify({ n1: { version: "1.312" } })); werkBij(svc, NU + 20 * MIN);
  assert.deepEqual(log("s1").at(-1), { wat: "feit:versie", oud: "1.311", nieuw: "1.312", door: "update" });
});

test("beheert een ander je cloud, dan kijken we niet in dat account", async (t) => {
  const { svc, st, vind } = proef(t);
  svc.cfg.providers.proef.api = "https://dienst.example"; await onderdelenRonde(svc, NU);
  assert.equal(st.vragen, 0); assert.equal(vind("s1").daar, null); assert.equal(vind("s1").hier!.feiten.rol, "hoofd");
});

test("het scherm: de lijst, en één onderdeel via zijn eigen nummer, dat van de server of de naam van de opslag", async (t) => {
  const { svc, vind } = proef(t), app = Fastify(); t.after(() => void app.close()); onderdelenRoutes(app, () => svc);
  db.prepare("INSERT INTO cluster_jobs (id, type, params, state, status, created, updated) VALUES ('j', 'spawn', '{}', '{\"nodeId\":\"n1\"}', 'done', ?, ?)").run(NU - 9 * UUR, NU - 8 * UUR);
  await onderdelenRonde(svc, NU);
  const l = (await app.inject("/api/cluster/onderdelen")).json(), s = l.lijst.find((x: any) => x.wie === "n1");
  assert.partialDeepStrictEqual(s, { naam: "Thuisserver", van: "Proef", plek: "Aa 1", ip: "1.1.1.1", rol: "hoofd", hoort: "cloud", type: "klein" });
  for (const id of [vind("s1").id, "n1"]) {
    const r = await app.inject(`/api/cluster/onderdelen/${id}`), d = r.json(); assert.equal(r.statusCode, 200);
    assert.partialDeepStrictEqual(d, { nummer: "s1", daar: { feiten: { ipv4: ["1.1.1.1"] } }, hier: { feiten: { rol: "hoofd" } }, taken: [{ type: "spawn", status: "done" }], ruw: [["id", "s1"], ["notitie", "(verborgen)"]] });
    assert.ok(d.aan.some((x: any) => x.soort === "schijf" && x.id === vind("d1").id)); assert.ok(!r.body.includes(TOKEN));
  }
  assert.equal((await app.inject("/api/cluster/onderdelen/nas")).json().hier.feiten.doel, "backup");
  assert.equal((await app.inject("/api/cluster/onderdelen/bestaatniet")).statusCode, 404);
});

test("elk feit en elke soort heeft een naam in het scherm", () => {
  const web = fs.readFileSync("web/features/onderdelen.js", "utf8");
  for (const f of FEITEN) assert.match(web, new RegExp(`(^|[\\s{,])"?${f}"?: "`, "m"), f);
  for (const s of SOORTEN) assert.match(web, new RegExp(`(^|[\\s{,])${s}: \\["`, "m"), s);
});
