/** Je cloud merkt zelf dat iets vastzit: opnieuw starten met de reserve als vangnet, hooguit een paar keer, en daarna pas de eigenaar erbij. */
import { test } from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { waaromNiet } from "../src/cluster/opslagfout.js";
import { hooguit, vastBron, vastRonde } from "../src/cluster/vastwacht.js";

const MIN = 60_000, UUR = 60 * MIN, nu0 = Date.UTC(2026, 11, 28, 3);

function cloud() {
  const db = new Database(":memory:");
  db.exec(`CREATE TABLE cluster_jobs (id TEXT, type TEXT, status TEXT, state TEXT, after TEXT, error TEXT, updated INTEGER)`);
  const st = { inst: {} as Record<string, string>, los: [] as { naam: string; titel: string; sinds: number; los: true }[], loopt: new Set<string>(), gezegd: [] as string[], over: [] as string[], herstart: 0, reserveBij: true, nu: nu0 };
  vastBron.herstart = () => { st.herstart++; };
  const svc: any = {
    db, leaderInit: true, lusSinds: 0, self: { id: "ams" }, doorloop: { los: () => st.los, loopt: (n: string) => st.loopt.has(n) },
    getSetting: (k: string) => st.inst[k], setSettingRaw: (k: string, v: string) => { st.inst[k] = v; }, event: (_k: string, m: string) => st.gezegd.push(m),
    nodes: () => [{ id: "ams", provider: "scaleway", region: "nl-ams-1" }, { id: "fra", provider: "upcloud", region: "de-fra1" }],
    raft: { isLeader: () => true, status: () => ({ lastSeq: 5000 }), peers: new Map([["fra", { get lastContact() { return st.nu; }, get ackSeq() { return st.reserveBij ? 5000 : 100; } }]]), transferTo: async (id: string) => { st.over.push(id); return true; } },
  };
  return { db, st, svc, ronde: (nu: number) => { st.nu = nu; return vastRonde(svc, nu); } };
}
const stap = (naam: string, sinds: number) => ({ naam, titel: "Een nieuwe server maken", sinds, los: true as const });

test("een stap die niet meer klaar komt: de reserve neemt het over en deze server start opnieuw; wat gewoon lang duurt blijft lopen", async () => {
  const { st, ronde } = cloud();
  st.los = [stap("opdracht:spawn-1", nu0)];
  await ronde(nu0 + 50 * MIN); assert.equal(st.herstart, 0);
  await ronde(nu0 + 61 * MIN); assert.deepEqual([st.herstart, st.over], [1, ["fra"]]);
  assert.match(st.gezegd[0], /zat al 1 uur vast\. .* neemt het over/);
  await ronde(nu0 + 90 * MIN); assert.equal(st.herstart, 1, "niet meteen nog eens");
  assert.ok(hooguit("reconcile") > hooguit("backup") && hooguit("opslag:x") > hooguit("dns"));
  st.los = [stap("backup", nu0)]; await ronde(nu0 + 3.5 * UUR); assert.equal(st.herstart, 1, "een volledige back-up mag uren duren");
});

test("is de reserve niet bij, dan start hij opnieuw zonder over te dragen; ook als de hoofdlus zelf stilstaat", async () => {
  const { st, svc, ronde } = cloud(); st.reserveBij = false; svc.lusSinds = nu0;
  await ronde(nu0 + 20 * MIN); assert.equal(st.herstart, 0);
  await ronde(nu0 + 31 * MIN); assert.deepEqual([st.herstart, st.over], [1, []]);
});

test("helpt het niet, dan stopt het proberen en hoort de eigenaar het één keer; kan het niet, dan meteen", async () => {
  const { st, ronde } = cloud();
  for (let u = 0; u < 20; u++) { st.los = [stap("dns", nu0 + u * UUR - 90 * MIN)]; await ronde(nu0 + u * UUR); }
  assert.equal(st.herstart, 3, "drie keer per etmaal"); assert.equal(st.gezegd.filter((m) => /zit al/.test(m)).length, 1);
  const twee = cloud(); vastBron.herstart = null; twee.st.los = [stap("dns", nu0)]; await twee.ronde(nu0 + 2 * UUR);
  assert.match(twee.st.gezegd.join(), /zit al 2 uur vast/);
});

test("koos de eigenaar voor vragen, dan gebeurt er niets zonder antwoord", async () => {
  const { st, ronde } = cloud(); st.inst.onderhoud = JSON.stringify({ stand: "alles" }); st.los = [stap("dns", nu0)];
  await ronde(nu0 + 2 * UUR); assert.equal(st.herstart, 0);
});

test("een opdracht waar uren niets aan verandert stopt; een back-uptest, proefdraaien en wat op een ander wacht niet", async () => {
  const { db, st, ronde } = cloud();
  const zet = (id: string, type: string, x: { state?: object; after?: string; updated?: number } = {}) => db.prepare("INSERT INTO cluster_jobs VALUES (?,?,'running',?,?,NULL,?)").run(id, type, JSON.stringify(x.state ?? {}), x.after ?? null, x.updated ?? nu0);
  zet("oud", "update"); zet("test", "drill"); zet("proef", "update", { state: { proef: { tot: nu0 + 30 * UUR } } }); zet("bezig", "spawn"); st.loopt.add("opdracht:bezig");
  zet("vers", "move", { updated: nu0 + 5 * UUR }); zet("na", "remove", { after: "vers" });
  await ronde(nu0 + 5 * UUR); assert.equal(db.prepare("SELECT COUNT(*) FROM cluster_jobs WHERE status = 'failed'").pluck().get(), 0);
  await ronde(nu0 + 7 * UUR); assert.deepEqual(db.prepare("SELECT id FROM cluster_jobs WHERE status = 'failed'").pluck().all(), ["oud"]);
});

test("waarom een opslag niets aanneemt", () => {
  assert.deepEqual(["a: PUT x → 403 <Code>AccessDenied</Code>", "a: PUT x → 402", "a: PUT x → 403 QuotaExceeded", "a: PUT x → 503", "connect ETIMEDOUT", "raar"].map(waaromNiet), ["sleutel", "tegoed", "tegoed", "stil", "stil", "anders"]);
});
