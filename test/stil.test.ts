/** Een server die niet meer antwoordt: bericht na vijf minuten, zelf opnieuw starten na tien, en het bijwerken wacht op alle servers. */
import { test, after } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "eigen-stil-"));
process.env.DATA_DIR = tmp; process.env.CLUSTER_FAST = "1"; process.env.EIGEN_UPDATE_TIMEOUT_MS = "60000";
const { db } = await import("../src/db.js");
const { stilRonde, stilSinds } = await import("../src/cluster/stil.js");
const { updateStep } = await import("../src/cluster/updates.js");
const { VERSION } = await import("../src/version.js");
after(() => { db.close(); fs.rmSync(tmp, { recursive: true, force: true }); });
const MIN = 60_000, UUR = 60 * MIN;

function nep(nu: () => number, contact: () => number) {
  const inst: Record<string, string> = {}, gebeurd: string[] = [], herstart: boolean[] = [];
  const rij = (id: string, kind: string, provider: string) => ({ id, kind, provider, region: null, status: "ready", server_id: `s-${id}`, cluster_url: "http://127.0.0.1:1", created: 0 });
  const nodes = [rij("ams", "data", "scaleway"), rij("fra", "data", "upcloud"), rij("hel", "witness", "hetzner")];
  const svc: any = {
    db, self: { id: "fra" }, cfg: { providers: { scaleway: {}, upcloud: {}, hetzner: {} } }, getSetting: (k: string) => inst[k], setSettingRaw: (k: string, v: string) => { inst[k] = v; },
    nodes: () => nodes, event: (_k: string, m: string) => { gebeurd.push(m); }, provider: () => ({ restart: async (_id: string, hard: boolean) => { herstart.push(hard); } }),
    raft: { isLeader: () => true, peers: new Map([["ams", { get lastContact() { return contact(); }, ackSeq: 1e9 }], ["hel", { get lastContact() { return nu(); }, ackSeq: 0 }]]) },
  };
  return { svc, inst, gebeurd, herstart };
}
const berichten = () => db.prepare("SELECT titel, tekst FROM meldingen WHERE soort = 'cloud.server' ORDER BY id").all() as { titel: string; tekst: string }[];

test("stille server: bericht na vijf minuten, opnieuw starten na tien, hooguit drie keer, en bericht als hij terug is", async () => {
  const begin = Date.now(); let nu = begin, weg = true, doet: "terughalen" | "draait" | null = null;
  const { svc, herstart, gebeurd } = nep(() => nu, () => (weg ? begin : nu));
  const loop = async (ms: number) => { for (const tot = nu + ms; nu < tot; nu += 5000) await stilRonde(svc, nu, async () => doet); };
  await loop(4 * MIN); assert.equal(berichten().length, 0);
  // De leiding wisselt: de nieuwe leider hoorde nog nooit iets, maar telt door.
  svc.raft.peers.get("hel"); await loop(2 * MIN);
  assert.equal(berichten().length, 1); assert.match(berichten()[0].tekst, /start hij deze server zelf opnieuw/); assert.equal(herstart.length, 0);
  await loop(5 * MIN); assert.deepEqual(herstart, [false]);
  await loop(2 * UUR); assert.deepEqual(herstart, [false, true, true], "daarna met kracht, en nooit meer dan drie keer per etmaal");
  assert.equal(berichten().length, 1, "één bericht per storing"); assert.equal(stilSinds(svc, "ams"), begin);
  weg = false; await loop(MIN); assert.equal(stilSinds(svc, "ams"), null);
  assert.match(berichten().at(-1)!.titel, /werkt weer/); assert.ok(gebeurd.some((m) => /werkt weer, na 1\d\d minuten/.test(m)));
});

test("eigen wachttijden: later bericht, later opnieuw starten, en hooguit één keer", async () => {
  const begin = Date.now() + 90 * 24 * UUR; let nu = begin; const { svc, inst, herstart } = nep(() => nu, () => begin), voor = berichten().length;
  inst.onderhoud_grenzen = JSON.stringify({ meld: 15, herstart: 30, keren: 1 });
  const loop = async (ms: number) => { for (const tot = nu + ms; nu < tot; nu += 5000) await stilRonde(svc, nu, async () => null); };
  await loop(14 * MIN); assert.equal(berichten().length, voor); await loop(2 * MIN); assert.equal(berichten().length, voor + 1); assert.match(berichten().at(-1)!.tekst, /langer dan 30 minuten/);
  await loop(13 * MIN); assert.equal(herstart.length, 0); await loop(2 * UUR); assert.equal(herstart.length, 1);
});

test("haalt hij zijn gegevens terug, dan starten we hem niet opnieuw", async () => {
  const begin = Date.now(); let nu = begin;
  const { svc, herstart } = nep(() => nu, () => begin);
  for (; nu < begin + UUR; nu += 5000) await stilRonde(svc, nu, async () => (nu % 60_000 < 20_000 ? "terughalen" : null));
  assert.equal(herstart.length, 0); assert.match(berichten().at(-1)!.tekst, /haalt je gegevens terug/);
});

test("heeft hij geen ruimte om terug te halen, dan zeggen we dat en starten we hem niet opnieuw", async () => {
  const begin = Date.now(), aantal = berichten().length; let nu = begin;
  const { svc, herstart } = nep(() => nu, () => begin);
  for (; nu < begin + 5 * UUR; nu += 5000) await stilRonde(svc, nu, async () => "vol");
  assert.equal(herstart.length, 0); assert.equal(berichten().length, aantal + 1); assert.match(berichten().at(-1)!.titel, /te vol/);
});

test("een server die net wordt bijgewerkt is met reden weg", async () => {
  const begin = Date.now(); let nu = begin; const aantal = berichten().length;
  const { svc, herstart } = nep(() => nu, () => begin);
  const { db: echt } = svc; svc.db = { prepare: (sql: string) => (/cluster_jobs/.test(sql) ? { all: () => [{ type: "update", params: "{}", state: '{"current":"ams"}' }] } : echt.prepare(sql)) };
  for (; nu < begin + 15 * MIN; nu += 5000) await stilRonde(svc, nu, async () => null);
  assert.equal(herstart.length, 0); assert.equal(berichten().length, aantal);
});

test("bijwerken: pas naar de volgende server als alle andere weer meedoen, en anders stoppen", async () => {
  let contact = 0; const { svc, inst } = nep(Date.now, () => contact);
  const p = { version: VERSION() }, s = { step: "next", queue: [], klaar: Date.now(), bij: null, vorige: "ams" };
  svc.db = { prepare: (sql: string) => (/_changelog|seq/i.test(sql) ? { get: () => ({ seq: 5, term: 1 }), pluck: () => ({ get: () => 5 }) } : db.prepare(sql)) };
  assert.equal(await updateStep(svc, p, s), undefined, "de vorige doet nog niet mee: wachten");
  const vast = await updateStep(svc, p, { ...s, klaar: Date.now() - 2 * MIN }); assert.match((vast as { fail: string }).fail, /niet alle servers/); assert.match(inst.update_failed ?? (db.prepare("SELECT value FROM settings WHERE key='update_failed'").pluck().get() as string), /doen weer mee/);
  contact = Date.now();
  const bij = await updateStep(svc, p, s) as { state: any }; assert.ok(bij.state.bij);
  assert.equal(await updateStep(svc, p, bij.state), undefined, "eerst even stabiel");
  const door = await updateStep(svc, p, { ...bij.state, bij: Date.now() - 5000 }) as { state: any }; assert.equal(door.state.klaar, null);
});
