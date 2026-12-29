/**
 * Nagebootste servers met echte verkiezingen (src/cluster/raft.ts): ze komen, gaan, vallen uit en kunnen elkaar kwijtraken. Er kan ook een
 * nagebootste telefoon bij die meestemt. Gebruikt door stemmers.test.ts en telefoon-stem.test.ts.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import type { Member } from "../../src/cluster/config.js";
import { RaftNode, type DataLog } from "../../src/cluster/raft.js";
import { Lijnen, type Antwoord } from "../../src/cluster/telefoon/lijn.js";
import { openMsg, sealMsg } from "../../src/cluster/transport.js";
import { Telefoonstem, type Bewaard } from "./telefoonstem.js";

const sleutel = Buffer.alloc(32, 7), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "stemmers-"));
export const GEWOON = { heartbeat: 40, lease: 800, sticky: 1000, electionMin: 1200, electionMax: 1800, rpcTimeout: 300 };
/** Voor de proef met toeval: hoe korter, hoe meer er in een paar seconden gebeurt. */
export const SNEL: typeof GEWOON = { heartbeat: 20, lease: 240, sticky: 320, electionMin: 400, electionMax: 650, rpcTimeout: 80 };
export const wacht = (ms: number) => new Promise((r) => setTimeout(r, ms));
const alle: Server[] = [];
export class Server {
  raft!: RaftNode; server!: http.Server; lid!: Member; aan = false; afgesneden = new Set<string>(); seq = 0; lijnen!: Lijnen; private lease = 0;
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
    this.lijnen = new Lijnen(() => this.net.tempo);
    this.raft = new RaftNode(this.lid, sleutel, path.join(tmp, `${this.net.naam}-${this.id}.json`), log, { leaderMembers: () => [...this.net.register.map((s) => s.lid), ...this.net.telefoons.map((t) => t.lid)], ...(log ? { telefoons: this.lijnen } : {}) });
    (this.raft as unknown as { t: typeof GEWOON }).t = this.net.tempo; this.aan = true;
    this.raft.start({ seeds: this.net.register.map((s) => s.lid), bootstrapLeader: eerste });
  }
  stop() { this.aan = false; this.raft?.stop(); this.lease = 0; }
  /** Mag deze server nu schrijven? */
  schrijft() { return this.aan && this.raft.isLeader() && this.lease > Date.now(); }
}
export class Net {
  register: Server[] = []; servers: Server[] = []; telefoons: Telefoon[] = [];
  constructor(readonly naam: string, readonly tempo = GEWOON) {}
  op(id: string) { return this.servers.find((s) => s.id === id); }
  async erbij(id: string, kind: "data" | "witness" = "data") { const s = new Server(this, id, kind); await s.open(); this.servers.push(s); this.register.push(s); s.start(this.register.length === 1); return s; }
  eruit(s: Server) { this.register = this.register.filter((x) => x !== s); }
  leiders() { return this.servers.filter((s) => s.schrijft()); }
  async leider(ms = 8000) { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { const l = this.leiders(); if (l.length === 1) return l[0]; } throw new Error(`${this.naam}: geen leider`); }
  /** Blijft dezelfde server de hele tijd schrijven? */
  async blijft(s: Server, ms = 2500) { for (const tot = Date.now() + ms; Date.now() < tot; await wacht(20)) { assert.ok(s.schrijft(), `${this.naam}: ${s.id} moet door kunnen`); assert.equal(this.leiders().length, 1); } }
}
/** Een telefoon met een lijn naar elke server met gegevens. `slaap`: hoelang hij erover doet om wakker te worden. */
export class Telefoon {
  readonly lid: Member; aan = false; afgesneden = new Set<string>(); wekker = 0; gevraagd = 0; bewaard?: Bewaard; stem!: Telefoonstem; private ronde = new AbortController();
  constructor(readonly net: Net, readonly id: string, public slaap = 0) { this.lid = { id, kind: "witness", clusterUrl: `telefoon:${id}`, voter: false, telefoon: true }; net.telefoons.push(this); }
  start() {
    if (this.aan) return; this.aan = true; const ronde = (this.ronde = new AbortController());
    this.stem = new Telefoonstem(this.id, () => performance.now(), this.net.tempo.sticky, (b) => { this.bewaard = structuredClone(b); }, this.bewaard && structuredClone(this.bewaard));
    const gestart = new Set<string>();
    void (async () => { while (!ronde.signal.aborted) { for (const s of this.net.servers) if (s.kind === "data" && !gestart.has(s.id)) { gestart.add(s.id); void this.lijn(s, ronde.signal); } await wacht(20); } })();
  }
  stop() { this.aan = false; this.ronde.abort(); }
  private async lijn(s: Server, weg: AbortSignal) {
    let antwoorden: Antwoord[] = [];
    while (!weg.aborted) {
      if (!s.aan || this.afgesneden.has(s.id) || !this.net.telefoons.includes(this)) { await wacht(20); continue; }
      // Wordt de lijn onderweg geknipt of gaat de server uit, dan merkt de telefoon dat ook.
      const knip = new AbortController(), kijk = setInterval(() => { if (weg.aborted || !s.aan || this.afgesneden.has(s.id)) knip.abort(); }, 5);
      const berichten = await s.lijnen.meld(this.id, antwoorden, 2000, knip.signal); clearInterval(kijk); antwoorden = [];
      if (weg.aborted || this.afgesneden.has(s.id) || !s.aan) continue;
      if (berichten.length) { this.gevraagd++; if (this.slaap) await wacht(this.slaap * Math.random()); if (weg.aborted) return; }
      antwoorden = berichten.map(({ nr, m }) => ({ nr, uit: this.stem.antwoord(m as Record<string, unknown>) }));
    }
  }
}
export function ruimOp() { for (const s of alle) { for (const t of s.net.telefoons) t.stop(); s.stop(); s.server.closeAllConnections(); s.server.close(); } fs.rmSync(tmp, { recursive: true, force: true }); }
