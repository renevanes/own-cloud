/**
 * Wie er meebeslist over de leiding, bij elke indeling (src/cluster/stemmers.ts en raft.ts): eerst de regels, dan echte verkiezingen tussen
 * nagebootste servers, met servers die komen, gaan, uitvallen en elkaar niet meer kunnen bereiken. Er mag nooit een tweede leider zijn.
 */
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Member } from "../src/cluster/config.js";
import { RaftNode, type DataLog } from "../src/cluster/raft.js";
import { bevestigdOp, neemtOver, stemmers, voorbij } from "../src/cluster/stemmers.js";
import { openMsg, sealMsg } from "../src/cluster/transport.js";

const lid = (id: string, kind: "data" | "witness" = "data", voter = true): Member => ({ id, kind, clusterUrl: `http://${id}`, voter });
const stemt = (l: Member[], leider: string, doel?: string) => stemmers(l, leider, doel).filter((m) => m.voter).map((m) => m.id);
const a = lid("a"), b = lid("b"), c = lid("c"), w = lid("w", "witness"), v = lid("v", "witness");

test("alleen als een ander het vanzelf kan overnemen, stemt die mee", () => {
  assert.deepEqual(stemt([a], "a"), ["a"]);
  assert.deepEqual(stemt([a, b], "a"), ["a"], "een reserve zonder scheidsrechter houdt de cloud niet op");
  assert.deepEqual(stemt([a, b], "a", "b"), ["a", "b"], "krijgt hij de leiding, dan stemt hij eerst mee");
  assert.deepEqual(stemt([a, w], "a"), ["a"]); assert.deepEqual(stemt([a, w, v], "a"), ["a"], "scheidsrechters zonder reserve beslissen niets");
  for (const l of [[a, b, w], [a, b, c], [a, b, c, w, v]]) assert.deepEqual(stemt(l, "a"), l.map((m) => m.id));
  assert.deepEqual(stemt([a, b, lid("w", "witness", false)], "a"), ["a"], "de scheidsrechter is nog niet klaar");
  assert.deepEqual([[a], [a, b], [a, w, v], [a, b, w], [a, b, c]].map(neemtOver), [false, false, false, true, true]);
});

test("een eerdere groep telt tot genoeg servers de nieuwe kennen", () => {
  const op = (t: Record<string, number>) => (id: string) => t[id] ?? 0, g = (leden: Member[]) => ({ leden, sinds: 100 });
  assert.equal(bevestigdOp([a, b, w], op({ a: 9, b: 5, w: 1 })), 5); assert.equal(bevestigdOp([a, b], op({ a: 9, b: 5 })), 5);
  assert.ok(voorbij(g([a, b]), [a], op({ a: 100 })), "de ander heeft de stem van de leider nodig, en krijgt die niet");
  assert.ok(!voorbij(g([a, b, w]), [a], op({ a: 100, b: 99, w: 99 }))); assert.ok(voorbij(g([a, b, w]), [a], op({ a: 100, w: 100 })));
  assert.ok(!voorbij(g([a, b, c, w]), [a, b, c], op({ a: 100, b: 100 }))); assert.ok(voorbij(g([a, b, c, w]), [a, b, c], op({ a: 100, b: 100, c: 100 })));
});

// ───────── Nagebootste servers ─────────

const sleutel = Buffer.alloc(32, 7), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stemmers-")), GEWOON = { heartbeat: 40, lease: 800, sticky: 1000, electionMin: 1200, electionMax: 1800, rpcTimeout: 300 };
/** Voor de proef met toeval: hoe korter, hoe meer er in een paar seconden gebeurt. */
const SNEL: typeof GEWOON = { heartbeat: 20, lease: 240, sticky: 320, electionMin: 400, electionMax: 650, rpcTimeout: 80 };
const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alle: Server[] = [];
class Server {
  raft!: RaftNode; server!: http.Server; lid!: Member; aan = false; afgesneden = new Set<string>(); seq = 0; private lease = 0;
  constructor(readonly net: Net, readonly id: string, readonly kind: "data" | "witness") {}
  async open() {
    this.server = http.createServer((req, res) => {
      const stuk: Buffer[] = []; req.on("data", (d) => stuk.push(d)); req.on("end", async () => {
        if (!this.aan) return void res.destroy();
        const m = openMsg(sleutel, Buffer.concat(stuk)) as { type: string } & Record<string, unknown>, van = String(m.leaderId ?? m.candidateId ?? "");
        if (this.afgesneden.has(van)) return void res.destroy();
        const uit = await this.raft.handle(m); if (this.net.op(van)?.afgesneden.has(this.id)) return void res.destroy();
        res.end(sealMsg(sleutel, uit));
      });
    });
    await new Promise<void>((r) => this.server.listen(0, "127.0.0.1", r)); alle.push(this);
    this.lid = { id: this.id, kind: this.kind, clusterUrl: `http://127.0.0.1:${(this.server.address() as { port: number }).port}`, voter: true };
  }
  start(eerste = false) {
    const log: DataLog | null = this.kind === "witness" ? null : { last: () => ({ seq: this.seq, term: 0 }), termAt: () => 0, firstSeq: () => 1, entriesAfter: () => [], apply: (prev) => (this.seq = Math.max(this.seq, prev)), setTerm: () => {}, setLease: (u) => { this.lease = u; }, ensureSequence: () => {} };
    this.raft = new RaftNode(this.lid, sleutel, path.join(tmp, `${this.net.naam}-${this.id}.json`), log, { leaderMembers: () => this.net.register.map((s) => s.lid) });
    (this.raft as unknown as { t: typeof GEWOON }).t = this.net.tempo; this.aan = true;
    this.raft.start({ seeds: this.net.register.map((s) => s.lid), bootstrapLeader: eerste });
  }
  stop() { this.aan = false; this.raft?.stop(); this.lease = 0; }
  /** Mag deze server nu schrijven? */
  schrijft() { return this.aan && this.raft.isLeader() && this.lease > Date.now(); }
}
class Net {
  register: Server[] = []; servers: Server[] = [];
  constructor(readonly naam: string, readonly tempo = GEWOON) {}
  op(id: string) { return this.servers.find((s) => s.id === id); }
  async erbij(id: string, kind: "data" | "witness" = "data") { const s = new Server(this, id, kind); await s.open(); this.servers.push(s); this.register.push(s); s.start(this.register.length === 1); return s; }
  eruit(s: Server) { this.register = this.register.filter((x) => x !== s); }
  leiders() { return this.servers.filter((s) => s.schrijft()); }
  async leider(ms = 8000) { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { const l = this.leiders(); if (l.length === 1) return l[0]; } throw new Error(`${this.naam}: geen leider`); }
  /** Blijft dezelfde server de hele tijd schrijven? */
  async blijft(s: Server, ms = 2500) { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { assert.ok(s.schrijft(), `${this.naam}: ${s.id} moet door kunnen`); assert.equal(this.leiders().length, 1); } }
}
after(() => { for (const s of alle) { s.stop(); s.server.closeAllConnections(); s.server.close(); } fs.rmSync(tmp, { recursive: true, force: true }); });

describe("echte verkiezingen", { concurrency: true }, () => {
test("reserve zonder scheidsrechter: valt hij weg, dan gaat de cloud door; en de leiding wisselt nog gewoon", async () => {
  const n = new Net("twee"), een = await n.erbij("a"), twee = await n.erbij("b"); await n.leider(); await wacht(400);
  twee.stop(); await n.blijft(een); twee.start(); await wacht(400); assert.equal(await n.leider(), een);
  assert.equal(await een.raft.transferTo("b", 3000), true); assert.equal(await n.leider(), twee);
  een.stop(); await n.blijft(twee); een.start(); await wacht(400);
  // De oude leider komt terug terwijl hij de nieuwe niet kan bereiken: hij mag niet op eigen houtje verder.
  een.stop(); een.afgesneden.add("b"); twee.afgesneden.add("a"); een.start(); await n.blijft(twee); een.afgesneden.clear(); twee.afgesneden.clear();
  // Is de ander er niet, dan verandert er niets.
  een.stop(); await wacht(GEWOON.lease + 100); assert.equal(await twee.raft.transferTo("a", 900), false); await n.blijft(twee, 1000);
  // De leider start opnieuw terwijl de reserve weg is.
  twee.stop(); await wacht(100); twee.start(); assert.equal(await n.leider(), twee);
});

test("met een scheidsrechter erbij neemt de reserve het vanzelf over, en weer zonder gaat de cloud ook door", async () => {
  const n = new Net("drie"), een = await n.erbij("a"), twee = await n.erbij("b"), der = await n.erbij("w", "witness"); await n.leider(); await wacht(500);
  een.stop(); assert.equal(await n.leider(), twee); een.start(); await wacht(600); assert.equal(await n.leider(), twee);
  // De scheidsrechter gaat eruit terwijl de andere dataserver ook weg is: de leider mag door zodra de scheidsrechter het weet.
  een.stop(); n.eruit(der); await wacht(500); assert.equal(twee.raft.wisselt, false); der.stop(); await n.blijft(twee);
  een.start(); await n.blijft(twee, 700); n.eruit(een); await wacht(100); een.stop(); await n.blijft(twee, 500);
});

test("een server die de leider even niet hoort, zet hem niet af: ook niet als de scheidsrechter net herstart is", async () => {
  const n = new Net("gezond"), een = await n.erbij("a"), twee = await n.erbij("b"), der = await n.erbij("w", "witness"); await n.leider(); await wacht(500);
  const term = een.raft.term;
  een.afgesneden.add("b"); twee.afgesneden.add("a"); await n.blijft(een, 3000);
  for (let i = 0; i < 4; i++) { der.stop(); der.start(); await n.blijft(een, 300); }
  een.afgesneden.clear(); twee.afgesneden.clear(); await n.blijft(een, 1500);
  assert.equal(een.raft.term, term, "er is geen verkiezing geweest");
});

test("wie wijzigingen mist, laat de server die ze wel heeft voorgaan; kan die het niet worden, dan neemt hij het toch over", async () => {
  const n = new Net("voorgaan"), een = await n.erbij("a"), twee = await n.erbij("b"); await n.erbij("w", "witness"); await n.leider(); await wacht(500);
  /** Beide dataservers herstarten; de laatste wijzigingen van a kwamen nergens anders aan, en b is er steeds als eerste bij. */
  const herstart = async () => { een.stop(); twee.stop(); await wacht(GEWOON.sticky + 100); een.seq = twee.seq + 5; een.start(); twee.start(); geduld(twee, 0); };
  const geduld = (s: Server, ms: number) => { (s.raft as unknown as { electionTimeout: number }).electionTimeout = ms; };
  await herstart(); assert.equal(await n.leider(), een);
  await wacht(300); await herstart(); geduld(een, 1e9); assert.equal(await n.leider(), twee, "a neemt zijn kans niet");
});

test("één server met scheidsrechters: die kunnen gewoon uitvallen", async () => {
  const n = new Net("een"), een = await n.erbij("a"), w1 = await n.erbij("w", "witness"), w2 = await n.erbij("v", "witness"); await n.leider(); await wacht(400);
  w1.stop(); w2.stop(); await n.blijft(een);
});

test("nooit twee leiders, wat er ook komt, gaat, uitvalt of afgesneden raakt", { timeout: 60_000 }, async () => {
  const duur = Number(process.env.PROEF_MS ?? 8000), begin = Number(process.env.PROEF_ZAAD ?? Date.now() % 1e6);
  await Promise.all([0, 1, 2, 3].map(async (k) => {
    let z = begin + k * 7919, nr = 0; const kans = () => ((z = (z * 48271) % 2147483647) / 2147483647), kies = <X>(l: X[]) => l[Math.floor(kans() * l.length)];
    const n = new Net(`proef-${k}`, SNEL), gedaan: string[] = []; await n.erbij("s0"); await n.leider();
    const doe = async () => {
      const l = n.leiders()[0], anders = n.register.filter((s) => s !== l), s = kies(anders), x = kans();
      if (x < 0.22 && n.register.length < 5 && l) { const id = `s${++nr}`, soort = kans() < 0.6 ? "data" : "witness"; gedaan.push(`+${id}/${soort}`); await n.erbij(id, soort); }
      else if (x < 0.36 && s && l && !l.raft.wisselt) { gedaan.push(`-${s.id}`); n.eruit(s); if (kans() < 0.5) setTimeout(() => s.stop(), 60); } // soms blijft hij nog draaien, met wat hij wist
      else if (x < 0.5) { const t = kies(n.register); if (t.aan) { gedaan.push(`uit ${t.id}`); t.stop(); } }
      else if (x < 0.68) for (const t of n.register) { if (!t.aan) { gedaan.push(`aan ${t.id}`); t.start(); } }
      else if (x < 0.8 && s?.kind === "data" && l) { gedaan.push(`leiding ${l.id}>${s.id}`); void l.raft.transferTo(s.id, 800).catch(() => {}); }
      else if (x < 0.9 && n.servers.length > 1) { const p = kies(n.servers), q = kies(n.servers); if (p !== q) { gedaan.push(`knip ${p.id}|${q.id}`); p.afgesneden.add(q.id); q.afgesneden.add(p.id); } }
      else for (const t of n.servers) t.afgesneden.clear();
    };
    for (const tot = Date.now() + duur; Date.now() < tot; ) {
      await doe();
      for (const even = Date.now() + 40 + kans() * 400; Date.now() < even; await wacht(4)) { const l = n.leiders(); assert.ok(l.length < 2, `twee leiders (${l.map((s) => s.id)}), zaad ${begin}, na: ${gedaan.slice(-14).join(", ")}`); }
    }
    // Alles weer aan en verbonden: dan komt er altijd weer precies één leider.
    for (const t of n.servers) t.afgesneden.clear(); for (const t of n.register) if (!t.aan) t.start();
    await n.leider(10_000).catch(() => { throw new Error(`geen leider meer, zaad ${begin}, na: ${gedaan.slice(-20).join(", ")}; register ${n.register.map((s) => `${s.id}/${s.kind}/${s.raft.role}`)}`); });
    for (const s of n.servers) s.stop();
  }));
});
});
