/** Kosten, Opslag en kosten en Profiel lezen hetzelfde bedrag voor de hele cloud. */
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "kostensamen-"));
process.env.DATA_DIR = tmp;
const { buildApp } = await import("../src/server.js");
const { createToken, setPassword } = await import("../src/auth.js");
const { db, setSetting } = await import("../src/db.js");
const { setClusterService } = await import("../src/cluster/routes.js");
const k = await import("../src/kosten.js");

const nu = Date.now();
const store = { name: "scaleway-nl-ams", type: "s3", purpose: "replica", region: "nl-ams" };
const svc: any = {
  db, self: { id: "n1" }, dataDir: tmp, cfg: { providers: {}, stores: [store], dns: [] },
  stores: [{ name: store.name, config: store }], nodes: () => [], storeProgress: new Map(), storeFout: new Set(), opslagstemmen: { bekend: () => null },
  raft: { isLeader: () => true, status: () => ({ leaderId: "n1" }), leaderId: "n1", telefoonsEr: () => new Set(), stemtOpslag: false, stemtTelefoon: false },
  elders: { lijst: [] }, policy: () => ({ drillEveryDays: 7, placement: [], minDataNodes: 1, witnesses: 0 }),
  getSetting: (key: string) => (db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value,
  setSettingRaw: setSetting, gewonePrijs: () => 0.016, verdeelNu() {}, opslagMaten: [], kostenStand: async () => stand,
};
const stand = {
  providers: [{ id: "scaleway", name: "Scaleway", servers: 30, storage: 8, verkeer: 1.5, tijdelijk: 0.4, los: 0, bytes: 3e11, total: 39.9, source: "geschat", spent: null, balance: null }],
  total: 39.9, complete: true, sleeping: false, at: nu,
};

let app: Awaited<ReturnType<typeof buildApp>>, token = "";
const vraag = async (url: string) => { const r = await app.inject({ method: "GET", url, headers: { authorization: `Bearer ${token}` } }); assert.equal(r.statusCode, 200, r.body); return r.json(); };

before(async () => {
  app = await buildApp(); setPassword("long-test-password"); token = createToken(); setClusterService(svc);
  k.kostenBron.stand = async () => stand as never;
  setSetting("cost_items", JSON.stringify([{ naam: "Domein", bedrag: 2, per: "maand" }]));
  setSetting("cost_btw", "21");
});
after(async () => { await app.close(); db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });

test("Kosten, Opslag en kosten en Profiel noemen hetzelfde bedrag voor de hele cloud", async () => {
  const kosten = await vraag("/api/kosten"), opslag = await vraag("/api/cluster/opslagkosten"), profiel = await vraag("/api/cluster/profiel");
  assert.equal(opslag.enabled, true);
  assert.equal(profiel.enabled, true);
  assert.equal(opslag.bedrag, kosten.bedrag, "Opslag en kosten laat tijdelijke servers nu weg");
  assert.equal(profiel.kostenBedrag, kosten.bedrag, "Profiel toont nu alleen servers en opslag");
  assert.ok(kosten.bedrag > 39.9, "vaste kosten en btw zitten in het bedrag van Kosten");
});
