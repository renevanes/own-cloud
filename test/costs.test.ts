/**
 * Kosten en budget: de rekenregels (src/cluster/costs.ts), de instellingen voor het cluster, de controle "Kosten"
 * met één melding, en GET /api/costs + POST /api/costs/budget in de beheerconsole.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const base = fs.mkdtempSync(path.join(os.tmpdir(), "kosten-"));
process.env.EIGEN_CONSOLE_LOCAL = "1";
process.env.EIGEN_VAULT = path.join(base, "kluis.json");
process.env.DATA_DIR = path.join(base, "data");

const costs = await import("../src/cluster/costs.js");
const consoleCosts = await import("../src/console/costs.js");
const { consoleSettings } = await import("../src/cluster/admin.js");
const { registerAdapter } = await import("../src/cluster/adapters.js");
const { storeOffers } = await import("../src/console/catalog.js");
const { ClusterService } = await import("../src/cluster/service.js");
const { default: Database } = await import("better-sqlite3");
const { default: prijstabellen } = await import("../src/migraties/202612271633-prijzen.js");
const { default: netverkeer } = await import("../src/migraties/202612290053-netverkeer.js");
const { default: onderdeeltabel } = await import("../src/migraties/202612291015-onderdelen.js");

test("rekenregels: servers, opslag, onbekend en afronden", () => {
  const e = costs.estimate(
    [{ provider: "scaleway", monthly: 6.42 }, { provider: "scaleway", monthly: 0.1 }, { provider: "exoscale", monthly: null }],
    [
      { name: "scaleway-nl-ams", provider: "scaleway", bytes: 10e9, pricePerGbMonth: 0.01606 },
      { name: "hetzner-fsn1", provider: "hetzner", bytes: 1e9, pricePerGbMonth: null },
      { name: "nas", provider: null, bytes: null, pricePerGbMonth: null },
    ],
    (id) => id.toUpperCase(),
  );
  assert.deepEqual(e.providers.map((p) => [p.id, p.name, p.servers, p.storage, p.bytes, p.total, p.source]), [
    ["scaleway", "SCALEWAY", 6.52, 0.16, 10e9, 6.68, "geschat"],
    ["exoscale", "EXOSCALE", null, 0, 0, 0, "geschat"],
    ["hetzner", "HETZNER", 0, null, 1e9, 0, "geschat"],
    ["nas", "NAS", 0, null, null, 0, "geschat"],
  ]);
  assert.equal(e.total, 6.68);
  assert.equal(e.complete, false);
  assert.equal(costs.estimate([], [], (x) => x).complete, true);

  assert.equal(costs.storeOfferId("scaleway-nl-ams-backup", ["scaleway", "scale"]), "scaleway");
  assert.equal(costs.storeOfferId("eigen-nas", ["scaleway"]), null);
  const prices = costs.serverPrices({ hetzner: { fsn1: { data: { size: "cx23", monthly: 4.51 }, witness: { size: "cx23", monthly: 4.51 } } }, exoscale: { x: { data: { size: "s", monthly: null } } } });
  assert.deepEqual(prices, { "hetzner/fsn1/cx23": 4.51 });
  assert.equal(costs.serverPrice(prices, { provider: "hetzner", region: "fsn1", size: "cx23" }), 4.51);
  assert.equal(costs.serverPrice(prices, { provider: "hetzner", region: "fsn1", size: "cx23", monthly_cost: 4.99 }), 4.99);
  assert.equal(costs.serverPrice(prices, { provider: "hetzner", region: "nbg1", size: "cx23" }), null);

  assert.deepEqual([25, "25,50", " 7.5 ", "0", "-1", "1e3", "abc", "", null].map(costs.parseBudget), [25, 25.5, 7.5, null, null, null, null, null, null]);
});

test("lijstprijzen: Scaleway en OVHcloud nagekeken, de rest onbekend (null)", () => {
  const p = Object.fromEntries(storeOffers().map((o) => [o.id, o.pricePerGbMonth]));
  assert.deepEqual([p.scaleway, p.ovh], [0.01606, 0.00661]);
  for (const id of ["hetzner", "upcloud", "exoscale", "aws", "google", "custom"]) assert.equal(p[id], null, id);
  assert.deepEqual(storeOffers().find((o) => o.id === "upcloud")!.priceStep, { gb: 250, price: 5 });
});

test("draaiende servers: wakker, slapend, onbereikbaar", () => {
  const live = { leader: true, nodes: [
    { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", status: "ready", monthly_cost: null },
    { provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", status: "failed", monthly_cost: null },
    { provider: "manual", region: null, size: null, status: "ready" },
  ] };
  assert.deepEqual(consoleCosts.runningServers({ manifest: null, live }), { sleeping: false, nodes: [{ provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", monthly_cost: null }] });
  const manifest = { state: "asleep", topology: [{ kind: "data", provider: "scaleway", region: "nl-ams-1", size: "DEV1-S" }] } as never;
  assert.deepEqual(consoleCosts.runningServers({ manifest, live: null }), { sleeping: true, nodes: [] });
  assert.equal(consoleCosts.runningServers({ manifest: { ...(manifest as object), state: "awake" } as never, live: null }).nodes.length, 1);
});

test("instellingen voor het cluster: budget_month en cost_servers", () => {
  const c = { dns: [], console: { budget: 25.5, catalog: { scaleway: { "nl-ams-1": { data: { size: "DEV1-S", monthly: 6.42 } } } } } } as never;
  const s = consoleSettings(c);
  assert.equal(s.budget_month, "25.5");
  assert.equal(s.cost_servers, JSON.stringify({ "scaleway/nl-ams-1/DEV1-S": 6.42 }));
  assert.equal(consoleSettings({ dns: [], console: {} } as never).budget_month, "", "geen budget: leeg (wist een eerder budget)");
});

test("opslag per aangebroken stap: alle opslag van die aanbieder samen, minstens één stap", () => {
  const step = { gb: 250, price: 5 }, kost = (...bytes: (number | null)[]) => costs.estimate([], bytes.map((b, i) => ({ name: `s${i}`, provider: "upcloud", bytes: b, pricePerGbMonth: null, step })), (id) => id);
  assert.deepEqual([kost(0), kost(100e9, 149e9), kost(250e9), kost(200e9, 51e9)].map((e) => [e.total, e.complete]), [[5, true], [5, true], [5, true], [10, true]]);
  assert.deepEqual([kost(1e9, null).providers[0].storage, kost(null).complete], [null, false], "niet te meten: onbekend");
});

test("cluster: schatting met prijzen van de aanbieder, verbruik en tegoed (refreshCosts), zo min mogelijk vragen", async () => {
  let lists = 0, sizes = 0, accounts = 0, stuk = false;
  const undo = registerAdapter({ id: "nepwolk", name: "Nepwolk", owner: "Test", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true,
    servers: { regions: [], create: () => { throw new Error("niet nodig"); }, fetchSizes: async () => { sizes++; return [{ size: "klein", label: "", ramGb: 2, cpus: 1, monthly: 13 }]; },
      account: async () => { accounts++; if (stuk) throw new Error("stuk"); return { spent: 3.21, balance: 10 }; } },
    storage: { name: "Nepwolk", regions: [], keyHelp: "", pricePerGbMonth: null, priceStep: { gb: 250, price: 5 } } });
  try {
    const settings: Record<string, string> = {}, db = new Database(":memory:"); db.exec(prijstabellen.sql + netverkeer.sql + onderdeeltabel.sql);
    const fake = Object.assign(Object.create(ClusterService.prototype), {
      db, setSettingRaw: (k: string, v: string) => { settings[k] = v; },
      cfg: { providers: { nepwolk: { token: "t" } }, stores: [] },
      getSetting: (k: string) => settings[k],
      nodes: () => [{ provider: "nepwolk", region: "nl", size: "klein", monthly_cost: null }, { provider: "manual", region: "x", size: "y", monthly_cost: null }],
      stores: [{ name: "nepwolk-nl", list: async () => { lists++; return [{ key: "a", size: 2e9 }, { key: "b", size: 1e9 }]; } }],
      storeBytes: new Map(), costs: null, costsBusy: null,
    });
    const s = await fake.kostenStand(false);
    assert.deepEqual([s.total, s.complete, s.sleeping], [18, true, false]);
    assert.deepEqual(s.providers.map((p: any) => [p.id, p.name, p.servers, p.storage, p.bytes, p.spent, p.balance]), [["nepwolk", "Nepwolk", 13, 5, 3e9, 3.21, 10]]);
    await fake.refreshCosts(); await fake.kostenStand(true);
    assert.deepEqual([lists, sizes, accounts], [1, 1, 1], "alles uit de cache");
    // Een andere server met dezelfde database, zoals na een herstart: niets opnieuw tellen of vragen.
    fake.storeBytes = new Map(); fake.costs = null;
    assert.equal((await fake.kostenStand(false)).total, 18); assert.deepEqual([lists, sizes, accounts], [1, 1, 1], "na een herstart uit de database");
    stuk = true; db.exec("UPDATE aanbieder_rekening SET gevraagd = 0");
    const weg = (await fake.refreshCosts()).providers[0];
    assert.deepEqual([weg.spent, weg.balance, accounts], [3.21, 10, 2], "even niet te lezen: de vorige waarde blijft");
    settings.cost_servers = JSON.stringify({ "nepwolk/nl/klein": 9 });
    assert.equal((await fake.refreshCosts()).total, 18, "de eigen prijslijst is nieuwer dan de console");
    db.exec("DELETE FROM prijslijsten");
    assert.equal((await fake.refreshCosts()).total, 14, "zonder eigen prijs geldt die van de console");
    // Oude versies tellen mee voor het volgende blok, een extra server bij een update niet als hele maand, en verkeer staat erbij.
    let versies = 0; Object.assign(fake.stores[0], { config: { type: "s3", name: "nepwolk-nl" }, oudeVersies: async () => { if (++versies > 1) throw new Error("403"); return [{ size: 250e9 }]; } });
    db.exec("CREATE TABLE cluster_jobs (id TEXT, state TEXT); INSERT INTO cluster_jobs VALUES ('j', '{\"nodeId\":\"extra\"}')");
    fake.nodes = () => [{ id: "a", provider: "nepwolk", region: "nl", size: "klein", monthly_cost: 9 }, { id: "extra", provider: "nepwolk", region: "nl", size: "klein", monthly_cost: 9 }];
    settings.update_extra = JSON.stringify({ taken: ["j"] }); settings.cost_tijdelijk = JSON.stringify([{ at: Date.now(), aanbieder: "nepwolk", wat: "oefening", bedrag: 0.05 }]);
    db.prepare("INSERT INTO netverkeer (maand, soort, id, aanbieder, uit, sinds, bij) VALUES (?, 'server', 'a', 'nepwolk', 5000000000, 1, 1)").run(new Date().toISOString().slice(0, 7));
    const met = await fake.refreshCosts();
    assert.deepEqual([met.total, met.complete, met.delen.servers, met.delen.oud, met.delen.verkeer.length], [19.05, false, 1, { bytes: 250e9, bedrag: 5, onbekend: false }, 1], "wat deze aanbieder voor verkeer rekent weten we niet");
    for (const m of fake.storeBytes.values()) { m.at = 0; m.oud.at = 0; } assert.equal((await fake.refreshCosts()).delen.oud.bytes, 250e9, "even niet te lezen: de vorige meting blijft"); assert.equal(versies, 2);
  } finally { undo(); }
});

test("beheerconsole: GET /api/costs en het budget", async () => {
  // Testopslag met een prijs (1000 euro per GB, zodat een klein bestand al meetelt).
  const undo = registerAdapter({ id: "localfs", name: "Testopslag", owner: "Test", home: "NL", signupUrl: "", keyHelp: "", fields: [], testOnly: true,
    storage: { name: "Testopslag", regions: [{ id: "nl", label: "Lokaal", country: "NL", endpoint: "" }], keyHelp: "", pricePerGbMonth: 1000 } });
  try {
    const { buildConsole } = await import("../src/console/server.js");
    const app = await buildConsole();
    let cookie = "";
    const c = async (method: string, url: string, body?: unknown) => {
      const r = await app.inject({ method: method as "GET", url, payload: body as never, headers: cookie ? { cookie } : {} });
      const sc = r.headers["set-cookie"];
      if (sc) cookie = String(Array.isArray(sc) ? sc[0] : sc).split(";")[0];
      return { status: r.statusCode, json: r.json() };
    };
    assert.equal((await c("GET", "/api/costs")).status, 401);
    assert.equal((await c("POST", "/api/setup/create", { domain: "kosten.test", mailbox: "rene", appPassword: "mijn-cloud-wachtwoord", alertEmail: "rene@elders.example", passphrase: "vier losse woorden hier" })).status, 200);
    const st = await c("POST", "/api/stores", { offer: "localfs", region: "nl", purpose: "replica" });
    assert.equal(st.json.ok, true, JSON.stringify(st.json));
    fs.writeFileSync(path.join(base, "opslag", "localfs-nl", "foto.bin"), Buffer.alloc(20_000));

    let k = (await c("GET", "/api/costs?fresh=1")).json;
    assert.deepEqual(k.providers, [{ id: "localfs", name: "Testopslag", servers: 0, storage: 0.02, bytes: 20_000, total: 0.02, source: "geschat" }]);
    assert.equal(k.total, 0.02);
    assert.equal(k.budget, null);
    assert.equal(k.overBudget, false);
    assert.equal(k.sleeping, false);
    assert.equal(typeof k.updatedAt, "number");

    assert.equal((await c("POST", "/api/costs/budget", { budget: "abc" })).status, 400);
    assert.deepEqual((await c("POST", "/api/costs/budget", { budget: "0,01" })).json, { ok: true, budget: 0.01 });
    k = (await c("GET", "/api/costs")).json;
    assert.equal(k.budget, 0.01);
    assert.equal(k.overBudget, true);
    assert.deepEqual((await c("POST", "/api/costs/budget", { budget: null })).json, { ok: true, budget: null });
    assert.equal((await c("GET", "/api/costs")).json.budget, null);
    await app.close();
  } finally {
    undo();
  }
});
