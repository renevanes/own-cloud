/** Een schijf groter dan 25 GB telt bij Kosten en bij groter maken op zijn echte maat, bij Scaleway, IONOS en Leaseweb. Met nagebootste aanbieders. */
import { test, after, before, beforeEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-groeischijf-"));
process.env.DATA_DIR = path.join(tmp, "data");
const { buildApp } = await import("../src/server.js");
const { setPassword, createToken } = await import("../src/auth.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const { registerAdapter, getAdapter } = await import("../src/cluster/adapters.js");
const { runtime } = await import("../src/cluster/runtime.js");
const { groeiRonde, verplaatsen } = await import("../src/cluster/groeivoorstel.js");
const { groter } = await import("../src/cluster/vergroten.js");
const { metBij } = await import("../src/cluster/service/kosten.js");
const { prijsBij } = await import("../src/cluster/prijzen.js");
const { schijfExtra } = await import("../src/cluster/schijfmaat.js");
const { leesGroei } = await import("../src/cluster/groeikeuze.js");
const { scalewaySchijf, SCALEWAY_ADRES } = await import("../src/cluster/tarieven.js");
const { r2 } = await import("../src/cluster/costs.js");

const PW = "een-goed-wachtwoord-123", GB = 1e9, GEMETEN = 120, KLEIN = 24;
/** Na 1 januari, met een verse prijslijst: dan telt alleen de echte schijf, niet nog eens de aangekondigde verhoging. */
const NU = Date.UTC(2027, 0, 2, 12);
const PLEK = {
  scaleway: { region: "nl-ams-1", size: "DEV1-S", groot: "DEV1-M", monthly: 8, bij: () => SCALEWAY_ADRES + 25 * scalewaySchijf(NU), prijsGb: () => scalewaySchijf(NU) },
  ionos: { region: "de-fra", size: "vcpu-2-4", groot: "vcpu-4-8", monthly: 23.36, bij: () => Math.round((5 + 25 * 0.07) * (730 / 720) * 100) / 100, prijsGb: () => 0.07 * (730 / 720) },
  leaseweb: { region: "eu-west-3-az1", size: "lsw.c6a.large", groot: "lsw.m6a.xlarge", monthly: 33.73, bij: () => 3 + 25 * 0.078, prijsGb: () => 0.078 },
} as const;

for (const id of ["scaleway", "ionos", "leaseweb"] as const) {
  const p = PLEK[id];
  registerAdapter({ id, name: id, owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: p.region, label: p.region, city: "Aa", country: "NL" }],
    schijf: { kies: true, get prijsGb() { return p.prijsGb(); } },
    create: () => ({ name: id, country: () => "NL" }) as never,
    fetchSizes: async () => [{ size: p.size, label: p.size, cpus: 2, ramGb: 4, monthly: p.monthly }, { size: p.groot, label: p.groot, cpus: 4, ramGb: 8, monthly: p.monthly + 10 }],
    fetchBij: async () => p.bij(),
  } });
}

let provider: keyof typeof PLEK = "scaleway";
const rij = (id: string, meer: object = {}) => ({ id, name: id, kind: "data", provider, region: PLEK[provider].region, size: PLEK[provider].size, server_id: `s-${id}`, ipv4: null, ipv6: null, api_url: null, status: "ready", country: "NL", monthly_cost: PLEK[provider].monthly, ...meer });
let nodes = [rij("n1"), rij("n2")];
const klok = new Set<string>();
const svc = {
  db, self: { id: "self" }, opslagMaten: [], stores: [] as unknown[], opslagStil: new Map(), leider: true, due: (key: string) => !klok.has(key) && !!klok.add(key),
  raft: { isLeader: () => true, status: () => ({ leaderId: "self" }), peers: new Map() }, verdeelNu() {}, referencedBlobs: () => [],
  getSetting, setSettingRaw: setSetting, nodes: (waar = "") => nodes.filter((n) => !/kind ?= ?'data'/.test(waar) || n.kind === "data"), event() {}, policy: () => ({ placement: [] }),
  kostenStand: async () => ({ providers: [{ id: provider, storage: 0, verkeer: 0 }] }),
  cfg: { cluster: "thuis", domain: "x.nl", providers: { scaleway: { token: "t" }, ionos: { token: "t" }, leaseweb: { token: "t" } } as Record<string, object>, dns: [{ type: "desec", name: "dns", token: "y", zone: "x.nl" }], stores: [], image: { ref: "proef@sha256:1" } },
} as any;
let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (method: string, url: string, payload?: unknown) => { const r = await app.inject({ method: method as "GET", url, payload: payload as never, headers: { authorization: `Bearer ${token}` } }); return { code: r.statusCode, json: r.json() }; };
const voorstel = async () => (await vraag("GET", "/api/cluster/groeien")).json.voorstel;
let vrij = 0;
const meet = () => setSetting("node_info", JSON.stringify({
  n1: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: GEMETEN } },
  n2: { version: "1", maat: { cpus: 2, ram: 3.8, schijf: KLEIN }, vult: { perDag: 0.5 * GB } },
}));
const ronde = () => { klok.clear(); return groeiRonde(svc, NU); };

const echteSchijf = fs.statfsSync, echt = { ruimtes: runtime.ruimtes, eraf: verplaatsen.eraf, aan: verplaatsen.aan, now: Date.now };
before(async () => {
  Date.now = () => NU;
  fs.statfsSync = ((..._: unknown[]) => ({ bsize: 1e6, blocks: 200_000, bfree: 190_000, bavail: 190_000 })) as never;
  app = await buildApp(); setPassword(PW); token = createToken(undefined, "test"); setClusterService(svc);
  (runtime as any).ruimtes = async () => [
    { id: "n1", naam: "Een", hier: false, ruimte: { totaal: 200 * GB, vrij: 150 * GB } },
    { id: "n2", naam: "Twee", hier: false, ruimte: { totaal: 60 * GB, vrij: vrij * GB } },
  ];
});
after(async () => { Date.now = echt.now; fs.statfsSync = echteSchijf; (runtime as any).ruimtes = echt.ruimtes; verplaatsen.eraf = echt.eraf; verplaatsen.aan = echt.aan; await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
beforeEach(() => {
  Date.now = () => NU; vrij = 12;
  db.exec("DELETE FROM meldingen; DELETE FROM cluster_jobs; DELETE FROM prijslijsten; DELETE FROM settings WHERE key LIKE 'plaats_%' OR key LIKE 'cluster_%' OR key LIKE 'cost_%' OR key LIKE 'groei_%' OR key IN ('node_info')");
  verplaatsen.eraf = async () => 0; verplaatsen.aan = () => false;
});

test("een schijf boven 25 GB telt bij Kosten en bij groter maken op zijn echte maat", async () => {
  for (const id of ["scaleway", "ionos", "leaseweb"] as const) {
    provider = id; nodes = [rij("n1"), rij("n2")]; meet();
    const p = PLEK[id], prijsGb = getAdapter(id)!.servers!.schijf!.prijsGb!, extra = schijfExtra(prijsGb, GEMETEN)!;
    assert.ok(extra > 1, `${id}: de extra schijf kost meer dan een euro`);
    db.prepare("INSERT OR REPLACE INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)")
      .run(id, p.region, "servers", NU, NU, null, JSON.stringify({ sizes: [{ size: p.size, monthly: p.monthly, cpus: 2, ramGb: 4, label: "" }, { size: p.groot, monthly: p.monthly + 10, cpus: 4, ramGb: 8, label: "" }], schijf: {}, bij: p.bij() }));
    const groot = nodes[0], klein = nodes[1];
    const echtBedrag = r2(p.monthly + prijsBij(svc, id, p.region) + extra), laag = r2(p.monthly + prijsBij(svc, id, p.region));
    assert.equal(r2(metBij(svc, groot)!), echtBedrag, `${id}: Kosten telt de echte schijf`);
    assert.ok(echtBedrag > laag + 1, `${id}: zonder de extra schijf zou Kosten te laag zijn`);

    await vraag("PUT", "/api/kosten", { budget: 500, bevestig: true });
    const g = await groter(svc, klein as never);
    assert.ok(g.keuzes.length, `${id}: er is een grotere server`);
    assert.equal(r2(g.grens!.rest), echtBedrag, `${id}: groter maken telt de andere server met zijn echte schijf`);
    assert.equal(leesGroei(svc).stand, "vraag", "eerst vragen blijft de standaard");
    await ronde();
    const eerst = await voorstel(); assert.ok(eerst?.keus, `${id}: ${JSON.stringify(eerst)}`);
    const zonder = r2(laag + eerst.keus.bedrag), met = r2(echtBedrag + eerst.keus.bedrag);
    assert.ok(zonder < met, `${id}: de echte schijf maakt het geheel duurder`);
    const midden = r2((zonder + met) / 2);
    await vraag("PUT", "/api/kosten", { budget: midden, bevestig: true });
    await ronde();
    const v = await voorstel();
    assert.ok(v?.boven, `${id}: met de echte schijf komt groter maken boven de grens: ${JSON.stringify(v)}`);
    assert.ok(v.boven.totaal > midden, `${id}: het bedrag bij het voorstel telt de echte schijf`);
    assert.equal(v.vooraf, undefined);
    assert.equal(db.prepare("SELECT count(*) FROM cluster_jobs").pluck().get(), 0, `${id}: er wordt niets gekocht`);
  }
});
