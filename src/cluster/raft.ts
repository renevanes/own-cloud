import { watWasTraag } from "../tragevragen.js";
import fs from "node:fs";
import { rpc } from "./transport.js";
import { ConflictError, type Entry } from "./changelog.js";
import { timings, type Member } from "./config.js";
import { bevestigdOp, meerderheid, metTelefoon, stemmers, voorbij, type EerdereGroep } from "./stemmers.js";
import { TelefoonStem } from "./telefoon/stem.js";

/**
 * Leiderverkiezing en replicatie, gebaseerd op Raft:
 * - Eén leider per term; stemmen vereist een meerderheid van de stemgerechtigde leden. Wie dat zijn hangt af van de indeling (stemmers.ts).
 *   Verandert die groep, dan telt de vorige mee tot genoeg daarvan de nieuwe kennen: zo kiest een afgesneden deel nooit een tweede leider.
 * - Een kandidaat krijgt alleen stemmen als zijn log minstens zo actueel is (witness: ≥ wat hij als duurzaam kent).
 * - Eerst peilen, dan pas kiezen: wie een tijd niets hoorde, vraagt eerst of de anderen de leider ook kwijt zijn, zonder iets te veranderen. Anders zet
 *   een server die net herstart is of even stilstond een gezonde leider af, en is alles weg wat die nog niet had doorgegeven. Heeft een ander meer
 *   wijzigingen, dan krijgt die eerst de kans.
 * - Leider-lease: de leider mag schrijven tot (verzendtijd van de laatste heartbeat die een meerderheid bevestigde) + LEASE.
 *   Leden weigeren te stemmen zolang ze binnen STICKY van een leider hebben gehoord (STICKY > LEASE),
 *   dus er zijn nooit twee schrijvende leiders tegelijk.
 * Afwijking van Raft: schrijfacties worden lokaal direct vastgelegd en daarna (semi-synchroon) gerepliceerd.
 * Een afgezette leider met niet-gerepliceerde entries herstelt zich volledig vanaf de opslag (de oude database blijft bewaard).
 */

export interface DataLog {
  last(): { seq: number; term: number };
  termAt(seq: number): number | null;
  firstSeq(): number;
  entriesAfter(seq: number, max: number): Entry[];
  apply(prevSeq: number, prevTerm: number, entries: Entry[]): number;
  setTerm(term: number): void;
  setLease(until: number): void;
  ensureSequence(seq: number): void;
}

export interface RaftHooks {
  /** Leden volgens het register (alleen aangeroepen op de leider). */
  leaderMembers?: () => Member[];
  onLeader?: (term: number) => void;
  /**
   * Eenmaal gekozen, vóór er geschreven mag worden: wat al bevestigd was maar deze server mist alsnog ophalen (inhalen.ts).
   * Pas bij `true` gaat schrijven open; bij `false` niet (de server herstart om zich te herstellen).
   */
  voorSchrijven?: (term: number) => Promise<boolean>;
  onFollower?: () => void;
  /** Lokale log wijkt af of is te ver achter: herstel vanaf opslag nodig. */
  onNeedsRestore?: (reason: string) => void;
  onAppended?: (info: { uploadedSeq: number; lastSeq: number; entries: Entry[]; opvolging?: number }) => void;
  /** Overige berichttypes (join, mail afleveren, status …). */
  onMessage?: (msg: { type: string } & Record<string, unknown>) => Promise<unknown> | unknown;
  /** Vóór een geplande overdracht, terwijl er nog geschreven mag worden: wat het doel nog nodig heeft alvast klaarzetten. */
  voorOverdracht?: () => Promise<void>;
  /** Wordt in elke heartbeat meegestuurd (bijv. tot waar de opslag bijgewerkt is). */
  leaderExtras?: () => { uploadedSeq: number; opvolging?: number };
  /** De lijnen met telefoons die mee kunnen stemmen (telefoon/lijn.ts), en met je eigen opslag (opslagstem/stemmen.ts). */
  telefoons?: Telefoonlijnen;
}
export interface Telefoonlijnen {
  vraag<T>(id: string, bericht: unknown, maxMs: number): Promise<T>;
  /** Telefoons die nu een lijn met deze server open hebben, met sinds wanneer. */
  open(): Map<string, number>;
  /** Meldde deze telefoon zich net zelf? Dan kost een bericht hem niets extra. */
  net(id: string): boolean;
  /** De leider is stil: kijk alvast. Je opslag telt pas mee voor een ander als die lang genoeg zag dat er niets veranderde (opslagstem/stem.ts). */
  alvast?(id: string): void;
}

interface PeerState { nextSeq: number; ackSeq: number; lastAckSentAt: number; lastContact: number; inflight: boolean; needsRestoreSent: number; /** Welke telefoons deze server bereikt. */ telefoons?: string[]; /** De groep die hij het laatst van ons kreeg. */ kent?: Member[] }

interface Persisted { term: number; votedFor: string | null; members: Member[]; knownDurable: number; eerder?: EerdereGroep[] }

/** Een term gaat met kleine stapjes omhoog. Noemt een ander ineens een heel hoge, dan klopt dat antwoord niet: hem overnemen zou elke verkiezing daarna in de weg zitten. */
const klopt = (term: number, nu: number) => Number.isSafeInteger(term) && term < nu + 1_000_000;

export type Role = "leader" | "follower" | "candidate";

export class RaftNode {
  role: Role = "follower";
  term = 0;
  votedFor: string | null = null;
  leaderId: string | null = null;
  members: Member[] = [];
  /** Groepen stemmers van vóór een wisseling van de indeling, zolang die nog tellen. */
  private eerder: EerdereGroep[] = [];
  /** Deze server krijgt zo de leiding. */
  private doel: string | null = null;
  knownDurable = 0;
  durableSeq = 0;
  lastHeard = Date.now();
  /** Bij welke stilte we al in de opslag keken. */
  private keekAl = 0;
  leaseUntil = 0;
  peers = new Map<string, PeerState>();
  private electionTimeout = 0;
  private timer?: NodeJS.Timeout;
  private gestopt = false;
  private waiters: { seq: number; resolve: (ok: boolean) => void; until: number }[] = [];
  private t = timings();
  private leaderSince = 0;
  private peilt = false;
  private volgendePeiling = 0;
  /** Sinds wanneer we een ander met meer wijzigingen voor laten gaan. */
  private laatVoor = 0;
  private lastMajority = 0;
  private transferring = false;
  /** Heeft deze leider alles wat al bevestigd was? Tot dan houdt hij wel de leiding, maar schrijft hij niet. */
  private bij = true;
  private gesloten = false;
  /** Ging je cloud ergens anders verder? */
  get opgevolgd() { return this.gesloten; }
  /** Nam deze server de leiding over omdat de vorige stil bleef? Bij een geplande overdracht is dit leeg. */
  overgenomen: { van: string; ts: number; stil: number; term: number } | null = null;
  private stilte: { van: string; sinds: number } | null = null;
  private gestart = Date.now();
  private vorigeTik = Date.now();
  /** De laatste keren dat dit proces zelf stilstond (te druk, of de server stond even stil). */
  private haperingen: { ts: number; ms: number; wat?: string }[] = [];
  private telefoon: TelefoonStem;

  constructor(
    readonly self: Member,
    private key: Buffer,
    private stateFile: string,
    private log: DataLog | null,
    private hooks: RaftHooks = {},
  ) { this.telefoon = new TelefoonStem(() => this.t); }

  start(opts: { seeds: Member[]; bootstrapLeader?: boolean; bootstrapTerm?: number }) {
    this.gestopt = false;
    const st = this.load();
    this.term = st?.term ?? 0;
    this.votedFor = st?.votedFor ?? null;
    this.members = st?.members?.length ? st.members : opts.seeds;
    this.eerder = st?.eerder ?? [];
    this.knownDurable = st?.knownDurable ?? 0;
    if (!this.members.some((m) => m.id === this.self.id)) this.members = [...this.members.filter((m) => m.id !== this.self.id), this.self];
    this.resetElectionTimeout();
    if (opts.bootstrapLeader) {
      this.term = Math.max(this.term, opts.bootstrapTerm ?? 0) + 1;
      this.votedFor = this.self.id;
      this.members = [{ ...this.self, voter: true }];
      this.eerder = [];
      this.persist();
      this.becomeLeader();
    }
    this.timer = setInterval(() => this.tick(), this.t.heartbeat);
  }

  stop() {
    this.gestopt = true;
    clearInterval(this.timer);
    if (this.role === "leader") this.log?.setLease(0);
  }

  isLeader() {
    return this.role === "leader" && this.leaseUntil > Date.now() && !this.transferring && this.bij;
  }

  leader(): Member | undefined {
    return this.members.find((m) => m.id === this.leaderId);
  }

  voters() {
    return this.members.filter((m) => m.voter);
  }

  /** Alle leden die een server zijn, dus zonder telefoon. */
  get servers() { return this.members.filter((m) => !m.telefoon); }
  /** De telefoon die nu meestemt, of null. */
  get stemtTelefoon() { return this.members.find((m) => m.telefoon && !m.opslag && m.voter)?.id ?? null; }
  /** De naam van je eigen opslag die nu meestemt (opslagstem/), of null. */
  get stemtOpslag() { return this.members.find((m) => m.opslag && m.voter)?.opslag ?? null; }
  /** Telt dit lid mee bij het kiezen van een leider, of nog mee sinds een wisseling die loopt? */
  telt(id: string) { return this.groepen().some((g) => g.some((m) => m.id === id)); }

  /** Een bericht aan een ander lid. Een telefoon is niet te bellen: die hangt zelf aan de lijn, en heeft soms even nodig om wakker te worden. Je opslag ook niet (opslagstem/). */
  private vraag<T>(m: Member, bericht: unknown): Promise<T> {
    if (!m.telefoon) return rpc<T>(this.key, m.clusterUrl, bericht, this.t.rpcTimeout, m);
    return this.hooks.telefoons ? this.hooks.telefoons.vraag<T>(m.id, bericht, 3 * this.t.rpcTimeout) : Promise.reject(new Error("geen lijn met een telefoon"));
  }

  /** Is de groep stemmers net veranderd en weten nog niet genoeg servers dat? Haal dan nog geen server weg. */
  get wisselt() { return this.eerder.length > 0; }

  /** Alle groepen die het eens moeten zijn: de stemmers van nu en die van vóór een wisseling die nog telt. */
  private groepen() {
    return [this.voters(), ...this.eerder.map((g) => g.leden)];
  }

  // ───────── Persistentie ─────────

  private load(): Persisted | null {
    try { return JSON.parse(fs.readFileSync(this.stateFile, "utf8")); } catch { return null; }
  }
  private persist() {
    const tmp = this.stateFile + ".tmp";
    fs.writeFileSync(tmp, JSON.stringify({ term: this.term, votedFor: this.votedFor, members: this.members, knownDurable: this.knownDurable, ...(this.eerder.length ? { eerder: this.eerder } : {}) } satisfies Persisted));
    fs.renameSync(tmp, this.stateFile);
  }

  // ───────── Klok ─────────

  private resetElectionTimeout() {
    this.electionTimeout = this.t.electionMin + Math.random() * (this.t.electionMax - this.t.electionMin);
  }

  private tick() {
    const now = Date.now(), stil = now - this.vorigeTik;
    this.vorigeTik = now;
    if (stil > 2000) this.haperingen = [...this.haperingen, { ts: now, ms: stil, wat: watWasTraag(now - stil, now) }].slice(-20);
    if (this.role === "leader") {
      this.leaderTick(now);
    } else if (this.self.kind === "data" && this.isVoter(this.self.id)) {
      const wacht = now - this.lastHeard, opslag = this.members.find((m) => m.opslag && m.voter);
      if (opslag && wacht > this.t.electionMin - this.t.sticky && this.keekAl !== this.lastHeard) { this.keekAl = this.lastHeard; this.hooks.telefoons?.alvast?.(opslag.id); }
      if (wacht > this.electionTimeout && now >= this.volgendePeiling) void this.peil();
    }
    this.flushWaiters();
  }

  private isVoter(id: string) {
    const v = this.voters();
    return v.some((m) => m.id === id);
  }

  // ───────── Leider ─────────

  private becomeLeader() {
    this.role = "leader";
    this.overgenomen = this.stilte && { van: this.stilte.van, ts: Date.now(), stil: Date.now() - this.stilte.sinds, term: this.term };
    this.stilte = null;
    this.leaderId = this.self.id;
    this.leaderSince = Date.now();
    this.lastMajority = Date.now();
    const last = this.log?.last() ?? { seq: 0, term: 0 };
    this.log?.setTerm(this.term);
    this.log?.ensureSequence(last.seq);
    this.peers.clear();
    this.bij = !this.gesloten && (!this.log || !this.hooks.voorSchrijven);
    this.updateLease(Date.now());
    console.log(`👑 ${this.self.id} is leider (term ${this.term}, seq ${last.seq})`);
    try { this.hooks.onLeader?.(this.term); } catch (e) { console.error(e); }
    if (!this.bij) void this.openSchrijven(this.term);
  }

  private async openSchrijven(term: number) {
    let ok = true;
    // Een onverwachte fout mag de cloud niet blijvend op slot zetten.
    try { ok = await this.hooks.voorSchrijven!(term); } catch (e) { console.error("Inhalen mislukt:", e); }
    if (!ok || this.gesloten || this.role !== "leader" || this.term !== term) return;
    this.bij = true;
    this.log?.setLease(this.transferring ? 0 : this.leaseUntil);
  }

  /** Je cloud ging op een andere plek verder (opvolging.ts): vanaf nu neemt deze niets meer aan. Hij blijft leider, zodat geen andere oude server het overneemt. */
  opSlot() {
    this.gesloten = true;
    this.bij = false;
    this.log?.setLease(0);
  }

  private stepDown(newTerm?: number) {
    const wasLeader = this.role === "leader";
    if (newTerm !== undefined && newTerm > this.term) {
      this.term = newTerm;
      this.votedFor = null;
      this.persist();
    }
    this.role = "follower";
    this.leaseUntil = 0;
    this.log?.setLease(0);
    this.lastHeard = Date.now();
    this.resetElectionTimeout();
    if (wasLeader) {
      console.log(`↘️  ${this.self.id} treedt af als leider (term ${this.term})`);
      try { this.hooks.onFollower?.(); } catch (e) { console.error(e); }
    }
  }

  private leaderTick(now: number) {
    if (this.hooks.leaderMembers) {
      const leden = this.hooks.leaderMembers(), next = stemmers(leden, this.self.id, this.doel, this.kiesTelefoon(leden, now));
      if (!next.some((m) => m.id === this.self.id)) {
        // Wij zijn uit het cluster gehaald.
        this.members = next;
        this.eerder = [];
        this.persist();
        this.stepDown();
        return;
      }
      if (JSON.stringify(next) !== JSON.stringify(this.members)) {
        const was = this.voters(), ids = (l: Member[]) => l.map((m) => m.id).sort().join();
        this.members = next;
        if (ids(was) !== ids(this.voters())) this.eerder.push({ leden: was, sinds: now });
        this.persist();
      }
    }
    // Ook wie net uit de groep ging: die hoort het zo nog.
    for (const m of new Map([...this.eerder.flatMap((g) => g.leden), ...this.members].map((m) => [m.id, m])).values()) if (m.id !== this.self.id && (!m.telefoon || this.telefoonNodig(m, now))) void this.sendAppend(m);
    this.updateLease(now);
    if (now - this.lastMajority > this.t.electionMax) this.stepDown();
  }

  /** Telefoons die nu met deze server én (als die er is) de reserve een lijn open hebben, met sinds wanneer. */
  telefoonsEr(): Map<string, number> {
    const nu = Date.now(), hier = this.hooks.telefoons?.open() ?? new Map<string, number>(), r = this.servers.filter((m) => m.kind === "data" && m.id !== this.self.id).map((m) => this.peers.get(m.id));
    return new Map([...hier].filter(([id]) => r.every((p) => !!p && nu - p.lastContact < 5 * this.t.lease && p.telefoons?.includes(id))));
  }

  /** Welke telefoon nu mee kan stemmen (telefoon/stem.ts). Zolang de vorige wisseling nog loopt, verandert er niets. */
  private kiesTelefoon(leden: Member[], nu: number): string | null {
    if (this.gesloten || !leden.some((m) => m.telefoon) || !metTelefoon(leden)) return this.telefoon.geen(); // op slot: je telefoon hoort bij de cloud die verderging
    if (this.eerder.length) return this.telefoon.stemt;
    const r = this.peers.get(leden.find((m) => !m.telefoon && m.voter && m.id !== this.self.id)?.id ?? ""), er = this.telefoonsEr();
    return this.telefoon.kies({ nu, reserve: { gehoord: r?.lastContact ?? 0, bij: !!r && r.ackSeq >= (this.log?.last().seq ?? 0) - 50 }, lijnen: leden.flatMap((m) => (m.telefoon && er.has(m.id) ? [{ id: m.id, sinds: er.get(m.id)!, rang: m.rang }] : [])) });
  }

  /**
   * Moet de telefoon nu iets horen? Elke vraag maakt hem wakker en kost batterij. Dus alleen als de reserve stil is (dan telt zijn stem), als de groep
   * verandert, en verder als hij zich toch al meldt.
   */
  private telefoonNodig(m: Member, nu: number): boolean {
    const p = this.peer(m.id), stil = this.voters().some((v) => !v.telefoon && v.id !== this.self.id && nu - this.peer(v.id).lastAckSentAt > this.t.lease / 3);
    // Schrijven in je opslag: niet vaker dan nodig om de leiding te houden.
    if (m.opslag && nu - p.lastAckSentAt < this.t.lease / 4 && p.kent === this.members) return false;
    return stil || this.eerder.length > 0 || (m.voter && p.kent !== this.members) || (nu - p.lastAckSentAt > 60 * this.t.lease && !!this.hooks.telefoons?.net(m.id));
  }

  private peer(id: string): PeerState {
    let p = this.peers.get(id);
    if (!p) {
      const last = this.log?.last().seq ?? 0;
      p = { nextSeq: last + 1, ackSeq: 0, lastAckSentAt: 0, lastContact: 0, inflight: false, needsRestoreSent: 0 };
      this.peers.set(id, p);
    }
    return p;
  }

  private async sendAppend(m: Member) {
    const p = this.peer(m.id);
    if (p.inflight) return;
    p.inflight = true;
    const sentAt = Date.now();
    const term = this.term;
    let meer = false;
    try {
      let prevSeq = 0, prevTerm = 0, entries: Entry[] = [], needsRestore = false;
      if (this.log && m.kind === "data") {
        prevSeq = p.nextSeq - 1;
        const t = this.log.termAt(prevSeq);
        if (t === null || prevSeq < this.log.firstSeq() - 1) {
          // We hebben de benodigde entries niet meer: volger moet vanaf opslag herstellen.
          needsRestore = Date.now() - p.needsRestoreSent > 60_000;
          if (needsRestore) p.needsRestoreSent = Date.now();
          prevSeq = this.log.last().seq;
          prevTerm = this.log.last().term;
        } else {
          prevTerm = t;
          entries = this.log.entriesAfter(prevSeq, 500);
        }
      }
      const kent = this.members;
      const resp = await this.vraag<{ term: number; ok: boolean; accepted: boolean; lastSeq: number; conflict?: boolean; telefoons?: string[] }>(m, {
        type: "append", term, leaderId: this.self.id, prevSeq, prevTerm, entries, needsRestore,
        durableSeq: this.durableSeq, members: kent, ...(this.hooks.leaderExtras?.() ?? { uploadedSeq: 0 }),
      });
      if (!klopt(resp.term, this.term)) return;
      if (resp.term > this.term) return this.stepDown(resp.term);
      if (this.role !== "leader" || term !== this.term) return;
      if (resp.accepted) { p.lastAckSentAt = Math.max(p.lastAckSentAt, sentAt); p.lastContact = Date.now(); p.telefoons = resp.telefoons; p.kent = kent; }
      if (resp.ok) {
        // Kwam er iets bij en is er nog meer, dan meteen het volgende stuk. Anders loopt een reserve bij veel wijzigingen tellen lang achter.
        meer = entries.length > 0 && resp.lastSeq > prevSeq && resp.lastSeq < this.log!.last().seq && !this.gestopt;
        p.ackSeq = resp.lastSeq;
        p.nextSeq = resp.lastSeq + 1;
      } else if (!resp.conflict && m.kind === "data") {
        p.nextSeq = Math.max(1, Math.min(p.nextSeq - 1, resp.lastSeq + 1));
      }
      this.updateLease(Date.now());
      this.flushWaiters();
    } catch {
      // onbereikbaar; volgende tick opnieuw
      meer = false;
    } finally {
      p.inflight = false;
    }
    if (meer) void this.sendAppend(m);
  }

  private updateLease(now: number) {
    const voters = this.voters();
    if (!voters.some((v) => v.id === this.self.id)) { this.leaseUntil = 0; return; }
    const laatst = (id: string) => (id === this.self.id ? now : this.peers.get(id)?.lastAckSentAt ?? 0), eerder = this.eerder.filter((g) => !voorbij(g, voters, laatst));
    if (eerder.length !== this.eerder.length) { this.eerder = eerder; this.persist(); }
    const base = Math.min(...this.groepen().map((g) => bevestigdOp(g, laatst)));
    const until = base + this.t.lease;
    if (until > now) this.lastMajority = Math.max(this.lastMajority, base);
    if (Math.abs(until - this.leaseUntil) > 25) {
      this.leaseUntil = until;
      // Tijdens een overdracht blijft schrijven geblokkeerd, maar de lease telt wel (we blijven leider tot het doel het overneemt).
      this.log?.setLease(this.transferring || !this.bij ? 0 : until);
    }
    // Duurzaam = ook bij minstens één andere data-node aanwezig.
    const dataPeers = this.members.filter((m) => m.kind === "data" && m.id !== this.self.id);
    const last = this.log?.last().seq ?? 0;
    this.durableSeq = dataPeers.length ? Math.max(0, ...dataPeers.map((m) => this.peers.get(m.id)?.ackSeq ?? 0)) : last;
  }

  /** Wacht tot `seq` op minstens twee data-nodes staat (of tot timeout). */
  waitDurable(seq: number, timeoutMs = 3000): Promise<boolean> {
    if (this.durableSeq >= seq || this.role !== "leader") return Promise.resolve(this.durableSeq >= seq);
    return new Promise((resolve) => this.waiters.push({ seq, resolve, until: Date.now() + timeoutMs }));
  }

  private flushWaiters() {
    if (!this.waiters.length) return;
    const now = Date.now();
    this.waiters = this.waiters.filter((w) => {
      if (this.durableSeq >= w.seq) { w.resolve(true); return false; }
      if (now > w.until || this.role !== "leader") { w.resolve(false); return false; }
      return true;
    });
  }

  /** Geeft het leiderschap over aan een (bijgewerkte) volger, bijv. bij verhuizen. */
  async transferTo(targetId: string, timeoutMs = 15000): Promise<boolean> {
    if (this.role !== "leader") return false;
    const target = (this.hooks.leaderMembers?.() ?? this.members).find((m) => m.id === targetId && m.voter && m.kind === "data");
    if (!target) throw new Error("Doel is geen stemgerechtigde data-node");
    await this.hooks.voorOverdracht?.();
    if (this.role !== "leader") return false;
    try {
      return await this.stemtMee(targetId, timeoutMs) && await this.draagOver(target, timeoutMs);
    } finally { this.doel = null; }
  }

  /** Stemt het doel bij deze indeling niet mee, dan eerst wel: anders kan het de leiding niet krijgen. Is het nu niet te bereiken, dan niets doen. */
  private async stemtMee(id: string, timeoutMs: number): Promise<boolean> {
    if (this.isVoter(id)) return true;
    if (Date.now() - (this.peers.get(id)?.lastContact ?? 0) > this.t.lease) return false;
    const begin = Date.now();
    this.doel = id;
    // Bij de volgende hartslag stemt het doel mee; pas als het dat zelf weet, gaat het verder.
    while (this.role === "leader" && Date.now() - begin < timeoutMs) {
      await new Promise((r) => setTimeout(r, 50));
      if (this.isVoter(id) && !this.eerder.length && (this.peers.get(id)?.lastAckSentAt ?? 0) > begin) return true;
    }
    return false;
  }

  private async draagOver(target: Member, timeoutMs: number): Promise<boolean> {
    const targetId = target.id;
    // Stop met schrijven en wacht tot het doel alles heeft.
    this.transferring = true;
    this.log?.setLease(0);
    try {
      const deadline = Date.now() + timeoutMs;
      const last = this.log?.last().seq ?? 0;
      while (Date.now() < deadline && (this.peers.get(targetId)?.ackSeq ?? 0) < last) await new Promise((r) => setTimeout(r, 50));
      if ((this.peers.get(targetId)?.ackSeq ?? 0) < last) return false;
      await rpc(this.key, target.clusterUrl, { type: "timeoutNow", term: this.term, leaderId: this.self.id }, this.t.rpcTimeout).catch(() => null);
      while (Date.now() < deadline && this.role === "leader") await new Promise((r) => setTimeout(r, 50));
      return this.role !== "leader";
    } finally {
      this.transferring = false;
      if (this.role === "leader" && this.bij) this.log?.setLease(this.leaseUntil);
    }
  }

  // ───────── Verkiezing ─────────

  /** Zouden genoeg servers nu voor ons stemmen? Een server met een oudere versie kent `peil` niet en stemt dan echt; dat geldt straks gewoon. */
  private async peil() {
    if (this.peilt) return;
    this.peilt = true;
    const term = this.term, gehoord = this.lastHeard, last = this.log?.last() ?? { seq: 0, term: 0 };
    const ja = new Set([this.self.id]), groepen = this.groepen(), genoeg = () => groepen.every((g) => meerderheid(g, (id) => ja.has(id)));
    let hoogste = term, achter = false;
    try {
      const vragen = [...new Map(groepen.flat().map((v) => [v.id, v])).values()].filter((v) => v.id !== this.self.id).map(async (v) => {
        try {
          const r = await this.vraag<VoteResp>(v, { type: "vote", peil: true, term: term + 1, candidateId: this.self.id, lastSeq: last.seq, lastTerm: last.term });
          if (!klopt(r.term, this.term)) return;
          hoogste = Math.max(hoogste, r.term); achter ||= !!r.achter;
          if (r.granted) ja.add(v.id);
        } catch { /* geen antwoord */ }
      });
      // Een server die weg is, laat het niet langer duren dan een paar tellen; de meeste antwoorden meteen.
      const alles = Promise.all(vragen), even = new Promise((r) => setTimeout(r, this.t.heartbeat));
      await Promise.race([alles, even]);
      if (!genoeg()) await alles;
    } finally { this.peilt = false; }
    if (this.role === "leader" || this.term !== term || this.lastHeard !== gehoord) return; // intussen is er een leider, of gaven we een ander onze stem
    const nu = Date.now();
    if (genoeg()) {
      if (achter) this.laatVoor ||= nu;
      if (!achter || nu - this.laatVoor > 2 * this.t.electionMin) return void this.startElection(false);
    } else if (hoogste > term + 1) { this.term = hoogste; this.votedFor = null; this.persist(); }
    this.volgendePeiling = nu + (1 + Math.random()) * 2 * this.t.heartbeat; // niet allemaal tegelijk
  }

  private async startElection(transfer: boolean) {
    this.laatVoor = 0;
    // Bij een tweede poging blijft staan wie er als eerste stil werd.
    if (transfer) this.stilte = null;
    else if (this.leaderId && this.leaderId !== this.self.id) this.stilte = { van: this.leaderId, sinds: this.lastHeard };
    this.role = "candidate";
    this.term++;
    this.votedFor = this.self.id;
    this.leaderId = null;
    this.persist();
    this.lastHeard = Date.now();
    this.resetElectionTimeout();
    const term = this.term;
    const last = this.log?.last() ?? { seq: 0, term: 0 };
    const stemmen = new Set([this.self.id]), groepen = this.groepen();
    const gekozen = () => groepen.every((g) => meerderheid(g, (id) => stemmen.has(id)));
    console.log(`🗳️  ${this.self.id} vraagt stemmen (term ${term}, seq ${last.seq}, stemmers ${this.voters().length})`);
    if (gekozen()) return this.becomeLeader();
    await Promise.all([...new Map(groepen.flat().map((v) => [v.id, v])).values()].filter((v) => v.id !== this.self.id).map(async (v) => {
      try {
        const r = await this.vraag<VoteResp>(v, { type: "vote", term, candidateId: this.self.id, lastSeq: last.seq, lastTerm: last.term, transfer });
        if (!klopt(r.term, this.term)) return;
        if (r.term > this.term) return this.stepDown(r.term);
        if (r.granted && this.role === "candidate" && this.term === term) {
          stemmen.add(v.id);
          if (gekozen()) this.becomeLeader();
        }
      } catch { /* geen antwoord */ }
    }));
  }

  // ───────── Inkomende berichten ─────────

  async handle(msg: { type: string } & Record<string, unknown>): Promise<unknown> {
    switch (msg.type) {
      case "append": return this.onAppend(msg as unknown as AppendReq);
      case "vote": return this.onVote(msg as unknown as VoteReq);
      case "timeoutNow":
        if ((msg.term as number) === this.term && msg.leaderId === this.leaderId && this.self.kind === "data") void this.startElection(true);
        return { ok: true };
      case "status":
        return this.status();
      default:
        if (this.hooks.onMessage) return this.hooks.onMessage(msg);
        throw new Error("Onbekend bericht " + msg.type);
    }
  }

  private onAppend(req: AppendReq) {
    const uit = this.verwerk(req), telefoons = [...(this.hooks.telefoons?.open().keys() ?? [])];
    return telefoons.length ? { ...uit, telefoons } : uit;
  }

  private verwerk(req: AppendReq): { term: number; ok: boolean; accepted: boolean; lastSeq: number; conflict?: boolean } {
    const lastSeq = () => this.log?.last().seq ?? 0;
    if (req.term < this.term) return { term: this.term, ok: false, accepted: false, lastSeq: lastSeq() };
    if (req.term > this.term) { this.term = req.term; this.votedFor = null; this.persist(); }
    if (this.role !== "follower") this.stepDown();
    this.leaderId = req.leaderId;
    this.stilte = null;
    this.laatVoor = 0;
    this.lastHeard = Date.now();
    let dirty = false;
    if (JSON.stringify(req.members) !== JSON.stringify(this.members) || this.eerder.length) { this.members = req.members; this.eerder = []; dirty = true; }
    if (req.durableSeq > this.knownDurable) { this.knownDurable = req.durableSeq; dirty = true; }
    if (dirty) this.persist();

    if (!this.log) return { term: this.term, ok: true, accepted: true, lastSeq: 0 };
    if (req.needsRestore) {
      this.hooks.onNeedsRestore?.("leider heeft de benodigde wijzigingen niet meer");
      return { term: this.term, ok: false, accepted: true, lastSeq: lastSeq(), conflict: true };
    }
    try {
      const r = this.log.apply(req.prevSeq, req.prevTerm, req.entries);
      if (r < 0) return { term: this.term, ok: false, accepted: true, lastSeq: lastSeq() };
      this.hooks.onAppended?.({ uploadedSeq: req.uploadedSeq, lastSeq: r, entries: req.entries, opvolging: req.opvolging });
      return { term: this.term, ok: true, accepted: true, lastSeq: r };
    } catch (e) {
      if (e instanceof ConflictError) {
        this.hooks.onNeedsRestore?.(e.message);
        return { term: this.term, ok: false, accepted: true, lastSeq: lastSeq(), conflict: true };
      }
      console.error("Toepassen mislukt:", e);
      return { term: this.term, ok: false, accepted: true, lastSeq: lastSeq() };
    }
  }

  private onVote(req: VoteReq): VoteResp {
    const my = this.log?.last();
    const upToDate = my ? req.lastTerm > my.term || (req.lastTerm === my.term && req.lastSeq >= my.seq) : req.lastSeq >= this.knownDurable;
    const deny = () => ({ term: this.term, granted: false, achter: !!my && !upToDate });
    if (req.term < this.term) return deny();
    // Lease-respect: zolang we recent van een leider hoorden, geen stem (behalve bij een geplande overdracht). Wie net startte weet dat niet meer.
    if (!req.transfer && Date.now() - (this.leaderId ? this.lastHeard : this.gestart) < this.t.sticky) return deny();
    if (this.role === "leader" && this.leaseUntil > Date.now() && !req.transfer) return deny();
    if (this.members.length && !this.voters().some((v) => v.id === req.candidateId)) return deny();
    if (req.peil) return upToDate ? { term: this.term, granted: true } : deny();
    if (req.term > this.term) {
      this.term = req.term;
      this.votedFor = null;
      if (this.role !== "follower") this.stepDown();
      this.persist();
    }
    if ((this.votedFor === null || this.votedFor === req.candidateId) && upToDate) {
      this.votedFor = req.candidateId;
      this.persist();
      this.lastHeard = Date.now();
      return { term: this.term, granted: true };
    }
    return deny();
  }

  status() {
    const last = this.log?.last() ?? { seq: 0, term: 0 };
    return {
      id: this.self.id, kind: this.self.kind, role: this.role, term: this.term, leaderId: this.leaderId,
      lastSeq: last.seq, lastTerm: last.term, durableSeq: this.durableSeq, leaseUntil: this.leaseUntil,
      leaderSince: this.role === "leader" ? this.leaderSince : null,
      members: this.servers,
      telefoon: this.stemtTelefoon, opslag: this.stemtOpslag,
      gehoord: (this.role === "leader" ? 0 : Date.now() - this.lastHeard) as number | undefined, // zo lang geleden de laatste keer van een leider (bereik.ts)
      ...(this.gesloten ? { opgevolgd: true } : {}),
      draaitMs: Date.now() - this.gestart as number | undefined, // oudere versies sturen dit niet mee
      haperingen: this.haperingen.map((h) => ({ geleden: Date.now() - h.ts, ms: h.ms, ...(h.wat ? { wat: h.wat } : {}) })) as { geleden: number; ms: number; wat?: string }[] | undefined,
      peers: Object.fromEntries([...this.peers].map(([id, p]) => [id, { ackSeq: p.ackSeq, lastContact: p.lastContact }])),
    };
  }
}

export type RaftStatus = ReturnType<RaftNode["status"]>;

interface AppendReq {
  term: number; leaderId: string; prevSeq: number; prevTerm: number; entries: Entry[];
  durableSeq: number; uploadedSeq: number; members: Member[]; needsRestore?: boolean; opvolging?: number;
}
interface VoteReq { term: number; candidateId: string; lastSeq: number; lastTerm: number; transfer?: boolean; /** Alleen vragen: er verandert niets. */ peil?: boolean }
interface VoteResp { term: number; granted: boolean; /** Deze server heeft wijzigingen die de vrager mist. */ achter?: boolean }
