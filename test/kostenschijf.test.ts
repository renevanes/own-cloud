/** Kosten, de grens en Opslag en kosten tellen de echte schijf, net als Profiel. Een grotere schijf bij Scaleway, IONOS of Leaseweb hoort erbij. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-kostenschijf-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db, setSetting, getSetting } = await import("../src/db.js");
const { default: Database } = await import("better-sqlite3");
const { ClusterService } = await import("../src/cluster/service.js");
const { getAdapter } = await import("../src/cluster/adapters.js");
const { staat } = await import("../src/cluster/profiel.js");
const { prijsBij } = await import("../src/cluster/prijzen.js");
const { scalewaySchijf, SCALEWAY_ADRES } = await import("../src/cluster/tarieven.js");
const { r2 } = await import("../src/cluster/costs.js");
const { default: prijstabellen } = await import("../src/migraties/202612271633-prijzen.js");
const { default: netverkeer } = await import("../src/migraties/202612290053-netverkeer.js");
const { default: onderdeeltabel } = await import("../src/migraties/202612291015-onderdelen.js");
const k = await import("../src/kosten.js");

after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

/** Een schijf van 125 GB meet zelf ongeveer 120 GB. */
const GEMETEN = 120;
const PLEK = {
  scaleway: { region: "nl-ams-1", size: "DEV1-S", monthly: 6.42, bij: () => SCALEWAY_ADRES + 25 * scalewaySchijf() },
  ionos: { region: "de-fra", size: "vcpu-2-4", monthly: 23.36, bij: () => Math.round((5 + 25 * 0.07) * (730 / 720) * 100) / 100 },
  leaseweb: { region: "eu-west-3-az1", size: "lsw.c6a.large", monthly: 33.73, bij: () => 3 + 25 * 0.078 },
} as const;

function cloud(provider: keyof typeof PLEK, schijf: number | undefined) {
  const p = PLEK[provider], settings: Record<string, string> = {};
  const mem = new Database(":memory:");
  mem.exec(prijstabellen.sql + netverkeer.sql + onderdeeltabel.sql);
  mem.prepare("INSERT INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)")
    .run(provider, p.region, "servers", Date.now(), Date.now(), null, JSON.stringify({ sizes: [{ size: p.size, monthly: p.monthly, cpus: 2, ramGb: 4, label: "" }], schijf: {}, bij: p.bij() }));
  const node = { id: "n2", kind: "data", provider, region: p.region, size: p.size, status: "ready", monthly_cost: p.monthly, created: 1, server_id: "s2", country: "NL" };
  settings.node_info = JSON.stringify({ n2: { version: "1", maat: { cpus: 2, ram: 4, ...(schijf === undefined ? {} : { schijf }) } } });
  const fake = Object.assign(Object.create(ClusterService.prototype), {
    db: mem, setSettingRaw: (key: string, v: string) => { settings[key] = v; },
    cfg: { providers: { [provider]: { token: "t" } }, stores: [] },
    getSetting: (key: string) => settings[key],
    nodes: () => [node],
    stores: [], storeBytes: new Map(), costs: null, costsBusy: null,
    self: { id: "n1" }, raft: { isLeader: () => true },
  });
  return { fake, settings, p, node };
}

test("een grotere schijf telt bij Kosten zoals bij Profiel, bij Scaleway, IONOS en Leaseweb", async () => {
  for (const provider of ["scaleway", "ionos", "leaseweb"] as const) {
    const { fake, p } = cloud(provider, GEMETEN);
    const prijsGb = getAdapter(provider)!.servers!.schijf!.prijsGb!;
    const extra = Math.max(0, GEMETEN * 1.04 - 25 - 5) * prijsGb;
    const s = await fake.refreshCosts();
    const nu = staat(fake, {})[0];
    assert.equal(r2(nu.bedrag!), r2(p.monthly + prijsBij(fake, provider, p.region) + extra), `${provider}: Profiel telt de extra schijf`);
    assert.equal(s.providers[0].servers, r2(nu.bedrag!), `${provider}: Kosten telt dezelfde schijf als Profiel`);
    assert.equal(s.complete, true, `${provider}: de maat is bekend`);
    k.kostenBron.stand = async () => s;
    const o = k.overzicht(s);
    assert.equal(o.bedrag, r2(nu.bedrag!), `${provider}: de grens ziet hetzelfde bedrag`);
    assert.equal(o.compleet, true);
    assert.ok(r2(nu.bedrag!) > r2(p.monthly + p.bij()), `${provider}: zonder de extra schijf zou het te laag zijn`);
  }
});

test("zonder maat of prijs per GB telt de schijf niet als 25 GB, en Kosten zegt dat", async () => {
  const { fake, p } = cloud("scaleway", undefined);
  const s = await fake.refreshCosts();
  const zonderSchijf = r2(p.monthly + p.bij() - 25 * scalewaySchijf());
  assert.equal(s.providers[0].servers, zonderSchijf, "niet stil 25 GB");
  assert.equal(s.complete, false);
  assert.equal(s.delen.schijfOnbekend, true);
  assert.equal(staat(fake, {})[0].bedrag, null, "Profiel beslist dan niet zelf");
  k.kostenBron.stand = async () => s;
  const o = k.overzicht(s);
  assert.equal(o.compleet, false);
  assert.equal(k.grensBeeld(o).bekend, false, "zonder maat geen voorstel voor de grens");
});

test("ging het bedrag omhoog door grotere schijven, dan staat dat één keer op Kosten", async () => {
  const { fake, settings } = cloud("scaleway", GEMETEN);
  settings.cost_history = JSON.stringify({ "2026-11": { total: 12, spent: null, users: {} } });
  await fake.refreshCosts();
  const eerst = JSON.parse(settings.cost_schijf_meer);
  assert.equal(eerst.gezien, false);
  assert.ok(eerst.meer > 1, "de extra schijf zit in het verschil");
  setSetting("cost_schijf_meer", settings.cost_schijf_meer);
  assert.equal(k.schijfMeer()?.meer, eerst.meer);
  k.zagSchijfMeer();
  assert.equal(k.schijfMeer(), null);
  settings.cost_schijf_meer = getSetting("cost_schijf_meer")!;
  await fake.refreshCosts();
  assert.equal(JSON.parse(settings.cost_schijf_meer).gezien, true, "daarna niet opnieuw");
});

test("een nieuwe cloud krijgt die zin niet, ook niet als de schijf later groeit", async () => {
  const { fake, settings } = cloud("scaleway", GEMETEN);
  await fake.refreshCosts();
  assert.deepEqual(JSON.parse(settings.cost_schijf_meer), { meer: 0, gezien: true });
  assert.equal(k.schijfMeer(), null);
});

test("komt de grens alleen door die schijf, dan past Profiel niets vanzelf aan", async (t) => {
  process.env.CLUSTER_FAST = "1";
  t.after(() => { delete process.env.CLUSTER_FAST; });
  const { registerAdapter } = await import("../src/cluster/adapters.js");
  const { profielRonde, opnieuwAfwegen } = await import("../src/cluster/profiel.js");
  const { kiesGrens } = await import("../src/kostengrens.js");
  t.after(registerAdapter({ id: "schijfwolk", name: "Schijfwolk", owner: "", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true, servers: {
    regions: [{ id: "a", label: "A", city: "Aa", country: "NL" }], create: () => { throw new Error("niet echt"); },
    fetchSizes: async () => [{ size: "s", label: "", ramGb: 4, cpus: 2, monthly: 8 }, { size: "klein", label: "", ramGb: 4, cpus: 2, monthly: 4 }],
    fetchBij: async () => 1, schijf: { kies: true, prijsGb: 0.1 },
  } }));
  const mem = new Database(":memory:");
  mem.exec(prijstabellen.sql + netverkeer.sql + onderdeeltabel.sql);
  mem.exec((await import("../src/migraties/202612281314-aanbiederoordeel.js")).default.sql);
  mem.exec("CREATE TABLE cluster_jobs (id TEXT, type TEXT, params TEXT, state TEXT, status TEXT, after TEXT, error TEXT, attempts INTEGER DEFAULT 0, created INTEGER, updated INTEGER)");
  mem.prepare("INSERT INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)")
    .run("schijfwolk", "a", "servers", Date.now(), Date.now(), null, JSON.stringify({ sizes: [{ size: "s", monthly: 8, cpus: 2, ramGb: 4, label: "" }, { size: "klein", monthly: 4, cpus: 2, ramGb: 4, label: "" }], schijf: {}, bij: 1 }));
  const settings: Record<string, string> = {};
  const nodes = [{ id: "n1", kind: "data", provider: "schijfwolk", region: "a", size: "s", status: "ready", monthly_cost: 8, created: 1, server_id: "s1", country: "NL" }];
  settings.node_info = JSON.stringify({ n1: { version: "1", maat: { cpus: 2, ram: 4, schijf: 120 } } });
  settings.plaats_voorkeur = JSON.stringify({ profiel: "zuinig", uitval: 0, eigendom: 0, prijs: 0, rust: 0, backup: 0, max: 15, zelf: true, beslist: 0, kopie: 2, opslag: 0, kracht: 0, ruimte: 0, kleiner: 0, eisen: {} });
  for (const [key, v] of Object.entries(kiesGrens((k) => settings[k], 15, true))) settings[key] = v;
  const nep = {
    db: mem, self: { id: "leider" }, dnsDirty: false, raft: { isLeader: () => true, status: () => ({ leaderId: "leider" }) },
    nodes: () => nodes, event() {}, getSetting: (k: string) => settings[k], setSettingRaw: (k: string, v: string) => { settings[k] = v; },
    kostenStand: async () => ({ providers: [{ storage: 0, verkeer: 0 }], total: 20, complete: true }),
    cfg: { providers: { schijfwolk: { token: "t" } }, dns: [{ type: "file" }], stores: [] },
  } as any;
  // Zonder de extra schijf: 8 + 1 = 9. Met de schijf van 120 GB: 9 + 9,48 = 18,48. De grens van 15 ligt ertussen.
  const extra = Math.max(0, 120 * 1.04 - 25 - 5) * 0.1;
  assert.ok(9 < 15 && 9 + extra > 15);
  opnieuwAfwegen(); await profielRonde(nep, Date.now());
  opnieuwAfwegen(); await profielRonde(nep, Date.now() + 2 * 864e5);
  assert.equal(mem.prepare("SELECT count(*) FROM cluster_jobs").pluck().get(), 0, "niets gekocht en niets weggehaald");
  assert.equal(settings.plaats_vooraf ?? "", "", "ook niet aangekondigd om het zelf te doen");
  assert.ok(settings.plaats_gemeld, "er is wel een advies, maar zonder uitvoeren");
});

test("komt de grens alleen door die schijf, dan waarschuwt Kosten en koopt of haalt niets weg", async () => {
  const { fake, settings, p } = cloud("scaleway", GEMETEN);
  const s = await fake.refreshCosts();
  const oud = r2(p.monthly + p.bij()), nieuw = s.providers[0].servers!;
  assert.ok(nieuw > oud + 1);
  setSetting("cost_budget", String(r2((oud + nieuw) / 2)));
  k.kostenBron.stand = async () => s;
  const o = k.overzicht(s);
  assert.equal(o.niveau, "over");
  db.exec("DELETE FROM meldingen");
  await k.kostenRonde(s);
  const titels = db.prepare("SELECT titel FROM meldingen ORDER BY id").pluck().all() as string[];
  assert.deepEqual(titels, ["Je cloud komt boven je grens"]);
  assert.equal(db.prepare("SELECT count(*) FROM cluster_jobs").pluck().get(), 0, "geen opdracht om te kopen of weg te halen");
});
