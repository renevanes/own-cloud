/** Elke dag bewaren wat elke server en elke opslagplek kost. Het scherm laat het nog niet zien. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-kostendag-"));
process.env.DATA_DIR = path.join(tmp, "data");
await import("../src/server.js");
const { db } = await import("../src/db.js");
const { default: Database } = await import("better-sqlite3");
const { ClusterService } = await import("../src/cluster/service.js");
const { bewaarDag, dagSom, dagVan, dagenBewaard, dagenVan, opslagMaand } = await import("../src/cluster/kostendag.js");
const { default: prijstabellen } = await import("../src/migraties/202612271633-prijzen.js");
const { default: netverkeer } = await import("../src/migraties/202612290053-netverkeer.js");
const { default: onderdelen } = await import("../src/migraties/202612291015-onderdelen.js");
const { default: dagen } = await import("../src/migraties/202612311458-kostendagen.js");

after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

function cloud() {
  const settings: Record<string, string> = {};
  const mem = new Database(":memory:");
  mem.exec(prijstabellen.sql + netverkeer.sql + onderdelen.sql + dagen.sql);
  mem.prepare("INSERT INTO prijslijsten (aanbieder, regio, soort, nagekeken, gevraagd, fout, inhoud) VALUES (?,?,?,?,?,?,?)")
    .run("scaleway", "nl-ams-1", "servers", Date.now(), Date.now(), null, JSON.stringify({ sizes: [{ size: "DEV1-S", monthly: 6.42, cpus: 2, ramGb: 4, label: "" }], schijf: {}, bij: 0 }));
  const node = { id: "n2", kind: "data", provider: "scaleway", region: "nl-ams-1", size: "DEV1-S", status: "ready", monthly_cost: 6.42, created: 1, server_id: "s2", country: "NL" };
  settings.node_info = JSON.stringify({ n2: { version: "1", features: ["kostendag-v1"], maat: { cpus: 2, ram: 4, schijf: 25 } } });
  const store = { name: "scaleway-nl-ams", config: { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" }, list: async () => [{ key: "a", size: 2e9 }], oudeVersies: async () => [] };
  const fake = Object.assign(Object.create(ClusterService.prototype), {
    db: mem, setSettingRaw: (key: string, v: string) => { settings[key] = v; },
    cfg: { providers: { scaleway: { token: "t" } }, stores: [store.config] },
    getSetting: (key: string) => settings[key],
    nodes: () => [node],
    stores: [store], storeBytes: new Map(), costs: null, costsBusy: null,
    self: { id: "n1" }, raft: { isLeader: () => true },
    gewonePrijs: () => 0.01,
  });
  return { fake, mem };
}

test("een blok opslag wordt verdeeld naar wat er staat", () => {
  const maand = opslagMaand([
    { name: "a", provider: "hetzner", bytes: 250e9, pricePerGbMonth: null, step: { gb: 1000, price: 6.49 }, archief: false },
    { name: "b", provider: "hetzner", bytes: 750e9, pricePerGbMonth: null, step: { gb: 1000, price: 6.49 }, archief: false },
  ]);
  assert.equal(Math.round(maand.get("a")! * 100) / 100, 1.62);
  assert.equal(Math.round(maand.get("b")! * 100) / 100, 4.87);
});

test("na het bijwerken staat per server en opslagplek wat die dag kost", async () => {
  const { fake, mem } = cloud();
  const stand = await fake.refreshCosts();
  const dag = dagVan(Date.now());
  const rijen = mem.prepare("SELECT soort, id, maand, bedrag FROM cost_dagen WHERE dag = ? ORDER BY soort, id").all(dag) as { soort: string; id: string; maand: number | null; bedrag: number | null }[];
  assert.equal(rijen.length, 2);
  const server = rijen.find((r) => r.soort === "server")!, opslag = rijen.find((r) => r.soort === "opslag")!;
  assert.equal(server.id, "n2");
  assert.equal(server.maand, stand.providers[0].servers);
  assert.ok(server.bedrag !== null && server.bedrag > 0);
  assert.equal(opslag.id, "scaleway-nl-ams");
  assert.equal(opslag.maand, 0.02);
  const opnieuw = await fake.refreshCosts();
  assert.equal((mem.prepare("SELECT COUNT(*) AS n FROM cost_dagen").get() as { n: number }).n, 2, "dezelfde dag blijft één regel per server en plek");
  assert.equal(opnieuw.providers[0].servers, server.maand);
  assert.equal(dagenBewaard(mem), 1);
  assert.ok((dagSom(mem) ?? 0) > 0);
  assert.equal(dagenVan(mem, "server", "n2")[0]?.dag, dag);
});

test("een nagebootste cloud zonder eigen server laat het bijwerken van de kosten gewoon doorgaan", async () => {
  const { fake } = cloud();
  delete fake.self;
  const stand = await fake.refreshCosts();
  assert.equal(typeof stand.total, "number");
});

test("een onbekende prijs blijft leeg, en een oude dag gaat na twee jaar weg", () => {
  const { fake, mem } = cloud();
  const nu = Date.parse("2026-12-31T12:00:00Z");
  mem.prepare("INSERT INTO cost_dagen (dag, soort, id, aanbieder, naam, maand, bedrag, bij) VALUES (?,?,?,?,?,?,?,?)")
    .run("2024-12-01", "server", "oud", "scaleway", "Oud", 1, 0.03, nu);
  bewaarDag(fake, [{ id: "n2", provider: "scaleway", monthly: null }], [{ name: "scaleway-nl-ams", provider: "scaleway", bytes: null, pricePerGbMonth: 0.01, step: null, archief: false }], nu);
  const rijen = mem.prepare("SELECT dag, soort, maand, bedrag FROM cost_dagen ORDER BY dag, soort").all() as { dag: string; soort: string; maand: number | null; bedrag: number | null }[];
  assert.deepEqual(rijen.map((r) => [r.dag, r.soort, r.maand, r.bedrag]), [["2026-12-31", "opslag", null, null], ["2026-12-31", "server", null, null]]);
});
