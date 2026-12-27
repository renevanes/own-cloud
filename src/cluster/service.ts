import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import Fastify, { type FastifyInstance } from "fastify";
import { request } from "undici";
import type Database from "better-sqlite3";
import { DecryptStream, EncryptStream, deriveKey, encryptedSize, sealJson } from "./crypto.js";
import {
  applyEntries, blobRefs, entriesAfter, ensureSequence, firstSeq, installReplication, lastSeq, lastSeqTerm,
  setLease, setTerm, termAt, trim, type Entry,
} from "./changelog.js";
import { keysFor, writeClusterConfig, type ClusterConfig, type Keys, type Member, type Policy } from "./config.js";
import { SEGMENT_MAX, haalIn } from "./inhalen.js";
import { Zoektocht, telling } from "./kwijt.js";
import { makeSnapshot, snapshotNodig, listChain, prune, storedUpTo, uploadSegment } from "./backup.js";
import { InArchief, makeStore, type ObjectStore, type StoreConfig } from "./stores.js";
import { RaftNode, type DataLog } from "./raft.js";
import { openMsg, rpc, sealMsg, signGet, verifyGet } from "./transport.js";
import { makeProvider, type Provider } from "./providers.js";
import { makeDns } from "./dns.js";
import { adresRegels, bereikbaar } from "./adresvolgt.js";
import { caddyfile } from "./cloudinit.js";
import { geremd, volg } from "../druk.js";
import { schijfVol } from "../schijfruimte.js";
import { runtime } from "./runtime.js";
import { eigenRonde } from "./eigenserver.js";
import { metEigen, opslagRonde } from "./eigenopslag.js";
import { stilRonde } from "./stil.js";
import { schijfRonde, eisPlaatsVoorBackup } from "./schijfwacht.js";
import { ruimExtraOp } from "./extraserver.js";
import { terugRonde } from "./terug.js";
import { ingreepRonde } from "../onderhoud/ingreep.js";
import { runJobs, autoHeal, createJob, choosePlacement, type JobType } from "./jobs.js";
import { verifyAdminProof } from "./admin.js";
import { geenLeider, isNotLeader } from "./fence.js";
import * as health from "../health.js";
import { place, role } from "./places.js";
import { gmailHooks, tickGmail } from "../gmail/sync.js";
import { tickKopie } from "../mail/kopie.js";
import { VERSION } from "../version.js";
import * as updates from "./updates.js";
import { pollMailPorts } from "./mailports.js";
import { firewallRound, firewalls, protectable } from "./firewall.js";
import { estimate, serverPrice, storeOfferId } from "./costs.js";
import type { AccountCosts } from "./adapters/types.js";
import { eersteGrens, verlopen } from "../prullenbak.js";
import { pakUit, staatHier } from "../ingepakt.js";
import { kostenControles, kostenRonde, overzicht, type Stand } from "../kosten.js";
import { adapters, getAdapter } from "./adapters.js";
import { profielRonde, voorkeur } from "./profiel.js";
import { FUNCTIE, opties } from "../opslag/opties.js";
import { ingepakt } from "./klein.js";
import { SERVER_MIN, aanbieder, doetMee, klasse, laagBijSchrijven, laagVan, magVanServer, soortVan, telOp } from "./lagen.js";
import { Elders, lijsten, tempo, tempoNu, verdeelRonde, vraagUitArchief, type VerdeelStand } from "./verdelen.js";
import { door } from "../stroom.js";
import { domain } from "../adres.js";

export interface NodeRow {
  id: string; name: string | null; kind: "data" | "witness"; provider: string; region: string | null; country: string | null; size: string | null;
  server_id: string | null; ipv4: string | null; ipv6: string | null; cluster_url: string | null; api_url: string | null; status: string;
  join_token_hash: string | null; monthly_cost: number | null; created: number; updated: number; last_error: string | null;
}

const SHA_IN_NAME = /(?:^|\/)([0-9a-f]{64})(?:\.[a-z0-9]+)?$/;

const dood = (n: { status: string }) => n.status === "removed" || n.status === "failed";
/**
 * Welke node hoort bij welke server? Na 'vernieuwen' (mijncloud.ts) hoort dezelfde server bij een oude, verwijderde én een
 * nieuwe node. De levende telt, anders ruimt de cloud zijn eigen server op.
 */
export const perServer = <T extends { server_id: string | null; status: string }>(nodes: T[]) =>
  new Map([...nodes].sort((a, b) => Number(dood(b)) - Number(dood(a))).map((n) => [n.server_id, n]));

export class ClusterService {
  raft!: RaftNode;
  keys: Keys;
  stores: ObjectStore[];
  db?: Database.Database;
  rpcServer?: FastifyInstance;
  self: Member;
  storeProgress = new Map<string, number>();
  uploadedSeq = 0;
  dnsDirty = true;
  /** De adressen die het laatst naar de DNS gingen, en vanaf wanneer het na een fout weer mag. */
  private dnsStand = "";
  private dnsNa = 0;
  manifestDirty = true;
  leaderInit = false;
  private timers: Record<string, number> = {};
  private looping = false;
  private fetchQueue = new Set<string>();
  private zoektocht = new Zoektocht();
  /** Bestanden die expres niet op deze server staan (verdelen.ts), en hoe alles nu verdeeld is. */
  readonly elders: Elders;
  verdeling: VerdeelStand | null = null;
  private verdeelt = false;
  /** Is na de start nagekeken welke bestanden hier nog ontbreken? Zo niet, dan telt deze server nog niet als bij. */
  private gezien = false;
  private fetching = new Map<string, Promise<boolean>>();
  private restoring = false;
  private providerCache = new Map<string, Provider>();
  lastSnapshotAt = 0;
  private lastSnapshotSeq = 0;
  private healthRunning = false;
  private firewallRunning = false;
  /** Bytes per opslag (voor de kostenschatting), hooguit eens per 6 uur gemeten. */
  private storeBytes = new Map<string, { at: number; bytes: number | null; /** Gemiddeld per GB, als er ook goedkopere klassen in gebruik zijn. */ prijs: number | null; archief: boolean }>();
  /** Prijzen per formaat van de aanbieder zelf ("aanbieder/regio"), en verbruik en tegoed ("aanbieder/maand"). */
  private livePrices = new Map<string, { at: number; prices: Record<string, number> }>();
  private accounts = new Map<string, { at: number; costs: AccountCosts }>();
  /** Laatste stand van de kosten (null: nog niet berekend). */
  private costs: Stand | null = null;
  /** Per opslag wat erin staat en wat dat kost, van dezelfde meting als `costs`. */
  opslagMaten: { name: string; provider: string | null; bytes: number | null; pricePerGbMonth: number | null; step: { gb: number; price: number } | null; archief: boolean }[] = [];
  private costsBusy: Promise<Stand> | null = null;

  constructor(public cfg: ClusterConfig, private cfgFile: string, readonly dataDir: string) {
    this.keys = keysFor(cfg);
    this.elders = new Elders(dataDir);
    this.stores = cfg.kind === "data" ? cfg.stores.map(makeStore) : [];
    this.self = { id: cfg.nodeId, kind: cfg.kind, clusterUrl: cfg.advertise.clusterUrl, apiUrl: cfg.advertise.apiUrl, voter: true };
  }

  // ───────── Starten ─────────

  async start() {
    let log: DataLog | null = null;
    if (this.cfg.kind === "data") {
      this.db = (await import("../db.js")).db;
      installReplication(this.db);
      const db = this.db;
      log = {
        last: () => lastSeqTerm(db),
        termAt: (s) => termAt(db, s),
        firstSeq: () => firstSeq(db),
        entriesAfter: (s, max) => entriesAfter(db, s, max),
        apply: (p, t, e) => applyEntries(db, p, t, e, (x) => this.onEntryApplied(x)),
        setTerm: (t) => setTerm(db, t),
        setLease: (u) => setLease(db, u),
        ensureSequence: (s) => ensureSequence(db, s),
      };
      this.schrijfCaddy();
    }

    this.raft = new RaftNode(this.self, this.keys.cluster, path.join(this.dataDir, "cluster-state.json"), log, {
      leaderMembers: () => this.registryMembers(),
      onLeader: () => { this.leaderInit = false; },
      voorSchrijven: (term) => this.inhalen(term),
      onFollower: () => { this.leaderInit = false; },
      onNeedsRestore: (reason) => this.requestRestore(reason),
      onAppended: (info) => this.onAppended(info),
      onMessage: (m) => this.onMessage(m),
      leaderExtras: () => ({ uploadedSeq: this.uploadedSeq }),
    });

    await this.startRpcServer();
    this.raft.start({ seeds: this.cfg.seeds, bootstrapLeader: this.cfg.bootstrapLeader, bootstrapTerm: this.cfg.bootstrapTerm });
    this.wireRuntime();
    setInterval(() => void this.loop(), 1000);
    if (this.cfg.joinToken) void this.joinLoop();
    if (this.db) setTimeout(() => void this.scanMissingBlobs().catch((e) => console.error("bestanden:", (e as Error).message)).finally(() => { this.gezien = true; }), 2000);
  }

  /**
   * De webserver kent de andere dataservers, zodat elke server zijn eigen certificaat kan ophalen (zie `caddyfile`). Hij
   * herlaadt vanzelf als het bestand verandert. Wie er even niet is, blijft staan: dat is precies wanneer je dit nodig hebt.
   */
  private schrijfCaddy() {
    const andere = (this.raft?.members ?? this.cfg.seeds).filter((m) => m.kind === "data" && m.id !== this.self.id)
      .map((m) => /^https?:\/\/(\d+(?:\.\d+){3})(?::\d+)?$/.exec(m.apiUrl ?? "")?.[1]).filter((ip): ip is string => !!ip).sort();
    const nieuw = caddyfile(this.cfg, andere), bestand = path.join(this.dataDir, "Caddyfile");
    if (!nieuw || (fs.existsSync(bestand) && fs.readFileSync(bestand, "utf8") === nieuw)) return;
    fs.writeFileSync(bestand, nieuw, { mode: 0o600 });
  }

  /** Een andere dataserver de hoofdcloud maken. Die neemt pas over als hij alles heeft; tot dan verandert er niets. */
  maakHoofd(nodeId: string) {
    const n = this.nodes("status = 'ready' AND kind = 'data'").find((x) => x.id === nodeId);
    if (!n) throw new Error("Deze server kan nu niet de hoofdcloud worden");
    if (n.id === this.self.id) { this.setSettingRaw(updates.HOOFD, n.id); return { ok: true }; }
    if (this.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type != 'drill'").get()) throw new Error("Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.");
    this.setSettingRaw(updates.HOOFD, n.id); // ook na een update gaat de leiding hierheen terug
    this.event("transfer", `${place(n)} wordt de hoofdcloud`);
    // Pas na het antwoord: tijdens de overdracht mag deze server niets meer opslaan, ook niet dat het verzoek gelukt is.
    setTimeout(() => void this.raft.transferTo(n.id).catch(() => false).then((gelukt) => {
      if (!gelukt && this.raft.isLeader()) this.event("transfer", "De reserve was nog niet helemaal bij. Er is niets veranderd; probeer het zo nog eens.", "warn");
    }).catch((e) => console.error("wisselen:", (e as Error).message)), 1000);
    return { ok: true };
  }

  private wireRuntime() {
    runtime.enabled = true;
    runtime.server = this.self.id;
    runtime.isLeader = () => this.raft.isLeader();
    runtime.overgenomen = () => this.raft.overgenomen?.term === this.raft.term;
    runtime.apiServername = this.cfg.apiServername ?? (this.cfg.domain ? `cloud.${this.cfg.domain}` : undefined);
    runtime.leaderApiUrl = () => {
      if (this.raft.role === "leader") return null;
      return this.raft.leader()?.apiUrl ?? null;
    };
    runtime.waitDurable = async () => this.waitDurable();
    runtime.spool = (raw) => this.spool(raw);
    runtime.sleeping = () => this.getSetting("cluster_mode") === "sleeping";
    runtime.usersBlocked = () => updates.usersBlocked(this);
    runtime.featuresBlocked = () => updates.featuresBlocked(this);
    runtime.featureMissing = (name) => updates.featureMissing(this, name);
    runtime.nieuwSlot = () => updates.nieuwSlot(this);
    // Stand van de Gmail-koppeling veranderd: MX wel/niet publiceren.
    gmailHooks.changed = () => { this.dnsDirty = true; };
  }

  private async startRpcServer() {
    const app = Fastify({ logger: false, bodyLimit: 64 * 1024 * 1024 });
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
    app.post("/cluster/rpc", async (req, reply) => {
      let msg: { type: string } & Record<string, unknown>;
      try { msg = openMsg(this.keys.cluster, req.body as Buffer); } catch { return reply.code(401).send("geweigerd"); }
      try {
        const resp = await this.raft.handle(msg);
        reply.header("content-type", "application/octet-stream");
        return reply.send(sealMsg(this.keys.cluster, resp ?? {}));
      } catch (e) {
        return reply.code(500).send((e as Error).message);
      }
    });
    app.get<{ Querystring: { p: string; t: string } }>("/cluster/blob", async (req, reply) => {
      const p = req.query.p;
      if (!this.keys.blobs || !verifyGet(this.keys.cluster, p, req.query.t) || p.includes("..")) return reply.code(401).send();
      const abs = path.join(this.dataDir, p);
      if (!(await pakUit(abs))) return reply.code(404).send();
      reply.header("content-type", "application/octet-stream");
      return reply.send(door(fs.createReadStream(abs), new EncryptStream(this.keys.blobs)));
    });
    app.get("/cluster/health", async () => ({ ok: true, id: this.self.id, role: this.raft?.role, version: VERSION() }));
    await app.listen({ port: Number(process.env.CLUSTER_PORT ?? this.cfg.clusterPort), host: "0.0.0.0" });
    this.rpcServer = app;
  }

  /** Acknowledgement covers the captured database sequence and every referenced pending blob. */
  async waitDurable(timeoutMs = 5000): Promise<boolean> {
    if (!this.db) return true;
    if (!this.raft.isLeader()) return false;
    const seq = lastSeq(this.db);
    const pending = (this.db.prepare("SELECT rel FROM blob_queue").all() as { rel: string }[]).map((x) => x.rel);
    let waarom = "duurde te lang";
    const persist = async () => {
      const peers = this.raft.members.filter((m) => m.kind === "data" && m.id !== this.self.id);
      const peerDurable = peers.length > 0 && await this.raft.waitDurable(seq, Math.min(timeoutMs, 750));
      let everyBlobCopied = true, weg = false;
      const rij = pending.filter((rel) => !this.safeBlobs.has(rel));
      await Promise.all(Array.from({ length: Math.min(8, rij.length) }, async () => {
        for (let rel = rij.shift(); rel && !weg; rel = rij.shift()) {
          const uit = await this.veiligeKopie(rel);
          if (uit === "weg") weg = true; else if (uit === "nergens") everyBlobCopied = false;
        }
      }));
      if (weg) { waarom = "een wachtend bestand staat niet op de schijf"; return false; }
      if (!everyBlobCopied) {
        for (const peer of peers) {
          try {
            let ok = true;
            for (let start = 0; start < pending.length; start += 250) {
              const result = await rpc<{ ok: boolean }>(this.keys.cluster, peer.clusterUrl, { type: "persistBlobs", seq, rels: pending.slice(start, start + 250) }, timeoutMs);
              if (!result.ok) { ok = false; break; }
            }
            if (ok) return true;
          } catch { /* another data peer may be reachable */ }
        }
        waarom = "een bestand kon nergens naartoe";
        return false;
      }
      if (!peerDurable) {
        // Eén veilige kopie is genoeg voor de bevestiging; de andere opslag volgt in de hoofdlus.
        await this.uploadSegments(seq);
        const store = this.stores.find((s) => (this.storeProgress.get(s.name) ?? 0) >= seq);
        if (!store) { waarom = "geen reserve en geen opslag is bij"; return false; }
        if (!(await this.heeftSnapshot(store))) await this.snapshot([store]);
        return (this.storeProgress.get(store.name) ?? 0) >= seq && this.raft.isLeader();
      }
      return true;
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ok = await Promise.race([persist(), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); })]);
      // Alleen de oorzaak, nooit wat er gewijzigd werd: zonder dit is achteraf niet te zien waarom iemand het opnieuw moest proberen.
      if (!ok || !this.raft.isLeader()) console.warn(`[bevestigen] nog niet bevestigd: ${ok ? "niet meer de leider" : waarom} (wijziging ${seq}, ${pending.length} bestanden wachten)`);
      return ok && this.raft.isLeader();
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Een wachtend bestand naar één opslag. Wachten er meer schrijfacties op hetzelfde bestand, dan gaat het toch maar één keer. */
  private onderweg = new Map<string, Promise<"ok" | "weg" | "nergens">>();
  private veiligeKopie(rel: string) {
    const loopt = this.onderweg.get(rel);
    if (loopt) return loopt;
    const p = (async () => {
      const abs = path.join(this.dataDir, rel);
      if (!(await pakUit(abs))) return "weg" as const;
      for (const store of this.stores) {
        try {
          if (!(await store.head(`blobs/${rel}`))) await this.zetBlob(store, rel, abs, fs.statSync(abs).size);
          this.safeBlobs.add(rel);
          return "ok" as const;
        } catch { /* de volgende opslag */ }
      }
      return "nergens" as const;
    })().finally(() => this.onderweg.delete(rel));
    this.onderweg.set(rel, p);
    return p;
  }

  /** Opslag waarvan we weten dat er een volledige back-up staat. Eén keer kijken is genoeg: bij elke schrijfactie de hele lijst lezen duurt te lang. */
  private metSnapshot = new Set<string>();
  private async heeftSnapshot(store: ObjectStore) {
    if (!this.metSnapshot.has(store.name) && (await store.list("db/snapshots/")).length) this.metSnapshot.add(store.name);
    return this.metSnapshot.has(store.name);
  }

  // ───────── Register / leden ─────────

  setSettingRaw(key: string, value: string) {
    this.db!.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  getSetting(key: string): string | undefined {
    if (!this.db) return undefined;
    return (this.db.prepare("SELECT value FROM settings WHERE key = ?").get(key) as { value: string } | undefined)?.value;
  }

  policy(): Policy {
    const override = this.getSetting("cluster_policy");
    return { ...this.cfg.policy, ...(override ? JSON.parse(override) : {}) };
  }

  /** Standaard zonder opgeheven servers en mislukte pogingen: die zijn bij de aanbieder al weg. */
  nodes(where = "status NOT IN ('removed','failed')"): NodeRow[] {
    return this.db!.prepare(`SELECT * FROM nodes WHERE ${where} ORDER BY created`).all() as NodeRow[];
  }

  private registryMembers(): Member[] {
    // Tot de leider zijn register heeft bijgewerkt (bijv. na wekken staan oude nodes er nog in) blijft het lidmaatschap ongewijzigd.
    if (!this.db || !this.leaderInit) return this.raft.members;
    const rows = this.nodes("status IN ('syncing', 'ready')");
    const members: Member[] = rows
      .filter((r) => r.cluster_url)
      .map((r) => ({ id: r.id, kind: r.kind, clusterUrl: r.cluster_url!, apiUrl: r.api_url ?? undefined, voter: r.status === "ready" }));
    return members.sort((a, b) => a.id.localeCompare(b.id));
  }

  event(kind: string, message: string, level: "info" | "warn" | "error" = "info", data?: unknown) {
    console.log(`[${level}] ${kind}: ${message}`);
    if (!this.db || !this.raft?.isLeader()) return;
    try {
      this.db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null);
    } catch (e) { if (!isNotLeader(e)) throw e; }
  }

  provider(name: string): Provider {
    let p = this.providerCache.get(name);
    if (!p) {
      const c = this.cfg.providers[name];
      if (!c) throw new Error(`Aanbieder ${name} niet geconfigureerd`);
      this.providerCache.set(name, (p = makeProvider(name, c)));
    }
    return p;
  }

  // ───────── Hoofdlus ─────────

  private due(name: string, everyMs: number) {
    const now = Date.now();
    if ((this.timers[name] ?? 0) + everyMs > now) return false;
    this.timers[name] = now;
    return true;
  }

  private async loop() {
    if (this.looping) return;
    this.looping = true;
    try {
      if (this.db) {
        if (this.due("adminCfg", 5000)) await this.applyAdminConfig().catch((e) => console.error("config:", e.message));
        if (this.due("caddy", 10_000)) this.schrijfCaddy();
        this.verdeel();
        if (this.due("schijf", process.env.CLUSTER_FAST === "1" ? 3000 : 5 * 60_000)) void schijfRonde(this).catch((e) => console.error("schijf:", (e as Error).message));
        await this.flushSpool().catch((e) => console.error("spool:", e.message));
        if (this.raft.isLeader()) await this.leaderLoop();
        else { const eind = Date.now() + 700; do await this.fetchSome(); while (this.fetchQueue.size && this.fetchPause < Date.now() && Date.now() < eind); }
      }
    } catch (e) {
      if (!isNotLeader(e)) console.error("Clusterlus:", e);
    } finally {
      this.looping = false;
    }
  }

  private adminV = 0;
  /** Opslag waarvan nog niet is nagekeken of alle bestanden er staan. */
  private toCheck = new Set<string>();

  /**
   * Een extra back-up koppelen (of de sleutel ervan vernieuwen), met behoud van alle andere opslag. Nog eens met dezelfde
   * gegevens: dan verandert er niets en zie je alleen hoe ver de back-up is.
   */
  async linkBackup(store: StoreConfig) {
    if (!this.raft.isLeader() || !this.db) throw geenLeider();
    const cur = this.cfg.stores.find((s) => s.name === store.name);
    if (cur && cur.purpose !== "backup") throw new Error("Er is al een andere opslag met deze naam");
    if (!cur || JSON.stringify(Object.entries(cur).sort()) !== JSON.stringify(Object.entries(store).sort())) {
      const stores = [...this.cfg.stores.filter((s) => s.name !== store.name), store];
      await this.zetBeheer({ stores });
      this.manifestDirty = true;
      this.event("config", cur ? "Extra back-up bijgewerkt" : "Extra back-up gekoppeld");
    }
    const lag = Math.max(0, lastSeq(this.db) - (this.storeProgress.get(store.name) ?? 0));
    const files = this.blobQueueLength();
    return { ok: true, lag, files, complete: lag === 0 && files === 0 && !this.fetchQueue.size && !this.toCheck.has(store.name) };
  }

  /**
   * Een opslagplaats niet meer gebruiken. Er wordt niets gewist, en het kan alleen als alles al in minstens twee andere staat. Koos de
   * eigenaar in het profiel voor één back-up, dan is één andere genoeg (`over`); dan staat ook elk bestand nog op deze server.
   */
  async unlinkStore(name: string, over: 1 | 2 = 2) {
    if (!this.raft.isLeader() || !this.db) throw geenLeider();
    if (!this.cfg.stores.some((s) => s.name === name)) return { ok: true };
    // Een bestand telt pas als het in álle opslag staat; de lijst met wachtende bestanden is dus streng genoeg.
    const vol = this.cfg.stores.filter((s) => s.name !== name && !this.toCheck.has(s.name) && (this.storeProgress.get(s.name) ?? 0) >= lastSeq(this.db!));
    const bestanden = this.blobQueueLength() ? await this.blobsElders(name) : true;
    if (vol.length < over || (over === 1 && this.elders.lijst.length > 0) || !bestanden || this.fetchQueue.size) return { ok: false };
    // Er moet een opslag overblijven die alles meteen kan geven.
    const lijst = await lijsten(this);
    if (!vol.some((s) => { const l = lijst.get(s.name); return l && ![...l.values()].some((o) => laagVan(o.klasse) === "archief"); })) return { ok: false };
    await this.zetBeheer({ stores: this.cfg.stores.filter((s) => s.name !== name) });
    this.manifestDirty = true;
    this.event("config", "Een opslagplaats wordt niet meer gebruikt");
    return { ok: true };
  }
  /** Opslag, aanbieders of DNS wijzigen, op alle dataservers tegelijk. */
  async zetBeheer(w: Partial<Pick<ClusterConfig, "stores" | "providers" | "dns">>) {
    const { stores, providers, dns } = this.cfg;
    this.setSettingRaw("admin_config", JSON.stringify({ v: Math.max(Date.now(), this.adminV + 1), stores, providers, dns, ...w }));
    await this.applyAdminConfig();
  }
  /** Staan de wachtende bestanden in alle opslag behalve `name`? Dan wachten ze alleen nog op die ene. */
  private async blobsElders(name: string) {
    const rels = (this.db!.prepare("SELECT rel FROM blob_queue LIMIT 5001").all() as { rel: string }[]).map((r) => r.rel);
    // Staat een eigen machine al dagen uit, dan wachten er veel. Daarom twintig tegelijk.
    if (rels.length > 5000) return false;
    try {
      for (const s of this.stores) if (s.name !== name) for (let i = 0; i < rels.length; i += 20) if (!(await Promise.all(rels.slice(i, i + 20).map((rel) => s.head(`blobs/${rel}`)))).every(Boolean)) return false;
      return true;
    } catch { return false; }
  }

  /** Neemt opslag/aanbieders/DNS uit de (gerepliceerde) beheerconfiguratie over. Draait op elke data-node. */
  async applyAdminConfig() {
    // Wakker worden na overstappen: tot de leider de nieuwe configuratie heeft vastgelegd, geldt die uit het opstarten.
    if (this.cfg.adminOverride) return;
    const raw = this.getSetting("admin_config");
    if (!raw) return;
    const a = JSON.parse(raw) as { v: number; stores?: ClusterConfig["stores"]; providers?: ClusterConfig["providers"]; dns?: ClusterConfig["dns"] };
    if (a.v <= this.adminV) return;
    this.adminV = a.v;
    if (a.stores) {
      const plek = (s: ObjectStore) => JSON.stringify([s.name, s.config.endpoint, s.config.bucket, s.config.prefix, s.config.dir]);
      const before = new Set(this.stores.map(plek));
      this.cfg.stores = a.stores;
      this.stores = a.stores.map(makeStore);
      if (this.raft.isLeader()) for (const s of this.stores) if (!before.has(plek(s))) {
        // Nieuwe opslag: hij krijgt meteen een volledige back-up (uploadSegments) en alle bestanden die er al waren.
        this.storeProgress.set(s.name, await storedUpTo(s).catch(() => 0));
        this.toCheck.add(s.name);
        this.timers.reconcile = 0;
      }
    }
    if (a.providers) { this.cfg.providers = a.providers; this.providerCache.clear(); }
    if (a.dns) this.cfg.dns = a.dns;
    writeClusterConfig(this.cfgFile, this.cfg);
  }

  private async leaderLoop() {
    const db = this.db!;
    if (!this.leaderInit) await this.initLeadership();
    if (!this.raft.isLeader()) return;
    const pol = this.policy();

    if (this.due("segments", pol.segmentEverySec * 1000)) await this.uploadSegments();
    if (this.due("snapshotCheck", 60_000) && !geremd("backup") && snapshotNodig(Date.now() - this.lastSnapshotAt, lastSeq(db) - this.lastSnapshotSeq, pol.snapshotEveryHours)) await volg("backup", () => this.snapshot()).catch((e) => this.backupMislukt(e));
    await this.fetchSome(); // na terughalen: ook de leider haalt ontbrekende bestanden op, zodat elke opslag weer compleet wordt
    await this.uploadBlobs();
    this.promoteSyncing();
    if (this.due("trim", 60_000)) this.trimLog();
    await runJobs(this);
    if (this.due("heal", 5_000)) await autoHeal(this);
    if (this.due("terug", 5_000)) await terugRonde(this);
    if (this.due("extraserver", process.env.CLUSTER_FAST === "1" ? 1000 : 30_000)) await ruimExtraOp(this);
    if (this.due("eigen", 5_000)) void eigenRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("eigen server:", (e as Error).message); });
    if (this.due("eigenopslag", 5_000)) void opslagRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("eigen opslag:", (e as Error).message); });
    if (this.due("stil", 5_000)) void stilRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("stille servers:", (e as Error).message); });
    if (this.due("ingreep", 5 * 60_000)) void ingreepRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("onderhoud:", (e as Error).message); });
    if (this.due("profiel", 5_000)) await profielRonde(this).catch((e) => { if (isNotLeader(e)) throw e; console.error("profiel:", (e as Error).message); });
    // Valt er een server uit of komt er een terug, dan meteen; lukte het bij een aanbieder niet, dan na een minuut opnieuw.
    if (this.cfg.dns.length && JSON.stringify(this.dnsAdressen()) !== this.dnsStand) this.dnsDirty = true;
    if (this.dnsDirty ? Date.now() > this.dnsNa : this.due("dns", 10 * 60_000)) await this.syncDns();
    if (this.manifestDirty || this.due("manifest", 60_000)) await this.writeManifest();
    if (this.due("prune", 6 * 3600e3)) for (const s of this.stores) await prune(s, pol.retentionDays).catch((e) => console.error(`oude back-ups opruimen (${s.name}):`, (e as Error).message));
    if (this.due("reconcile", 12 * 3600e3)) await this.reconcileBlobs();
    if (this.due("purge", 3600e3)) this.purgeTrash();
    if (this.due("zombies", 30 * 60_000)) await this.cleanupZombies();
    if (!this.healthRunning && this.due("health", 15 * 60_000)) {
      // Niet blokkeren: DNS-controles kunnen even duren.
      this.healthRunning = true;
      void this.healthRound().catch((e) => console.error("health:", e)).finally(() => { this.healthRunning = false; });
    }
    // Gmail-koppeling: elke minuut een ronde, zonder de lus op te houden (tickGmail wacht nergens op).
    if (this.due("gmail", 60_000) && this.getSetting("gmail_mode") && this.getSetting("gmail_mode") !== "uit") tickGmail();
    if (this.due("mailkopie", 60_000)) tickKopie();
    // Versies van de servers bijhouden en (volgens je instelling) bijwerken naar de nieuwste versie.
    const fast = process.env.CLUSTER_FAST === "1";
    // Is er net een server bij gekomen, dan kijken we eerder: zolang zijn versie onbekend is, blijven importeren en meer dicht.
    const onbekend = this.nodes("kind='data' AND status IN ('syncing','ready')").some((n) => !updates.nodeInfos(this)[n.id]?.at);
    if (this.due("nodeInfo", fast ? 3000 : onbekend ? 15_000 : 5 * 60_000)) await updates.pollNodeInfo(this).then(() => updates.noteerVersie(this)).catch((e) => console.error("versies:", e.message));
    // Firewall van oudere servers: poort 993/465 voor mailprogramma's (zie mailports.ts).
    if (this.due("mailPorts", Number(process.env.EIGEN_MAILPORTS_MS ?? 6 * 3600e3))) void pollMailPorts(this).catch((e) => console.error("mailpoorten:", e.message));
    // De firewall van de aanbieder: elke minuut kijken of er een nieuwe server is (zie firewall.ts).
    if (!this.firewallRunning && this.due("firewall", 60_000)) {
      this.firewallRunning = true;
      void firewallRound(this).catch((e) => console.error("firewall:", (e as Error).message)).finally(() => { this.firewallRunning = false; });
    }
    if (!this.timers.release) this.timers.release = Date.now() - updates.RELEASE_CHECK_MS + (fast ? 5000 : 2 * 60_000); // eerste keer kort na de start
    if (this.due("release", Number(process.env.EIGEN_RELEASE_CHECK_MS ?? updates.RELEASE_CHECK_MS))) void updates.checkForUpdates(this).catch((e) => console.error("updates:", e.message));
    else if (this.due("updateWindow", 10 * 60_000)) await updates.maybeStartUpdate(this).catch((e) => { if (!isNotLeader(e)) console.error("bijwerken:", (e as Error).message); });
    if (this.due("drillCheck", 3600e3)) {
      const last = db.prepare("SELECT MAX(ts) AS ts FROM cluster_events WHERE kind = 'drill' AND level = 'info'").get() as { ts: number | null };
      const pending = db.prepare("SELECT 1 FROM cluster_jobs WHERE type = 'drill' AND status IN ('pending','running')").get();
      if (!pending && Date.now() - (last.ts ?? 0) > pol.drillEveryDays * 864e5) createJob(this, "drill", {});
    }
  }

  /** Wat het inhalen opleverde; komt in de gebeurtenissen zodra deze leider mag schrijven. */
  private ingehaald: { aantal: number; gemist: string[] } | null = null;

  /** Vóór de eerste schrijfactie als leider: bevestigde wijzigingen die alleen nog in de opslag staan alsnog overnemen (inhalen.ts). */
  private async inhalen(term: number): Promise<boolean> {
    // Eerste start of wekken: de database komt net uit de opslag. Een lege database handelt initLeadership af.
    if (!this.db || !this.keys.db || this.cfg.bootstrapLeader || !lastSeq(this.db)) return true;
    const mag = () => this.raft.role === "leader" && this.raft.term === term && !this.restoring;
    const r = await haalIn(this.db, this.stores, this.keys.db, { maxMs: process.env.CLUSTER_FAST === "1" ? 4000 : 10_000, mag, onApplied: (e) => this.onEntryApplied(e) });
    if (r.herstel) {
      // Eén keer per stand: is die back-up niet te lezen, dan mag de server niet blijven herstarten.
      const f = path.join(this.dataDir, "inhalen-geprobeerd");
      if (!fs.existsSync(f) || fs.readFileSync(f, "utf8") !== r.herstel.sleutel) {
        fs.writeFileSync(f, r.herstel.sleutel);
        this.requestRestore(r.herstel.reden);
        return false;
      }
      console.warn(`Herstel is al geprobeerd en hielp niet (${r.herstel.reden}); we gaan verder met wat er is`);
    }
    if (r.aantal) console.log(`♻️  ${this.self.id}: ${r.aantal} wijzigingen uit de opslag ingehaald (tot ${lastSeq(this.db)})`);
    this.ingehaald = r;
    return true;
  }

  private async initLeadership() {
    const db = this.db!;
    const now = Date.now();
    if (lastSeq(db) === 0) {
      // Vangnet: nooit leiden met een lege database terwijl er al een back-up bestaat.
      for (const s of this.stores) {
        const chain = await listChain(s).catch(() => null);
        if (chain?.snapshots.some((x) => x.seq > 0)) return this.requestRestore("lege database terwijl er een back-up bestaat");
      }
    }
    const a = this.cfg.advertise;
    const si = this.cfg.selfInfo ?? {};
    db.prepare(`INSERT INTO nodes (id, name, kind, provider, region, size, server_id, country, status, cluster_url, api_url, ipv4, ipv6, created, updated)
      VALUES (?, ?, 'data', ?, ?, ?, ?, ?, 'ready', ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET status = 'ready', cluster_url = excluded.cluster_url, api_url = excluded.api_url, updated = excluded.updated`)
      .run(this.self.id, this.self.id, si.provider ?? "manual", si.region ?? null, si.size ?? null, si.serverId ?? null, si.country ?? null,
        a.clusterUrl, a.apiUrl ?? null, a.ipv4 ?? null, a.ipv6 ?? null, now, now);
    if (this.cfg.initialSettings) {
      for (const [k, v] of Object.entries(this.cfg.initialSettings)) db.prepare("INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)").run(k, v);
      delete this.cfg.initialSettings;
      writeClusterConfig(this.cfgFile, this.cfg);
    }
    if (this.cfg.bootstrapLeader) {
      // Wakker worden / eerste start: alle andere (oude) nodes vervallen; openstaande jobs van vóór het slapen stoppen.
      db.prepare("UPDATE nodes SET status = 'removed', updated = ? WHERE id != ? AND status != 'removed'").run(now, this.self.id);
      db.prepare("UPDATE cluster_jobs SET status = 'failed', error = 'onderbroken (cluster sliep)', updated = ? WHERE status IN ('pending','running')").run(now);
      if (this.getSetting("cluster_mode") === "sleeping") db.prepare("UPDATE settings SET value = 'awake' WHERE key = 'cluster_mode'").run();
      const woke = !!this.cfg.bootstrapTerm;
      if (this.cfg.adminOverride) {
        // Overstappen: de teruggezette database kent nog de opslag en aanbieders van de vorige plek.
        const up = db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
        const ov = this.cfg.adminOverride;
        db.transaction(() => {
          up.run("admin_config", JSON.stringify({ v: Date.now(), stores: this.cfg.stores, providers: this.cfg.providers, dns: this.cfg.dns }));
          const cur = JSON.parse(this.getSetting("cluster_policy") ?? "{}");
          up.run("cluster_policy", JSON.stringify({ ...cur, placement: this.cfg.policy.placement, minDataNodes: this.cfg.policy.minDataNodes, witnesses: this.cfg.policy.witnesses }));
          for (const [k, v] of Object.entries(ov.settings ?? {})) up.run(k, v);
        })();
        this.adminV = Number(JSON.parse(this.getSetting("admin_config")!).v);
        delete this.cfg.adminOverride;
        this.event("config", "Opslag, servers en DNS van de nieuwe aanbieder overgenomen");
      }
      this.cfg.bootstrapLeader = false;
      delete this.cfg.bootstrapTerm;
      writeClusterConfig(this.cfgFile, this.cfg);
      this.event("wake", woke ? "Je cloud is weer wakker en heeft alles teruggehaald" : "Je cloud is gestart");
    }
    this.leaderInit = true;
    { const me = this.db!.prepare("SELECT provider, region FROM nodes WHERE id = ?").get(this.self.id) as { provider: string; region: string | null } | undefined; this.event("leader", `${me ? place(me) : this.self.id} leidt nu het cluster`); }
    const weg = this.raft.overgenomen, vorige = weg && this.nodes().find((n) => n.id === weg.van);
    if (vorige) this.event("leader", `${place(vorige)} gaf ${Math.round(weg.stil / 1000)} seconden geen antwoord`, "warn");
    if (this.ingehaald?.aantal) this.event("leader", `${this.ingehaald.aantal} wijzigingen stonden alleen nog in de opslag en zijn overgenomen`);
    if (this.ingehaald?.gemist.length) this.event("leader", `Bij het overnemen gaf ${this.ingehaald.gemist.join(" en ")} geen antwoord; de laatste wijzigingen daar zijn niet nagekeken`, "warn");
    this.ingehaald = null;
    // Hervat uploads vanaf wat de opslag al heeft (nooit voorbij onze eigen log: hogere seq's zijn van een afgezette leider).
    const mySeq = lastSeq(db);
    let anySnapshot = false;
    for (const s of this.stores) {
      try {
        const chain = await listChain(s);
        if (chain.snapshots.length) {
          anySnapshot = true;
          this.lastSnapshotAt = Math.max(this.lastSnapshotAt, ...chain.snapshots.map((x) => x.ts));
          this.lastSnapshotSeq = Math.max(this.lastSnapshotSeq, ...chain.snapshots.map((x) => x.seq));
        }
        this.storeProgress.set(s.name, Math.min(await storedUpTo(s), mySeq));
      } catch (e) {
        this.storeProgress.set(s.name, 0);
        this.event("store", `Opslag ${s.name} onbereikbaar: ${(e as Error).message}`, "warn");
      }
    }
    if (!anySnapshot) await this.snapshot();
    this.toCheck = new Set(this.stores.map((s) => s.name));
    this.dnsDirty = true;
    this.manifestDirty = true;
    this.timers.reconcile = Date.now() - 12 * 3600e3 + 30_000;
    this.timers.health = Date.now() - 15 * 60_000 + 90_000; // eerste controle na anderhalve minuut
  }

  // ───────── Wijzigingen en snapshots naar opslag ─────────

  /** Opslag die net een fout gaf, slaan we op de achtergrond even over: zo houdt een storing daar de andere opslag niet op. */
  private storePause = new Map<string, number>();
  private retryAt() { return Date.now() + (process.env.CLUSTER_FAST === "1" ? 1000 : 60_000); }
  private pauseStore(name: string) { this.storePause.set(name, this.retryAt()); }
  private paused(name: string) { return (this.storePause.get(name) ?? 0) > Date.now(); }

  /** `upTo`: stop zodra één opslag tot en met deze wijziging bij is (voor het bevestigen van een schrijfactie). */
  async uploadSegments(upTo?: number) {
    const db = this.db!;
    const order = [...this.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"));
    for (const s of order) {
      if (upTo !== undefined && order.some((x) => (this.storeProgress.get(x.name) ?? 0) >= upTo)) break;
      if (upTo === undefined && this.paused(s.name)) continue;
      const from = this.storeProgress.get(s.name) ?? 0;
      const entries = entriesAfter(db, from, SEGMENT_MAX);
      if (!entries.length && (from > 0 || !lastSeq(db))) continue;
      if (!from || entries[0].seq !== from + 1) {
        // Lege opslag, of onze log begint later dan wat deze opslag mist: maak een snapshot, dat vult het gat.
        await this.snapshot([s]).catch((e) => { this.backupMislukt(e); this.pauseStore(s.name); });
        continue;
      }
      const res = await uploadSegment([s], this.keys.db!, entries);
      const err = res.get(s.name);
      if (err) {
        this.pauseStore(s.name);
        if (this.due(`storeErr:${s.name}`, 10 * 60_000)) this.event("store", `Upload naar ${s.name} mislukt: ${err.message}`, "warn");
      } else this.storeProgress.set(s.name, entries[entries.length - 1].seq);
    }
    this.uploadedSeq = Math.min(...this.stores.map((s) => this.storeProgress.get(s.name) ?? 0));
  }

  /** Hoeveel er veranderde sinds de laatste volledige back-up. */
  sindsBackup() { return lastSeq(this.db!) - this.lastSnapshotSeq; }

  /** Geen ruimte voor een volledige back-up: zeggen, en verder met de rest. Losse wijzigingen gaan gewoon naar de opslag. */
  private backupMislukt(e: Error & { code?: string }) {
    if (e.code !== "ENOSPC") throw e;
    if (this.due("backupVol", 3600e3)) this.event("snapshot", "Een volledige back-up maken lukt niet: de schijf van de server is te vol", "warn");
  }

  async snapshot(stores = this.stores) {
    await eisPlaatsVoorBackup(this);
    const tmpDir = path.join(this.dataDir, "tmp");
    fs.mkdirSync(tmpDir, { recursive: true });
    const snap = await makeSnapshot(this.db!, this.keys.db!, tmpDir);
    let ok = 0;
    for (const s of stores) {
      try {
        await s.put(snap.key, snap.open(), snap.size);
        this.storeProgress.set(s.name, Math.max(this.storeProgress.get(s.name) ?? 0, snap.seq));
        this.metSnapshot.add(s.name);
        ok++;
      } catch (e) {
        this.pauseStore(s.name);
        this.event("snapshot", `Snapshot naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
      }
    }
    if (ok) {
      this.lastSnapshotAt = Date.now();
      this.lastSnapshotSeq = snap.seq;
      const mb = snap.plainSize / 1e6;
      this.event("snapshot", `Volledige back-up gemaakt (${mb < 1 ? Math.max(1, Math.round(snap.plainSize / 1024)) + " kB" : mb.toFixed(1).replace(".", ",") + " MB"}) in ${ok === 1 ? "1 opslagplaats" : `${ok} opslagplaatsen`}`, "info", { seq: snap.seq, size: snap.size });
    }
    snap.cleanup();
    this.uploadedSeq = Math.min(...this.stores.map((s) => this.storeProgress.get(s.name) ?? 0));
    return snap;
  }

  // ───────── Bestanden ─────────

  /** Bestanden in de wachtrij die al in minstens één opslag staan: een schrijfactie hoeft daar niet op te wachten. */
  private safeBlobs = new Set<string>();
  private blobRetry = new Map<string, number>();
  private unqueueBlob(rel: string) {
    this.db!.prepare("DELETE FROM blob_queue WHERE rel = ?").run(rel);
    this.safeBlobs.delete(rel);
  }

  async uploadBlobs(max = 20) {
    const db = this.db!;
    // Wat ergens niet lukte, wacht even: zo houden die bestanden nieuwere niet tegen.
    for (const [rel, at] of this.blobRetry) if (at <= Date.now()) this.blobRetry.delete(rel);
    const rows: { rel: string }[] = [];
    for (const r of db.prepare("SELECT rel FROM blob_queue ORDER BY added").iterate() as Iterable<{ rel: string }>) {
      if (this.blobRetry.has(r.rel)) continue;
      rows.push(r);
      if (rows.length >= max) break;
    }
    await Promise.all(rows.map(async ({ rel }) => {
      const abs = path.join(this.dataDir, rel);
      if (!(await pakUit(abs))) {
        if (this.isReferenced(rel)) {
          this.fetchQueue.add(rel);
          if (this.due(`missing:${rel}`, 3600_000)) this.event("store", "Een lokaal bestand ontbreekt; herstel uit een andere kopie wordt geprobeerd", "warn");
        } else this.unqueueBlob(rel);
        return;
      }
      const size = fs.statSync(abs).size;
      let allOk = true;
      for (const s of this.stores) {
        if (this.paused(s.name)) { allOk = false; continue; }
        try {
          if (!(await s.head(`blobs/${rel}`))) await this.zetBlob(s, rel, abs, size);
          this.safeBlobs.add(rel);
        } catch (e) {
          allOk = false;
          this.pauseStore(s.name);
          if (this.due(`blobErr:${s.name}`, 10 * 60_000)) this.event("store", `Bestand naar ${s.name} mislukt: ${(e as Error).message}`, "warn");
        }
      }
      if (allOk) this.unqueueBlob(rel);
      else this.blobRetry.set(rel, this.retryAt());
    }));
    // Bij een grote import loopt de schijf vol met wat al in de opslag staat: dan niet wachten op de volgende ronde.
    if (rows.length) { const v = fs.statfsSync(this.dataDir); if (v.bavail < v.blocks * 0.15 && this.due("verdeelImport", 10 * 60_000)) this.verdeelNu(); }
  }

  /** Eén bestand naar één opslag, in de laag die bij het profiel past. Kent de opslag die laag toch niet, dan gewoon. */
  private async zetBlob(s: ObjectStore, rel: string, abs: string, size: number) {
    const klein = opties((k) => this.getSetting(k)).opslagInpakken && soortVan(rel) && !runtime.featureMissing(FUNCTIE) ? await ingepakt(abs, rel, size, path.join(this.dataDir, "tmp")) : null;
    try { await this.zetInhoud(s, rel, klein?.file ?? abs, klein?.size ?? size, !!klein); } finally { if (klein) fs.rmSync(klein.file, { force: true }); }
    if (klein && this.raft.isLeader()) this.db!.prepare("INSERT INTO opslag_klein (rel, bytes) VALUES (?, ?) ON CONFLICT(rel) DO UPDATE SET bytes = excluded.bytes WHERE bytes <> excluded.bytes").run(rel, encryptedSize(klein.size));
  }
  private async zetInhoud(s: ObjectStore, rel: string, abs: string, size: number, klein: boolean) {
    const inhoud = () => door(fs.createReadStream(abs), new EncryptStream(this.keys.blobs!, klein)), groot = encryptedSize(size);
    const k = klasse(s.config, laagBijSchrijven(tempoNu(this, rel) ?? null, s.config, this.cfg.stores, rel, groot));
    if (k) try { return await s.put(`blobs/${rel}`, inhoud(), groot, k.naam); } catch { /* hieronder zonder klasse */ }
    await s.put(`blobs/${rel}`, inhoud(), groot);
  }

  /** Oude bestanden naar een goedkopere plek, elke zes uur (vaker als er veel ligt). Houdt de lus niet op. */
  private verdeel() {
    if (this.verdeelt || !this.due("verdeel", process.env.CLUSTER_FAST === "1" ? 3000 : 6 * 3600e3)) return;
    this.verdeelt = true;
    void verdeelRonde(this).then((r) => { this.verdeling = r?.stand ?? null; if (r?.meer) this.timers.verdeel = 0; }, (e) => { if (!isNotLeader(e)) console.error("verdelen:", (e as Error).message); }).finally(() => { this.verdeelt = false; });
  }
  /** Meteen opnieuw kijken, bijvoorbeeld na een ander profiel. */
  verdeelNu() { this.timers.verdeel = 0; }
  haalOp(rels: string[]) { for (const r of rels) this.fetchQueue.add(r); }
  gewonePrijs(naam: string): number | null {
    const id = storeOfferId(naam, adapters().filter((a) => a.storage).map((a) => a.id)) ?? aanbieder(this.cfg.stores.find((s) => s.name === naam) ?? { name: naam, purpose: "replica" });
    return (id && getAdapter(id)?.storage?.pricePerGbMonth) || null;
  }

  blobQueueLength() {
    return (this.db!.prepare("SELECT COUNT(*) AS n FROM blob_queue").get() as { n: number }).n;
  }

  /** Bestanden die nergens meer te vinden zijn (kwijt.ts). */
  kwijt() { return this.db ? this.zoektocht.lijst(this.db, (rel) => this.isReferenced(rel)) : []; }

  recoveryInfo() {
    const kwijt = this.kwijt();
    const pending = this.db!.prepare("SELECT COUNT(*) AS count, MIN(added) AS oldest FROM blob_queue").get() as { count: number; oldest: number | null };
    const drill = this.db!.prepare("SELECT ts,level,data FROM cluster_events WHERE kind='drill' ORDER BY id DESC LIMIT 1").get() as { ts: number; level: string; data: string | null } | undefined;
    let results: { store: string; ok: boolean; seq: number | null; lastTs: number | null; durationMs: number | null; checked: number | null; missing: number | null; damaged: number | null }[] = [];
    try { results = JSON.parse(drill?.data ?? "[]").map((r: any) => ({ store: r.store, ok: !!r.ok, seq: r.seq ?? null, lastTs: r.lastTs ?? null, durationMs: r.durationMs ?? null, checked: r.blobs?.checked ?? null, missing: r.blobs?.missing ?? null, damaged: r.blobs?.damaged ?? null })); } catch { /* older events have no proof */ }
    const successful = this.db!.prepare("SELECT MAX(ts) AS ts FROM cluster_events WHERE kind='drill' AND level='info'").get() as { ts: number | null };
    return { kwijt: kwijt.length ? { aantal: kwijt.length, wat: telling(kwijt) } : null, pendingBlobs: pending.count, oldestPendingAt: pending.oldest, lastSuccessfulRestoreAt: successful.ts,
      verifiedAt: drill?.ts ?? null, verified: drill?.level === "info" && results.length > 0 && results.every((r) => r.checked !== null), results,
      stores: this.stores.map((s) => ({ name: s.name, contiguousSeq: this.storeProgress.get(s.name) ?? null, lag: this.storeProgress.has(s.name) ? Math.max(0, lastSeq(this.db!) - this.storeProgress.get(s.name)!) : null })) };
  }

  private onEntryApplied(e: Entry) {
    for (const rel of blobRefs(e)) if (!this.elders.has(rel) && !staatHier(path.join(this.dataDir, rel))) this.fetchQueue.add(rel);
  }

  /** Waar bestanden genoemd worden: tabel en kolom. */
  private blobPlekken(): [string, string][] {
    const wacht = this.db!.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='mail_wacht'").get(); // een oudere leider of back-up heeft die nog niet
    return [["messages", "raw_path"], ["attachments", "path"], ["photos", "path"], ["photos", "thumb_path"], ["mail_outbox", "raw_path"], ...(wacht ? [["mail_wacht", "raw_path"] as [string, string]] : []),
      ["import_chunks", "path"], ["kluis_delen", "path"], ["appbackup_delen", "path"], ["file_versions", "path"], ["files", "path"]];
  }

  /** Alle bestanden waar de database naar verwijst. In stukken: alles in één vraag zette een cloud met veel mail seconden stil. */
  async referencedBlobs(): Promise<string[]> {
    const uit: string[] = [], STUK = 5000;
    for (const [tabel, kolom] of this.blobPlekken()) {
      let vanaf = "";
      for (;;) {
        await new Promise((r) => setImmediate(r));
        if (!this.db) throw new Error("de database is dicht"); // nooit een halve lijst teruggeven: wat ontbreekt lijkt dan ongebruikt
        const l = this.db.prepare(`SELECT DISTINCT ${kolom} FROM ${tabel} WHERE ${kolom} > ? ORDER BY ${kolom} LIMIT ${STUK}`).pluck().all(vanaf) as string[];
        for (const p of l) if (!path.isAbsolute(p)) uit.push(p);
        if (l.length < STUK) break;
        vanaf = l.at(-1)!;
      }
    }
    return uit;
  }
  private isReferenced(rel: string) {
    return this.blobPlekken().some(([tabel, kolom]) => this.db!.prepare(`SELECT 1 FROM ${tabel} WHERE ${kolom} = ? LIMIT 1`).get(rel));
  }

  /** Na herstel: alle ontbrekende bestanden op de achtergrond ophalen. */
  private async scanMissingBlobs() {
    const mist: string[] = []; let n = 0;
    for (const rel of await this.referencedBlobs()) {
      if (++n % 200 === 0) await new Promise((r) => setImmediate(r)); // op een trage schijf duurt kijken naar elk bestand lang
      if (!this.elders.has(rel) && !staatHier(path.join(this.dataDir, rel))) mist.push(rel);
    }
    const tempoVan = tempo(this);
    // Een nieuwe server haalt niet eerst alles op om het daarna weer weg te doen: grote oude bestanden blijven in de opslag.
    const l = mist.some((rel) => tempoVan(rel)) ? await lijsten(this).catch(() => null) : null, oud: string[] = [];
    for (const rel of mist) {
      const t = tempoVan(rel), o = l ? [...l.values()].map((x) => x.get(rel)).filter((x) => x !== undefined) : [];
      if (t && o.length && doetMee(rel) && o[0].size >= SERVER_MIN && magVanServer(l!, rel, o[0].size) && Date.now() - Math.min(...o.map((x) => x.at ?? Infinity)) > t.dagen * 864e5) oud.push(rel);
      else this.fetchQueue.add(rel);
    }
    if (oud.length) this.elders.bewaar(oud);
  }

  private fetchPause = 0;
  private async fetchSome() {
    if (!this.fetchQueue.size || this.fetchPause > Date.now()) return;
    // Een volle reserve kan niets overnemen: dan blijft de rest in de opslag tot er plek is (schijfwacht.ts).
    if (schijfVol(this.dataDir)) { this.fetchPause = Date.now() + 60_000; return; }
    const batch = [...this.fetchQueue].slice(0, 8);
    // Verwijst er niets meer naar (intussen weggegooid), dan hoeft het ook niet meer.
    const weg = batch.filter((rel) => !this.isReferenced(rel));
    if (weg.length) { for (const rel of weg) { this.fetchQueue.delete(rel); this.zoektocht.gevonden(rel); } return; }
    const ok = await Promise.all(batch.map(async (rel) => {
      const got = await this.fetchBlob(rel);
      this.fetchQueue.delete(rel);
      if (!got) this.fetchQueue.add(rel); // achteraan: wat nergens te vinden is, houdt de rest niet tegen
      else if (this.stores.length > 1 && this.raft.isLeader()) {
        // Misschien stond het maar in één opslag. uploadBlobs vult aan waar het ontbreekt.
        this.db!.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)").run(rel, Date.now());
        this.safeBlobs.add(rel);
      }
      return got;
    }));
    if (!ok.some(Boolean)) this.fetchPause = Date.now() + 5000;
  }

  /** Haalt een bestand op bij de leider of uit de opslag, ontsleutelt en controleert de hash. */
  fetchBlob(rel: string): Promise<boolean> {
    if (rel.includes("..")) return Promise.resolve(false);
    const running = this.fetching.get(rel);
    if (running) return running;
    const p = this.doFetchBlob(rel).finally(() => this.fetching.delete(rel));
    // Veel oude bestanden achter elkaar openen kan de schijf vullen: dan eerder ruimte maken dan de volgende ronde.
    void p.then((ok) => { const v = ok && this.elders.has(rel) ? fs.statfsSync(this.dataDir) : null; if (v && v.bavail < v.blocks * 0.1 && this.due("verdeelKrap", 60_000)) this.verdeelNu(); }).catch(() => {});
    this.fetching.set(rel, p);
    return p;
  }

  private async doFetchBlob(rel: string): Promise<boolean> {
    const abs = path.join(this.dataDir, rel);
    if (await pakUit(abs)) { this.zoektocht.gevonden(rel); return true; }
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    const tmp = `${abs}.${crypto.randomBytes(4).toString("hex")}.part`;
    const sources: (() => Promise<NodeJS.ReadableStream | null>)[] = [];
    const leader = this.raft.leader();
    if (leader && leader.id !== this.self.id && leader.kind === "data") {
      sources.push(async () => {
        const r = await request(`${leader.clusterUrl}/cluster/blob?p=${encodeURIComponent(rel)}&t=${signGet(this.keys.cluster, rel)}`, { signal: AbortSignal.timeout(120_000) });
        if (r.statusCode !== 200) { await r.body.dump(); return null; }
        return r.body;
      });
    }
    // De werkopslag eerst: een back-up kan in het archief staan.
    for (const s of [...this.stores].sort((a, b) => Number(a.purpose === "backup") - Number(b.purpose === "backup"))) sources.push(() => s.get(`blobs/${rel}`));
    let archief = false, onzeker = !this.stores.length, stuk = false;
    for (const src of sources) {
      try {
        const stream = await src();
        if (!stream) continue;
        const hash = crypto.createHash("sha256");
        const out = fs.createWriteStream(tmp);
        const dec = new DecryptStream(this.keys.blobs!);
        dec.on("data", (c: Buffer) => hash.update(c));
        await pipeline(stream, dec, out);
        const m = SHA_IN_NAME.exec(rel);
        if (m && !rel.includes("/thumbs/") && hash.digest("hex") !== m[1]) { stuk = true; throw new Error("hash klopt niet"); }
        const fd = fs.openSync(tmp, "r"); try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
        fs.renameSync(tmp, abs);
        const directory = fs.openSync(path.dirname(abs), "r"); try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
        this.zoektocht.gevonden(rel);
        return true;
      } catch (e) {
        archief ||= e instanceof InArchief;
        onzeker ||= (e as Error).message !== "hash klopt niet";
        fs.rmSync(tmp, { force: true });
      }
    }
    if (archief && this.due(`archief:${rel}`, 12 * 3600e3) && await vraagUitArchief(this, rel) && this.due("archiefMelding", 3600e3) && this.raft.isLeader())
      this.event("store", "Bestanden worden uit het archief gehaald. Dat kan een paar uur duren.", "warn");
    if (!onzeker) this.zoektocht.nergens(rel, stuk ? "beschadigd" : "nergens");
    return false;
  }

  private async reconcileBlobs() {
    const db = this.db!;
    const refs = new Set(await this.referencedBlobs());
    const lists = new Map<string, Set<string>>();
    for (const s of this.stores) {
      try { lists.set(s.name, new Set((await s.list("blobs/")).map((o) => o.key.slice(6)))); } catch (e) {
        this.event("reconcile", `Controle ${s.name} mislukt: ${(e as Error).message}`, "warn");
      }
    }
    for (const [name, have] of lists) {
      const ins = db.prepare("INSERT OR IGNORE INTO blob_queue (rel, added) VALUES (?, ?)");
      let n = 0, gezien = 0;
      // Een bestand dat niet meer op de server staat: eerst ophalen, daarna gaat het vanzelf naar deze opslag.
      for (const r of refs) {
        if (have.has(r)) continue;
        if (++gezien % 200 === 0) await new Promise((klaar) => setImmediate(klaar));
        if (this.elders.has(r)) { this.fetchQueue.add(r); n++; }
        else if (staatHier(path.join(this.dataDir, r))) {
          ins.run(r, Date.now()); n++;
          if ([...lists.values()].some((l) => l.has(r))) this.safeBlobs.add(r);
        }
      }
      if (n && this.toCheck.has(name)) this.event("reconcile", `${n} bestanden worden naar ${name} gekopieerd`);
      else if (n) this.event("reconcile", `${n} bestanden ontbraken in ${name}; worden opnieuw geüpload`, "warn");
      this.toCheck.delete(name);
    }
    if (this.toCheck.size) this.timers.reconcile = Date.now() - 12 * 3600e3 + 10 * 60_000; // over tien minuten nog eens
  }

  private purgeTrash() {
    const db = this.db!;
    const nu = Date.now();
    const rows = verlopen(db.prepare("SELECT id, user_id, deleted_at, path, thumb_path FROM photos WHERE deleted_at IS NOT NULL AND deleted_at < ?").all(eersteGrens(nu)) as { id: number; user_id: number; deleted_at: number; path: string; thumb_path: string | null }[], nu);
    for (const r of rows) {
      db.prepare("DELETE FROM photos WHERE id = ?").run(r.id);
      // Lokale kopie weg (tenzij een andere gebruiker dezelfde foto heeft); in de back-upopslag blijft het bestand
      // bewaard (bewaartermijn bij de aanbieder).
      const inUse = (p: string) => !!db.prepare("SELECT 1 FROM photos WHERE path = ? OR thumb_path = ? LIMIT 1").get(p, p);
      if (!inUse(r.path)) fs.rmSync(path.join(this.dataDir, r.path), { force: true });
      if (r.thumb_path && !inUse(r.thumb_path)) fs.rmSync(path.join(this.dataDir, r.thumb_path), { force: true });
    }
  }

  // ───────── Volger ─────────

  private onAppended(info: { uploadedSeq: number; lastSeq: number }) {
    if (this.db && info.uploadedSeq > 2000 && this.due("ftrim", 60_000) && trim(this.db, info.uploadedSeq - 1000)) this.timers.ftrim = Date.now() - 58_000;
  }

  private requestRestore(reason: string) {
    if (this.restoring) return;
    this.restoring = true;
    console.warn(`⚠️  ${this.self.id}: herstel vanaf opslag nodig (${reason}); herstart…`);
    fs.writeFileSync(path.join(this.dataDir, "restore-pending"), JSON.stringify({ reason, ts: Date.now(), term: this.raft.term }));
    setTimeout(() => process.exit(75), 300);
  }

  private trimLog() {
    const db = this.db!;
    const acks = this.raft.members.filter((m) => m.kind === "data" && m.id !== this.self.id).map((m) => this.raft.peers.get(m.id)?.ackSeq ?? 0);
    const floor = Math.min(this.uploadedSeq, ...acks) - 1000;
    if (floor > 0 && trim(db, floor)) this.timers.trim = Date.now() - 58_000; // er ligt nog meer: zo weer een stukje
  }

  private promoteSyncing() {
    const db = this.db!;
    const last = lastSeq(db);
    for (const n of this.nodes("status = 'syncing'")) {
      const p = this.raft.peers.get(n.id);
      if (!p || Date.now() - p.lastContact > 5000) continue;
      if (n.kind === "data" && p.ackSeq < last - 5) continue;
      db.prepare("UPDATE nodes SET status = 'ready', updated = ? WHERE id = ?").run(Date.now(), n.id);
      this.event("node", `Nieuwe ${role(n.kind)} in ${place(n)} is klaar`);
      this.dnsDirty = true;
      this.manifestDirty = true;
      for (const s of this.stores.filter((x) => x.purpose === "replica")) void s.delete(`bootstrap/${n.id}.enc`).catch((e) => console.error(`startgegevens weghalen (${s.name}):`, (e as Error).message));
    }
  }

  // ───────── Berichten tussen nodes ─────────

  private async onMessage(m: { type: string } & Record<string, unknown>) {
    switch (m.type) {
      case "join": {
        if (!this.raft.isLeader() || !this.db) return { ok: false, leaderId: this.raft.leaderId };
        const n = this.db.prepare("SELECT * FROM nodes WHERE id = ?").get(m.nodeId) as NodeRow | undefined;
        const hash = crypto.createHash("sha256").update(String(m.token)).digest("hex");
        if (!n || !n.join_token_hash || n.join_token_hash.length !== hash.length || !crypto.timingSafeEqual(Buffer.from(n.join_token_hash), Buffer.from(hash))) return { ok: false, error: "onbekende node of token" };
        if (n.status === "provisioning") {
          this.db.prepare("UPDATE nodes SET status = 'syncing', updated = ? WHERE id = ?").run(Date.now(), n.id);
          this.event("node", `${place(n)} is opgestart en haalt de gegevens op`);
        }
        return { ok: true };
      }
      case "deliverMail": {
        if (!this.raft.isLeader()) return { ok: false };
        const { deliverInbound } = await import("../mail/inbound.js");
        await deliverInbound(Buffer.from(String(m.raw), "base64"));
        return { ok: await runtime.waitDurable() };
      }
      case "persistBlobs": {
        if (!this.db || !Array.isArray(m.rels) || m.rels.length > 250 || !Number.isSafeInteger(m.seq)) return { ok: false };
        for (const rel of m.rels) {
          if (typeof rel !== "string" || rel.length > 500 || path.isAbsolute(rel) || rel.includes("..") || !(await this.fetchBlob(rel))) return { ok: false };
        }
        return { ok: lastSeq(this.db) >= Number(m.seq) };
      }
      case "bevestig": {
        // Van een opdracht op deze server zelf (bevestigen.ts). Staat er op die plek iets anders, dan is de wijziging bij een wissel vervallen.
        if (!this.db || !Number.isSafeInteger(m.seq)) return { ok: false };
        if (this.raft.isLeader() && termAt(this.db, Number(m.seq)) !== m.term) return { ok: false, kwijt: true };
        return { ok: await this.waitDurable() };
      }
      case "clusterSummary": {
        if (!this.raft.isLeader() || !this.db) return { leader: false, leaderId: this.raft.leaderId };
        const pol = this.policy();
        const nodes = this.nodes().map((n) => ({
          id: n.id, kind: n.kind, provider: n.provider, region: n.region, country: n.country, size: n.size, status: n.status, ipv4: n.ipv4,
          monthly_cost: n.monthly_cost, isLeader: n.id === this.self.id,
          lastContact: n.id === this.self.id ? Date.now() : this.raft.peers.get(n.id)?.lastContact ?? null,
        }));
        return {
          leader: true, id: this.self.id, term: this.raft.term, domain: this.cfg.domain ?? null, policy: pol, nodes,
          sleeping: this.getSetting("cluster_mode") === "sleeping",
          health: health.previousHealth(), healthCheckedAt: Number(this.getSetting("health_checked_at") ?? 0) || null,
          lastSnapshotAt: this.lastSnapshotAt || null,
          lastDrill: this.db.prepare("SELECT ts, level, message FROM cluster_events WHERE kind = 'drill' ORDER BY ts DESC LIMIT 1").get() ?? null,
          jobs: this.db.prepare("SELECT id, type, status, error, created FROM cluster_jobs ORDER BY created DESC LIMIT 10").all(),
          update: updates.updateSummary(this),
          events: this.db.prepare("SELECT ts, level, kind, message FROM cluster_events WHERE kind != 'job' ORDER BY id DESC LIMIT 30").all(),
        };
      }
      case "nodeInfo":
        return { ...updates.localNodeInfo(), mist: this.fetchQueue.size + (this.gezien ? 0 : 1), kwijt: this.kwijt().length };
      case "kwijt":
        return { lijst: this.kwijt() };
      case "applyUpdate": {
        // Van de leider (berichten zijn versleuteld en ondertekend met de clustersleutel).
        updates.writeUpdateRequest({ id: String(m.id), app: String(m.app), caddy: (m.caddy as string) ?? null, version: String(m.version), saveApp: (m.saveApp as string) ?? null, saveCaddy: (m.saveCaddy as string) ?? null });
        return { ok: true };
      }
      case "adminJob": {
        if (!this.raft.isLeader() || !this.db) return { ok: false, error: "geen leider" };
        if (!this.cfg.masterKey || !verifyAdminProof(this.cfg.masterKey, m.job, m.proof as { ts: number; mac: string })) return { ok: false, error: "niet ondertekend" };
        const job = m.job as { type: JobType; params: Record<string, unknown> };
        if (!["spawn", "move", "remove", "sleep", "drill", "snapshot", "update"].includes(job.type)) return { ok: false, error: "onbekende job" };
        if (job.type === "update") {
          if (updates.openUpdateJob(this)) return { ok: false, error: "er loopt al een update" };
          if (job.params.terug) {
            try { return { ok: true, id: await updates.gaTerug(this, String(job.params.terug), job.params.zonderBackup === true) }; } catch (e) { return { ok: false, error: (e as Error).message }; }
          }
          const rel = (await updates.checkForUpdates(this, { force: true })) ?? updates.latestKnown(this);
          if (!rel) return { ok: false, error: this.getSetting("release_error") || "geen nieuwe versie gevonden" };
          if (!updates.updateAvailable(this)) return { ok: false, error: `alle servers draaien al versie ${rel.version}` };
          if (updates.openUpdateJob(this)) return { ok: true, id: updates.openUpdateJob(this)!.id };
          Object.assign(job.params, { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null });
        }
        if (job.type === "spawn" && !job.params.provider) {
          const p = choosePlacement(this, (job.params.kind as "data" | "witness") ?? "data");
          if (p) Object.assign(job.params, { provider: p.provider, region: p.region, size: p.size, country: p.country, disk: p.disk });
        }
        return { ok: true, id: createJob(this, job.type, job.params) };
      }
      case "adminConfig": {
        // Wijzigingen uit de beheerconsole (opslag, aanbieders, DNS, plaatsing, mailinstellingen).
        if (!this.raft.isLeader() || !this.db) return { ok: false, error: "geen leider" };
        if (!this.cfg.masterKey || !verifyAdminProof(this.cfg.masterKey, m.update, m.proof as { ts: number; mac: string })) return { ok: false, error: "niet ondertekend" };
        const u = m.update as { stores?: unknown; providers?: unknown; dns?: unknown; placement?: unknown; settings?: Record<string, string> };
        const up = this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
        this.db.transaction(() => {
          up.run("admin_config", JSON.stringify({ v: Date.now(), stores: metEigen(this.cfg.stores, u.stores), providers: u.providers, dns: u.dns }));
          if (u.placement) {
            const cur = JSON.parse(this.getSetting("cluster_policy") ?? "{}");
            cur.placement = u.placement;
            up.run("cluster_policy", JSON.stringify(cur));
          }
          // Wie het laatst een budget koos, telt: een ander bedrag in de beheerconsole vervangt dat uit de app.
          if (u.settings?.budget_month !== undefined && u.settings.budget_month !== (this.getSetting("budget_month") ?? "")) this.db!.prepare("DELETE FROM settings WHERE key = 'cost_budget'").run();
          for (const [k, v] of Object.entries(u.settings ?? {})) up.run(k, v);
        })();
        await this.applyAdminConfig();
        this.dnsDirty = true;
        this.event("config", "Instellingen bijgewerkt vanuit de beheerconsole");
        return { ok: true };
      }
      case "setPolicy": {
        if (!this.raft.isLeader() || !this.db) return { ok: false, error: "geen leider" };
        if (!this.cfg.masterKey || !verifyAdminProof(this.cfg.masterKey, m.policy, m.proof as { ts: number; mac: string })) return { ok: false, error: "niet ondertekend" };
        const cur = JSON.parse(this.getSetting("cluster_policy") ?? "{}");
        Object.assign(cur, m.policy);
        this.db.prepare("INSERT INTO settings (key, value) VALUES ('cluster_policy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(cur));
        return { ok: true };
      }
      default:
        throw new Error("Onbekend bericht " + m.type);
    }
  }

  private async joinLoop() {
    for (;;) {
      for (const seed of this.raft.members.filter((s) => s.id !== this.self.id)) {
        try {
          const r = await rpc<{ ok: boolean }>(this.keys.cluster, seed.clusterUrl, { type: "join", nodeId: this.self.id, token: this.cfg.joinToken }, 3000);
          if (r.ok) {
            console.log(`🤝 ${this.self.id} is aangesloten`);
            delete this.cfg.joinToken;
            writeClusterConfig(this.cfgFile, this.cfg);
            return;
          }
        } catch { /* volgende */ }
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
  }

  // ───────── Secundaire MX ─────────

  private spoolDir() {
    const d = path.join(this.dataDir, "spool");
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  async spool(raw: Buffer): Promise<boolean> {
    const name = crypto.createHash("sha256").update(raw).digest("hex") + ".eml";
    const f = path.join(this.spoolDir(), name);
    fs.writeFileSync(f + ".tmp", raw);
    const fd = fs.openSync(f + ".tmp", "r");
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(f + ".tmp", f);
    const leader = this.raft.leader();
    if (!leader || leader.kind !== "data") return false;
    try {
      const r = await rpc<{ ok: boolean }>(this.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, 15_000);
      if (r.ok) fs.rmSync(f, { force: true });
      return r.ok;
    } catch { return false; }
  }

  private async flushSpool() {
    const dir = this.spoolDir();
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".eml")).slice(0, 20);
    if (!files.length) return;
    for (const f of files) {
      const raw = fs.readFileSync(path.join(dir, f));
      if (this.raft.isLeader()) {
        const { deliverInbound } = await import("../mail/inbound.js");
        await deliverInbound(raw);
        if (!(await runtime.waitDurable())) return;
      } else {
        const leader = this.raft.leader();
        if (!leader || leader.kind !== "data") return;
        const r = await rpc<{ ok: boolean }>(this.keys.cluster, leader.clusterUrl, { type: "deliverMail", raw: raw.toString("base64") }, 15_000);
        if (!r.ok) return;
      }
      fs.rmSync(path.join(dir, f));
    }
  }

  // ───────── DNS, manifest, opruimen ─────────

  /** De adressen die in de DNS horen: wie al een tijdje niets laat horen, gaat eruit en komt vanzelf terug. */
  dnsAdressen() {
    const data = this.nodes("status = 'ready' AND kind = 'data'");
    return this.ips(bereikbaar(data, this.self.id, this.raft.status().leaderSince ?? null, (id) => this.raft.peers.get(id)?.lastContact));
  }

  private ips(ready = this.nodes("status = 'ready' AND kind = 'data'")) {
    return {
      ips4: [...new Set(ready.map((n) => n.ipv4).filter((x): x is string => !!x))].sort(),
      ips6: [...new Set(ready.map((n) => n.ipv6).filter((x): x is string => !!x))].sort(),
    };
  }

  /** Publiceert alle verwachte records (A/AAAA, MX, SPF, DKIM, DMARC) bij elke DNS-aanbieder. */
  async syncDns() {
    if (!this.cfg.dns.length || !domain()) { this.dnsDirty = false; return; }
    const ips = this.dnsAdressen();
    if (!ips.ips4.length) return;
    this.dnsStand = JSON.stringify(ips);
    let ok = true;
    for (const conf of this.cfg.dns) {
      const d = makeDns(conf);
      try {
        for (const rec of conf.alleenAdressen ? adresRegels(ips, conf.naam) : health.expectedRecords(ips)) {
          const r = await health.mergeApexTxt(rec);
          await d.setRecords(r.sub, r.type, r.values, r.ttl);
        }
      } catch (e) {
        ok = false;
        this.event("dns", `DNS bij ${d.name} bijwerken mislukt: ${(e as Error).message}`, "warn");
      }
    }
    if (ok) {
      if (this.dnsDirty) this.event("dns", `DNS bijgewerkt: ${ips.ips4.join(", ")}`);
      this.dnsDirty = false;
    }
    this.dnsNa = ok ? 0 : Date.now() + 60_000;
  }

  // ───────── Gezondheid ─────────

  healthInfo(): health.ClusterInfo {
    const pol = this.policy();
    const db = this.db!;
    const ready = this.nodes("status = 'ready'");
    const last = lastSeq(db);
    const drill = db.prepare("SELECT ts, level, message FROM cluster_events WHERE kind = 'drill' ORDER BY ts DESC LIMIT 1").get() as { ts: number; level: string; message: string } | undefined;
    const peers = this.raft.peers;
    return {
      ...(this.cfg.dns.length ? this.dnsAdressen() : this.ips()),
      dnsAutomatic: this.cfg.dns.length > 0,
      dnsMail: this.cfg.dns.some((d) => !d.alleenAdressen),
      ptrAutomatic: ready.some((n) => n.provider !== "manual" && !!this.cfg.providers[n.provider] && !!this.provider(n.provider).setPtr),
      snapshotAgeH: this.lastSnapshotAt ? (Date.now() - this.lastSnapshotAt) / 3600e3 : null,
      snapshotEveryH: pol.snapshotEveryHours,
      stores: this.stores.map((s) => ({ name: s.name, country: s.config.country, purpose: s.purpose, lag: this.storeProgress.has(s.name) ? Math.max(0, last - this.storeProgress.get(s.name)!) : null })),
      lastDrill: drill ? { ts: drill.ts, ok: drill.level === "info", message: drill.message } : null,
      recovery: this.recoveryInfo(),
      drillEveryDays: pol.drillEveryDays,
      eenBackup: voorkeur(this)?.kopie === 0,
      dataReady: ready.filter((n) => n.kind === "data").length,
      witnessReady: ready.filter((n) => n.kind === "witness").length,
      wantData: pol.minDataNodes,
      wantWitness: pol.witnesses,
      autoHeal: pol.autoHeal,
      update: (() => { const u = updates.updateSummary(this); return { current: u.current, window: u.window, komt: u.komt, available: u.available, mode: u.mode, rustig: u.rustig, failed: u.failed?.version ? u.failed : null, running: !!u.running, proef: u.running?.proef ?? null, naar: u.running?.version ?? null, terug: !!u.running?.terug, teruggegaan: u.teruggegaan, checkError: u.checkError }; })(),
      unreachable: ready.filter((n) => n.id !== this.self.id && Date.now() - (peers.get(n.id)?.lastContact ?? 0) > 30_000 && Date.now() - (this.raft.status().leaderSince ?? 0) > 30_000).map((n) => n.id),
      schijven: ready.filter((n) => n.id !== this.self.id).flatMap((n) => { const r = updates.nodeInfos(this)[n.id]?.ruimte; return r ? [{ id: n.id, naam: place(n), ...r }] : []; }),
      costs: this.costs ? kostenControles(overzicht(this.costs)) : [],
      firewall: (() => { const f = firewalls(this); return protectable(this).map((n) => f[n.id]?.state ?? null); })(),
    };
  }

  /**
   * Kosten bijwerken: een schatting (servers × maandprijs, bytes in elke bucket × de lijstprijs, zie costs.ts), plus wat de
   * aanbieder zelf als verbruik en tegoed opgeeft als hij dat laat zien. src/kosten.ts maakt er budgetten en meldingen van.
   */
  async refreshCosts(vers = false) {
    let prices: Record<string, number> = {};
    try { prices = JSON.parse(this.getSetting("cost_servers") || "{}"); } catch { /* geen prijzen */ }
    const nodes = this.nodes("status IN ('provisioning','syncing','ready')").filter((n) => n.provider !== "manual");
    // Prijzen die de console niet kende: bij de aanbieder zelf vragen, hooguit eens per dag.
    for (const n of nodes) {
      const key = `${n.provider}/${n.region ?? ""}`, fields = this.cfg.providers[n.provider], a = getAdapter(n.provider);
      if (serverPrice(prices, n) !== null || !n.region || !fields || !a?.servers) continue;
      let p = this.livePrices.get(key);
      if (!p || Date.now() - p.at > 864e5) {
        const sizes = await a.servers.fetchSizes(fields as Record<string, string>, n.region).catch(() => null);
        p = { at: sizes ? Date.now() : Date.now() - 864e5 + 3600e3, prices: sizes ? Object.fromEntries(sizes.filter((s) => s.monthly !== null).map((s) => [`${key}/${s.size}`, s.monthly!])) : p?.prices ?? {} };
        this.livePrices.set(key, p);
      }
      prices = { ...p.prices, ...prices };
    }
    const servers = nodes.map((n) => ({ provider: n.provider, monthly: serverPrice(prices, n) }));
    const ids = adapters().filter((a) => a.storage).map((a) => a.id);
    const stores = [];
    for (const s of this.stores) {
      let m = this.storeBytes.get(s.name);
      if (!m || Date.now() - m.at > 6 * 3600e3) {
        const l = await s.list("").catch(() => null);
        const bytes = l ? l.reduce((a, o) => a + o.size, 0) : m?.bytes ?? null, kosten = l ? telOp(s.config, l, this.gewonePrijs(s.name)).kosten : null, archief = l ? l.some((o) => laagVan(o.klasse) === "archief") : m?.archief ?? false;
        m = { at: Date.now(), bytes, prijs: l ? (kosten !== null && bytes ? (kosten / bytes) * 1e9 : null) : m?.prijs ?? null, archief };
        this.storeBytes.set(s.name, m);
      }
      const provider = storeOfferId(s.name, ids), offer = provider ? getAdapter(provider)?.storage : undefined;
      stores.push({ name: s.name, provider, bytes: m.bytes, pricePerGbMonth: s.config?.eigen ? 0 : m.prijs ?? offer?.pricePerGbMonth ?? null, step: offer?.priceStep ?? null, archief: m.archief });
    }
    this.opslagMaten = stores;
    const e = estimate(servers, stores, (id) => getAdapter(id)?.name ?? id);
    const now = Date.now(), maand = new Date(now).toISOString().slice(0, 7);
    const providers = await Promise.all(e.providers.map(async (p) => ({ ...p, ...(await this.accountCosts(p.id, maand, vers ? 60e3 : 3600e3)) })));
    this.costs = { providers, total: e.total, complete: e.complete, sleeping: this.getSetting("cluster_mode") === "sleeping", at: now };
    return this.costs;
  }

  /** Verbruik en tegoed bij een aanbieder, uit de cache zolang dat jonger is dan `maxAge`. Lukt het even niet, dan de vorige. */
  private async accountCosts(id: string, maand: string, maxAge: number): Promise<AccountCosts> {
    const lees = getAdapter(id)?.servers?.account, fields = this.cfg.providers[id];
    if (!lees || !fields) return { spent: null, balance: null };
    const key = `${id}/${maand}`, oud = this.accounts.get(key);
    if (oud && Date.now() - oud.at < maxAge) return oud.costs;
    const nu = await lees(fields as Record<string, string>, maand).catch(() => null);
    const costs = { spent: nu?.spent ?? oud?.costs.spent ?? null, balance: nu?.balance ?? oud?.costs.balance ?? null };
    this.accounts.set(key, { at: Date.now(), costs });
    return costs;
  }

  /** Voor het scherm Kosten: de laatste stand, of nu opnieuw (hooguit eens per minuut). */
  async kostenStand(vers: boolean): Promise<Stand | null> {
    if (!this.costs || (vers && Date.now() - this.costs.at > 60e3)) {
      this.costsBusy ??= this.refreshCosts(vers).finally(() => { this.costsBusy = null; });
      await this.costsBusy.catch((e) => console.error("kosten:", (e as Error).message));
    }
    return this.costs;
  }

  /** Wat er in een afgelopen maand echt verbruikt is, bij alle aanbieders die dat laten zien. */
  async kostenVerbruik(maand: string): Promise<number | null> {
    const spent = (await Promise.all(Object.keys(this.cfg.providers).map((id) => this.accountCosts(id, maand, 0)))).map((x) => x.spent).filter((x) => x !== null);
    return spent.length ? spent.reduce((a, b) => a + b, 0) : null;
  }

  async healthFix(action: string) {
    switch (action) {
      case "dkim:generate":
        health.generateDkim();
        this.dnsDirty = true;
        await this.syncDns();
        return "DKIM-sleutel gemaakt en gepubliceerd";
      case "dns:publish":
        this.dnsDirty = true;
        await this.syncDns();
        return this.dnsDirty ? "Niet alle records konden worden bijgewerkt" : "DNS-records bijgewerkt";
      case "ptr:set": {
        let n = 0;
        for (const node of this.nodes("status = 'ready' AND kind = 'data'")) {
          if (node.provider === "manual" || !node.server_id) continue;
          const p = this.provider(node.provider);
          if (p.setPtr) { await p.setPtr({ serverId: node.server_id, ipv4: node.ipv4 ?? undefined, ipv6: node.ipv6 ?? undefined }, `mail.${domain()}`); n++; }
        }
        return `Reverse DNS ingesteld voor ${n} server(s)`;
      }
      case "update:run": {
        const rel = updates.updateAvailable(this);
        if (!rel) return "Alle servers zijn al bijgewerkt";
        if (!updates.openUpdateJob(this)) { this.setSettingRaw("update_failed", ""); createJob(this, "update", { version: rel.version, image: rel.image, caddyImage: rel.caddyImage ?? null }); }
        return `Je servers worden bijgewerkt naar versie ${rel.version}`;
      }
      case "drill:run": createJob(this, "drill", {}); return "Brandoefening gestart";
      case "snapshot:run": createJob(this, "snapshot", {}); return "Back-up gestart";
      default: throw new Error("Onbekende reparatie");
    }
  }

  /** Elk kwartier op de leider: controleren, veilige dingen zelf repareren, melden bij veranderingen. */
  async healthRound() {
    await this.refreshCosts().then((stand) => kostenRonde(stand)).catch((e) => console.error("kosten:", (e as Error).message));
    let checks = await health.runChecks(this.healthInfo());
    const auto: string[] = [];
    const info = this.healthInfo();
    if (info.dnsAutomatic) {
      if (info.dnsMail && checks.some((c) => c.id === "dns.dkim" && c.fix?.action === "dkim:generate")) auto.push("dkim:generate");
      else if (checks.some((c) => c.fix?.action === "dns:publish")) auto.push("dns:publish");
    }
    if (checks.some((c) => c.fix?.action === "ptr:set")) auto.push("ptr:set");
    for (const a of auto) {
      try { this.event("health", `Automatisch hersteld: ${await this.healthFix(a)}`); } catch (e) { this.event("health", `Automatisch herstel ${a} mislukt: ${(e as Error).message}`, "warn"); }
    }
    if (auto.length) checks = await health.runChecks(this.healthInfo());
    const prev = health.previousHealth();
    const { worse, fixed } = health.isMailNoticeDue(prev, checks);
    health.rememberHealth(checks);
    (await import("../meldingen/rondes.js")).meldGezondheid(prev, checks);
    const to = this.getSetting("alert_email");
    if (to && (worse.length || fixed.length) && Object.keys(prev).length) {
      const url = this.cfg.domain ? `https://cloud.${this.cfg.domain}` : null;
      const subject = worse.length ? `Eigen Cloud: ${worse.length} ${worse.length === 1 ? "ding vraagt" : "dingen vragen"} aandacht` : "Eigen Cloud: alles weer in orde";
      try {
        const { sendNotice } = await import("../mail/send.js");
        await sendNotice(to, subject, health.noticeText(worse, fixed, url));
        this.event("notice", `Melding gestuurd naar ${to}: ${subject}`);
      } catch (e) {
        this.event("notice", `Melding sturen mislukt: ${(e as Error).message}`, "warn");
      }
    }
    await this.reportToDienst(checks).catch((e) => console.error("dienst-melding:", (e as Error).message));
    if (this.due("gebruikscijfers", 6 * 3600e3)) await this.stuurCijfers().catch((e) => console.error("gebruikscijfers:", (e as Error).message));
    return checks;
  }

  /** Welke functies gebruikt worden, van wie dat zelf aanzette: één optelling per afgelopen maand (src/cijfers). */
  private async stuurCijfers() {
    const r = this.dienst(), { verstuurVerslag } = await import("../cijfers/index.js");
    await verstuurVerslag(r && (async (v) => {
      const res = await request(`${r.url.replace(/\/$/, "")}/v1/orders/${r.orderId}/gebruik`, { method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(v), headersTimeout: 15_000, bodyTimeout: 15_000 });
      await res.body.dump(); return res.statusCode;
    }));
  }
  /** Bij welke aanbieder deze cloud hoort, en met welke toegang. */
  private dienst(): { url: string; orderId: string; token: string } | null {
    const raw = this.getSetting("dienst_report");
    if (!raw) return null;
    let r: { url: string; orderId: string; token: string };
    try { r = JSON.parse(raw); } catch { return null; }
    return /^https?:\/\//.test(r.url ?? "") && /^[A-Za-z0-9_-]{4,64}$/.test(r.orderId ?? "") && /^[0-9a-f]{64}$/i.test(r.token ?? "") ? r : null;
  }

  /**
   * Abonnement bij een aanbieder: technische gezondheid melden (versie, problemen, opslaggebruik, aantal gebruikers,
   * servers). Nooit inhoud. De aanbieder ziet zo een storing, en zijn klant krijgt er een bericht over.
   */
  async reportToDienst(checks: health.Check[]) {
    const regels = await import("../beleid/dienst.js"), r = this.dienst();
    if (!r) { if (!this.getSetting("dienst_report")) regels.wisRegels(); return; }
    const { countUsers, storageUsage } = await import("../users.js");
    let storageUsedBytes = 0;
    for (const u of storageUsage().values()) storageUsedBytes += u.total;
    const bad = checks.filter((c) => c.status === "fail");
    const body = {
      version: VERSION(), healthy: bad.length === 0, problems: bad.map((c) => c.title).slice(0, 20), storageUsedBytes, users: countUsers(),
      nodes: this.nodes().map((n) => ({ id: n.id, region: n.region, status: n.status })),
      recovery: this.recoveryInfo(), kent: regels.kent(),
    };
    const res = await request(`${r.url.replace(/\/$/, "")}/v1/orders/${r.orderId}/health`, {
      method: "POST", headers: { "content-type": "application/json", authorization: `Token ${r.token}` }, body: JSON.stringify(body), headersTimeout: 15_000, bodyTimeout: 15_000,
    });
    const antwoord = await res.body.json().catch(() => null);
    if (res.statusCode >= 300) throw new Error(`aanbieder antwoordt ${res.statusCode}`);
    regels.pasToe(antwoord);
  }

  manifest(state: "awake" | "asleep" = "awake", topology?: unknown[]) {
    const active = this.nodes("status IN ('provisioning','syncing','ready')");
    const lastDrill = this.db!.prepare("SELECT ts, message FROM cluster_events WHERE kind = 'drill' ORDER BY ts DESC LIMIT 1").get();
    return {
      cluster: this.cfg.cluster, state, term: this.raft.term, lastSeq: lastSeq(this.db!), updated: Date.now(), leader: this.self.id,
      nodes: active.map((n) => ({ id: n.id, kind: n.kind, provider: n.provider, region: n.region, country: n.country, ipv4: n.ipv4, clusterUrl: n.cluster_url, status: n.status })),
      topology: topology ?? active.filter((n) => n.provider !== "manual").map((n) => ({ kind: n.kind, provider: n.provider, region: n.region, size: n.size })),
      lastDrill,
    };
  }

  async writeManifest(state: "awake" | "asleep" = "awake", topology?: unknown[]) {
    const body = sealJson(this.keys.manifest!, this.manifest(state, topology), "manifest");
    let ok = 0;
    // De extra back-up bewaart elke versie: zonder nieuws daar hooguit eens per uur schrijven.
    const all = this.manifestDirty || state === "asleep" || this.due("manifestBackup", 3600e3);
    for (const s of this.stores) if (all || s.purpose !== "backup") await s.put("manifest.enc", body).then(() => ok++, () => {});
    if (ok) this.manifestDirty = false;
    return ok;
  }

  private async cleanupZombies() {
    const known = perServer(this.nodes("1=1"));
    // Ook op naam: schrijft een aanbieder het nummer van een server een keer anders, dan is hij nog steeds van ons.
    const levend = new Set(this.nodes("1=1").filter((n) => !dood(n)).map((n) => n.id));
    for (const name of Object.keys(this.cfg.providers)) {
      try {
        const p = this.provider(name);
        for (const s of await p.list(this.cfg.cluster)) {
          const n = known.get(s.serverId);
          if ((n && !dood(n)) || levend.has(s.nodeId)) continue;
          const age = n ? Date.now() - n.updated : Infinity;
          const pendingRow = this.db!.prepare("SELECT updated FROM nodes WHERE id = ? AND status = 'provisioning'").get(s.nodeId) as { updated: number } | undefined;
          if (pendingRow && Date.now() - pendingRow.updated < 30 * 60_000) continue;
          if (age < 10 * 60_000) continue;
          await p.destroy(s.serverId);
          this.event("cleanup", `Vergeten server ${s.serverId} bij ${name} verwijderd (kosten)`, "warn");
        }
      } catch (e) {
        this.event("cleanup", `Opruimen bij ${name} mislukt: ${(e as Error).message}`, "warn");
      }
    }
  }

  /** Configuratie voor een nieuwe node (wordt versleuteld in de opslag gezet). */
  nodeConfig(node: { id: string; kind: "data" | "witness"; provider: string; clusterUrl: string; apiUrl?: string; ipv4?: string; ipv6?: string }, joinToken: string): ClusterConfig {
    const base: ClusterConfig = {
      ...this.cfg,
      nodeId: node.id,
      kind: node.kind,
      advertise: { clusterUrl: node.clusterUrl, apiUrl: node.apiUrl, ipv4: node.ipv4, ipv6: node.ipv6 },
      seeds: this.raft.members,
      bootstrapLeader: false,
      joinToken,
    };
    delete base.bootstrapTerm;
    if (node.kind === "witness") {
      return { ...base, masterKey: undefined, clusterKey: this.keys.cluster.toString("hex"), stores: [], providers: {}, dns: [], appEnv: {} };
    }
    return base;
  }

  bootstrapKey(token: string) {
    return deriveKey(Buffer.from(token, "hex"), "bootstrap");
  }
}
