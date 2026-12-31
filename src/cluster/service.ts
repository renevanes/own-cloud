import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import type Database from "better-sqlite3";
import { EncryptStream, deriveKey, sealJson } from "./crypto.js";
import {
  applyEntries, blobRefs, ensureSequence, firstSeq, installReplication, lastSeq, lastSeqTerm,
  setLease, setTerm, termAt, trim, type Entry,
} from "./changelog.js";
import { keysFor, timings, writeClusterConfig, type ClusterConfig, type Keys, type Member, type Policy } from "./config.js";
import { BestandEerst } from "./bestandeerst.js";
import { haalIn } from "./inhalen.js";
import { Zoektocht, telling } from "./kwijt.js";
import { keuzes, schemaVoor } from "./backupkeuzes.js";
import { langslotRonde } from "./langslot.js";
import { losRonde, teWissen, weggooikeuze } from "./lossebackups.js";
import { snapshotNodig, listAlle, prune, storedUpTo } from "./backup.js";
import { hoeVer } from "./hoever.js";
import { INBRAAK, sluitAf } from "../nainbraak/start.js";
import { bronnen, herkomstRonde, nogOver } from "./herkomst.js";
import { makeStore, type ObjectStore, type StoreConfig } from "./stores.js";
import { RaftNode, type DataLog } from "./raft.js";
import { bewijsKop, getBewezen, kopBewezen, lidKop, rpc, sealMsg, verifyGet } from "./transport.js"; import { magZonder, Ouderen } from "./bewezen.js";
import { Getuigeslot, magLid, sleutelRonde, sleutelVoorNieuwe, vanAnder, type Binnen } from "./getuigesleutel.js";
import { makeProvider, type Provider } from "./providers.js";
import { caddyfile } from "./cloudinit.js";
import { geremd, volg } from "../druk.js";
import { schijfVol } from "../schijfruimte.js";
import { runtime } from "./runtime.js";
import { eigenRonde } from "./eigenserver.js";
import { beheerNu, beheerRonde } from "./beheerkopie.js";
import { afdruk, standVan, type Beheer } from "./beheerstand.js";
import { metEigen, opslagRonde, uitDeApp } from "./eigenopslag.js";
import { stilRonde } from "./stil.js";
import { schijfRonde } from "./schijfwacht.js";
import { opslagplekken, ruimtes, standen } from "./schijfstand.js";
import { schijfstand } from "../opslag/stand.js";
import { ruimExtraOp } from "./extraserver.js";
import { terugRonde } from "./terug.js";
import { ingreepRonde } from "../onderhoud/ingreep.js";
import { Doorloop } from "./doorloop.js";
import { antwoord as logboekVoor, startDelen } from "../centraallog/delen.js"; import { TAAKSOORTEN } from "../centraallog/soorten.js"; import { alleenHier, noteer } from "../centraallog/vang.js";
import { telBereik, telefoonLeden, TELT_MS } from "./telefoon/leden.js";
import { Lijnen } from "./telefoon/lijn.js";
import { plekNaam } from "../zekerheid/opslagplek.js"; import { opslagLeden, opslagstand, proefGevraagd, stembronnen } from "./opslagstem/leden.js"; import { Opslagstemmen, samen } from "./opslagstem/stemmen.js";
import { vastRonde } from "./vastwacht.js";
import { testHier } from "./backuptestreserve.js";
import { gelijkRonde, sleutelsHier, type Vraag as Sleutelvraag } from "./sleutelherstel.js";
import { runJobs, autoHeal, createJob, choosePlacement, type JobType } from "./jobs.js";
import { backupRonde } from "./backupronde.js";
import { programmaRonde } from "./programmaronde.js";
import { overstapRonde } from "./oefening/overstap.js";
import { oefenRonde } from "./oefening/regie.js";
import { laatsteTest, laatsteTestKort, laatstGelukt } from "./testuitslag.js";
import { verifyAdminProof } from "./admin.js";
import { isNotLeader } from "./fence.js";
import * as health from "../health.js";
import { place, role } from "./places.js";
import { gmailHooks, tickGmail } from "../gmail/sync.js";
import { tickKopie } from "../mail/kopie.js";
import { onleesbaar } from "../mail/lezen.js";
import { haalMailTerug } from "../mail/terughalen.js";
import { VERSION } from "../version.js";
import * as updates from "./updates.js";
import { pollMailPorts } from "./mailports.js";
import { firewallRound } from "./firewall.js";
import { storeOfferId } from "./costs.js";
import { pakUit, staatHier } from "../ingepakt.js";
import type { Stand } from "../kosten.js";
import { adapters, getAdapter } from "./adapters.js";
import { EIGEN_INST, pasToe } from "./aanbiedereigen.js";
import { onderdelenRonde } from "./onderdelen/ronde.js";
import { begin, magLeiden } from "./opvolging.js";
import { bewaardeServers, onthoudOude, oudeRonde } from "./oudeservers.js";
import { prijsRonde } from "./prijzen.js";
import { vanzelfRonde } from "../opslag/vanzelfronde.js";
import { vraagRonde } from "../opslag/ruimtevraag.js";
import { ruimteHier } from "./ruimtestand.js";
import { Teruggehaald } from "./teruggehaald.js";
import { groeiRonde } from "./groeivoorstel.js";
import { krimpRonde } from "./krimpvoorstel.js";
import { profielRonde } from "./profiel.js";
import { schijfNu } from "./schijfnodig.js";
import { toetsRonde } from "./toets/ronde.js";
import { verbruikRonde } from "./verbruik.js";
import { meterstand } from "./verkeermeter.js";
import { verkeerRonde, volgAlles } from "./verkeerstand.js";
import { regioPrijs } from "./klassen.js";
import { aanbieder, opslagPrijs } from "./lagen.js";
import { Elders, type VerdeelStand } from "./verdelen.js";
import { door } from "../stroom.js";
import { wisStart } from "./startopslag.js";
import { totWaar } from "./snoeien.js";
import * as kosten from "./service/kosten.js";
import * as gezondheid from "./service/gezondheid.js";
import * as bestanden from "./service/bestanden.js";
import { EersteKopie, eenVan } from "./service/eerstekopie.js";
import * as opslag from "./service/opslag.js"; import { waaromNiet, type OpslagFout } from "./opslagfout.js";
import * as dns from "./service/dns.js"; import { mailnamen } from "../mailprogramma/namen.js"; import { kijkHier } from "../mailklaar/hier.js";
import { DnsGezet } from "./dnsgezet.js";
import * as spool from "./service/spool.js";

export interface NodeRow {
  id: string; name: string | null; kind: "data" | "witness"; provider: string; region: string | null; country: string | null; size: string | null;
  server_id: string | null; ipv4: string | null; ipv6: string | null; cluster_url: string | null; api_url: string | null; status: string;
  join_token_hash: string | null; monthly_cost: number | null; created: number; updated: number; last_error: string | null;
}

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
  /** Alleen bij een scheidsrechter: zijn eigen sleutel (getuigesleutel.ts). */
  private slot: Getuigeslot | null;
  stores: ObjectStore[];
  /** De opslag van voor je nieuwe sleutels, alleen om te lezen (herkomst.ts). Leeg zodra alles over is. */
  bronnen: ObjectStore[];
  db?: Database.Database;
  rpcServer?: FastifyInstance;
  self: Member;
  storeProgress = new Map<string, number>();
  uploadedSeq = 0;
  dnsDirty = true;
  private mailnamen: string[] = [];
  /** De adressen die het laatst naar de DNS gingen, en vanaf wanneer het na een fout weer mag. */
  dnsStand = "";
  dnsNa = 0;
  readonly dnsGezet = new DnsGezet();
  manifestDirty = true;
  leaderInit = false;
  timers: Record<string, number> = {};
  private looping = false;
  /** Sinds wanneer de hoofdlus aan deze ronde bezig is; 0 als hij rust. */
  lusSinds = 0;
  /** Een stap die lang duurt of blijft hangen, houdt de rest niet op (doorloop.ts). */
  readonly doorloop = new Doorloop((s, wat) => {
    if (wat === "los") this.event("doorloop", `${s.titel} duurt langer dan normaal. De rest van je cloud gaat gewoon door`);
    else this.event("doorloop", `${s.titel} is klaar, na ${Math.max(1, Math.round((Date.now() - s.sinds) / 60_000))} min`);
  });
  /** De lijnen met telefoons die mee kunnen stemmen (telefoon/lijn.ts). */
  readonly lijnen = new Lijnen(timings);
  /** Je eigen opslag die mee kan stemmen (opslagstem/). */
  readonly opslagstemmen: Opslagstemmen;
  fetchQueue = new Set<string>();
  zoektocht = new Zoektocht();
  /** Bestanden die expres niet op deze server staan (verdelen.ts), en hoe alles nu verdeeld is. */
  readonly elders: Elders;
  verdeling: VerdeelStand | null = null;
  /** Wat er terugkwam omdat iemand het opende, en welke eenmalige opdracht hier al klaar is. */
  readonly terug: Teruggehaald;
  opdrachtKlaar = 0;
  verdeelt = false;
  /** Is na de start nagekeken welke bestanden hier nog ontbreken? Zo niet, dan telt deze server nog niet als bij. */
  private gezien = false;
  fetching = new Map<string, Promise<boolean>>();
  private restoring = false;
  private providerCache = new Map<string, Provider>();
  lastSnapshotAt = 0;
  lastSnapshotSeq = 0;
  private healthRunning = false;
  private firewallRunning = false;
  /** Bytes per opslag (voor de kostenschatting), hooguit eens per 6 uur gemeten. */
  storeBytes = new Map<string, { at: number; bytes: number | null; /** Gemiddeld per GB, als er ook goedkopere klassen in gebruik zijn. */ prijs: number | null; archief: boolean; /** Oude versies, eens per dag. bytes null: de sleutel mag het niet zien. */ oud?: { at: number; bytes: number | null; kosten: number | null } }>();
  /** Laatste stand van de kosten (null: nog niet berekend). */
  costs: Stand | null = null;
  /** Per opslag wat erin staat en wat dat kost, van dezelfde meting als `costs`. */
  opslagMaten: { name: string; provider: string | null; bytes: number | null; pricePerGbMonth: number | null; step: { gb: number; price: number } | null; archief: boolean; oud?: { bytes: number; kosten: number | null } | null }[] = [];
  costsBusy: Promise<Stand> | null = null;

  constructor(public cfg: ClusterConfig, private cfgFile: string, readonly dataDir: string) {
    this.keys = keysFor(cfg);
    this.slot = cfg.kind === "witness" ? new Getuigeslot(cfg, cfgFile, this.keys.cluster) : null;
    this.elders = new Elders(dataDir);
    this.terug = new Teruggehaald(dataDir);
    this.eerst = new BestandEerst({
      db: () => this.db, dataDir, veilig: this.safeBlobs, open: () => this.kopie.open(), haast: () => this.kopie.start(),
      losgelaten: () => { if (this.due("losgelaten", 10 * 60_000)) this.event("store", "Een bestand staat na een minuut nog op één server. De rest van je cloud gaat vast door, het bestand volgt.", "warn"); },
    });
    this.stores = cfg.kind === "data" ? cfg.stores.map(makeStore) : [];
    this.bronnen = cfg.kind === "data" ? bronnen(cfg) : [];
    this.opslagstemmen = new Opslagstemmen({
      zelf: cfg.nodeId, sleutel: this.keys.manifest ?? this.keys.cluster, begin: () => this.cfg.opvolging ?? 0, tijden: timings, bronnen: () => stembronnen(this),
      leider: () => (this.raft.isLeader() && this.leaderInit ? { term: this.raft.term, id: this.self.id } : null), telt: (id) => this.raft.telt(id), gevraagd: () => proefGevraagd(this),
      afgekeurd: (_id, naam) => this.event("node", `${plekNaam(this)(naam).naam} doet niet meer wat nodig is om mee te beslissen, en telt daarom niet meer mee`, "warn"),
    });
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
        entriesAfter: (s, max) => this.eerst.wijzigingen(s, max),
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
      leaderExtras: () => ({ uploadedSeq: this.uploadedSeq, opvolging: this.cfg.opvolging }),
      voorOverdracht: async () => { await this.kopie.alles(20_000); },
      ...(this.db ? { telefoons: samen(this.lijnen, this.opslagstemmen) } : {}),
    });

    await this.startRpcServer();
    this.raft.start({ seeds: this.cfg.seeds, bootstrapLeader: this.cfg.bootstrapLeader, bootstrapTerm: this.cfg.bootstrapTerm });
    this.wireRuntime();
    if (this.db) this.opslagstemmen.start();
    setInterval(() => void this.loop(), 1000);
    volgAlles(this);
    setInterval(() => volgAlles(this), 60_000);
    if (this.db) startDelen({ self: this.self, members: () => this.raft.servers, vraag: (m, bericht) => rpc(this.keys.cluster, m.clusterUrl, bericht, 8000, m) });
    if (this.db) setInterval(() => this.brengWeg(), 1000);
    if (this.db) setInterval(() => void vastRonde(this), 30_000);
    if (this.cfg.joinToken) void this.joinLoop();
    if (this.db) setTimeout(() => void bestanden.scanMissingBlobs(this).catch((e) => console.error("bestanden:", (e as Error).message)).finally(() => { this.gezien = true; }), 2000);
  }

  /**
   * De webserver kent de andere dataservers, zodat elke server zijn eigen certificaat kan ophalen (zie `caddyfile`). Hij
   * herlaadt vanzelf als het bestand verandert. Wie er even niet is, blijft staan: dat is precies wanneer je dit nodig hebt.
   */
  private schrijfCaddy() {
    const andere = (this.raft?.members ?? this.cfg.seeds).filter((m) => m.kind === "data" && m.id !== this.self.id)
      .map((m) => /^https?:\/\/(\d+(?:\.\d+){3})(?::\d+)?$/.exec(m.apiUrl ?? "")?.[1]).filter((ip): ip is string => !!ip).sort();
    try { if (this.db) this.mailnamen = mailnamen(); } catch { /* database even dicht: wat het was */ }
    const nieuw = caddyfile(this.cfg, andere, this.mailnamen), bestand = path.join(this.dataDir, "Caddyfile");
    if (!nieuw || (fs.existsSync(bestand) && fs.readFileSync(bestand, "utf8") === nieuw)) return;
    fs.writeFileSync(bestand, nieuw, { mode: 0o600 });
  }

  /** Een andere dataserver de hoofdcloud maken. Die neemt pas over als hij alles heeft; tot dan verandert er niets. */
  maakHoofd(nodeId: string) {
    const n = this.nodes("status = 'ready' AND kind = 'data'").find((x) => x.id === nodeId);
    if (!n) throw new Error("Deze server kan nu niet de hoofdcloud worden");
    if (n.id === this.self.id) { this.setSettingRaw(updates.HOOFD, n.id); return { ok: true }; }
    if (this.db!.prepare("SELECT 1 FROM cluster_jobs WHERE status IN ('pending','running') AND type NOT IN ('drill','snapshot')").get()) throw new Error("Je servers zijn nog ergens mee bezig. Probeer het over een paar minuten opnieuw.");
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
    runtime.opgevolgd = () => this.raft.opgevolgd;
    runtime.apiServername = this.cfg.apiServername ?? (this.cfg.domain ? `cloud.${this.cfg.domain}` : undefined);
    runtime.leaderApiUrl = () => {
      if (this.raft.role === "leader") return null;
      return this.raft.leader()?.apiUrl ?? null;
    };
    runtime.waitDurable = async () => this.waitDurable();
    runtime.achterstand = () => this.db ? this.kopie.achterstand() : 0;
    runtime.spool = (raw) => this.spool(raw);
    runtime.sleeping = () => this.getSetting("cluster_mode") === "sleeping";
    runtime.usersBlocked = () => updates.usersBlocked(this);
    runtime.featuresBlocked = () => updates.featuresBlocked(this);
    runtime.featureMissing = (name) => updates.featureMissing(this, name);
    runtime.ruimtes = () => ruimtes(this);
    runtime.schijven = async (vers) => ({ servers: await standen(this, vers), opslag: opslagplekken(this) });
    runtime.nieuwSlot = () => updates.nieuwSlot(this);
    // Stand van de Gmail-koppeling veranderd: MX wel/niet publiceren.
    gmailHooks.changed = () => { this.dnsDirty = true; };
  }

  private async startRpcServer() {
    const app = Fastify({ logger: false, bodyLimit: 64 * 1024 * 1024 });
    app.addContentTypeParser("application/octet-stream", { parseAs: "buffer" }, (_r, body, done) => done(null, body));
    const ouderen = new Ouderen(this.keys.cluster, () => this.raft.servers.filter((m) => m.kind === "data" && m.id !== this.self.id));
    app.post("/cluster/rpc", async (req, reply) => {
      const body = req.body as Buffer; let b: Binnen;
      try { b = this.slot ? this.slot.open(body) : vanAnder(this.keys.cluster, body, req.headers); } catch { return reply.code(401).headers(lidKop(this.slot?.eigen ? this.self.id : undefined)).send("geweigerd"); }
      if (this.keys.master && (b.lid ? !magLid(b) : !magZonder(b.m.type) && !kopBewezen(this.keys.cluster, body, req.headers) && !(await ouderen.er()))) return reply.code(403).send("alleen voor servers met je gegevens");
      try {
        const uit = sealMsg(b.key, (this.slot && b.m.type === "eigenSleutel" ? this.slot.krijg(b.m.sleutel) : await this.raft.handle(b.m)) ?? {});
        return reply.headers({ "content-type": "application/octet-stream", ...bewijsKop(b.key, uit) }).send(uit);
      } catch (e) {
        return reply.code(500).send((e as Error).message);
      }
    });
    app.get<{ Querystring: { p: string; t: string } }>("/cluster/blob", async (req, reply) => {
      const p = req.query.p;
      if (!this.keys.blobs || !verifyGet(this.keys.cluster, p, req.query.t) || p.includes("..")) return reply.code(401).send();
      if (!getBewezen(this.keys.cluster, p, req.query.t) && !(await ouderen.er())) return reply.code(403).send();
      const abs = path.join(this.dataDir, p);
      if (!(await pakUit(abs))) return reply.code(404).send();
      reply.header("content-type", "application/octet-stream");
      return reply.send(door(fs.createReadStream(abs), new EncryptStream(this.keys.blobs)));
    });
    if (this.cfg.oefening?.rol === "reserve") (await import("./oefening/server.js")).getuigeLijn(app);
    app.get("/cluster/health", async () => ({ ok: true, id: this.self.id, role: this.raft?.role, version: VERSION() }));
    await app.listen({ port: Number(process.env.CLUSTER_PORT ?? this.cfg.clusterPort), host: "0.0.0.0" });
    this.rpcServer = app;
  }

  /** Acknowledgement covers the captured database sequence and every referenced pending blob. */
  async waitDurable(timeoutMs = 5000): Promise<boolean> {
    if (!this.db) return true;
    if (!this.raft.isLeader()) return false;
    // Een kastje thuis staat op zichzelf. De back-up volgt binnen een paar tellen als de schijf eraan zit; zit die er even niet aan, dan werkt je cloud gewoon door.
    if (this.cfg.kastje && !this.raft.members.some((m) => m.kind === "data" && m.id !== this.self.id)) return true;
    const seq = lastSeq(this.db);
    this.eerst.isAf(); // hier is deze wijziging af: komt er zo meteen een bij die op een bestand wacht, dan houdt die deze niet op
    const pending = (this.db.prepare("SELECT rel FROM blob_queue").all() as { rel: string }[]).map((x) => x.rel);
    let waarom = "duurde te lang";
    const tot = Date.now() + timeoutMs;
    const persist = async () => {
      // Eerst de bestanden: zolang die alleen hier staan, gaat wat ernaar verwijst de deur niet uit (bestandeerst.ts).
      let uit: "ok" | "weg" | "nergens" = "ok";
      const rij = pending.filter((rel) => !this.safeBlobs.has(rel));
      await Promise.all(Array.from({ length: Math.min(8, rij.length) }, async () => {
        for (let rel = rij.shift(); rel && uit === "ok"; rel = rij.shift()) { const r = await this.kopie.breng(rel); if (r !== "ok") uit = r; }
      }));
      if ((uit as string) !== "ok") { waarom = (uit as string) === "weg" ? "een wachtend bestand staat niet op de schijf" : "een bestand kon nergens naartoe"; return false; }
      const reserve = this.raft.members.some((m) => m.kind === "data" && m.id !== this.self.id);
      const bijReserve = reserve ? this.raft.waitDurable(seq, timeoutMs) : Promise.resolve(false);
      if (reserve && await Promise.race([bijReserve, new Promise<boolean>((r) => setTimeout(() => r(false), Math.min(timeoutMs, 750)))])) return true;
      // Eén veilige kopie is genoeg voor de bevestiging; de andere opslag volgt in de hoofdlus. Is de reserve intussen toch eerder bij, dan is dat ook goed.
      let klaar = false;
      const bijOpslag = async () => {
        await this.uploadSegments(seq, () => !klaar && Date.now() < tot && this.raft.isLeader());
        const store = this.stores.find((s) => (this.storeProgress.get(s.name) ?? 0) >= seq);
        if (!store) { waarom = "geen reserve en geen opslag is bij"; return false; }
        if (!(await this.heeftSnapshot(store))) await this.snapshot([store]);
        return (this.storeProgress.get(store.name) ?? 0) >= seq && this.raft.isLeader();
      };
      try { return await eenVan([bijReserve, bijOpslag()]); } finally { klaar = true; }
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const ok = await Promise.race([persist(), new Promise<boolean>((resolve) => { timer = setTimeout(() => resolve(false), timeoutMs); })]);
      // Alleen de oorzaak, nooit wat er gewijzigd werd: zonder dit is achteraf niet te zien waarom iemand het opnieuw moest proberen.
      if (!ok || !this.raft.isLeader()) console.warn(`[bevestigen] nog niet bevestigd: ${ok ? "niet meer de leider" : waarom} (wijziging ${seq}, de beste kopie loopt ${this.kopieAchter(seq)} achter, ${pending.length} bestanden wachten)`);
      return ok && this.raft.isLeader();
    } finally { if (timer) clearTimeout(timer); }
  }

  /** Hoeveel wijzigingen de reserve of opslag die het verst is nog mist. */
  private kopieAchter(seq: number) {
    const reserves = this.raft.members.filter((m) => m.kind === "data" && m.id !== this.self.id).map((m) => this.raft.peers?.get(m.id)?.ackSeq ?? 0);
    return Math.max(0, seq - Math.max(0, ...reserves, ...this.stores.map((s) => this.storeProgress.get(s.name) ?? 0)));
  }

  /** Opslag waarvan we weten dat er een volledige back-up staat. Eén keer kijken is genoeg: bij elke schrijfactie de hele lijst lezen duurt te lang. */
  metSnapshot = new Set<string>();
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
    const uren = keuzes(this).uren; // hoe vaak een volledige back-up, als de eigenaar dat bij Back-ups zelf koos
    return { ...this.cfg.policy, ...(override ? JSON.parse(override) : {}), ...(uren ? { snapshotEveryHours: uren } : {}) };
  }

  /** Standaard zonder opgeheven servers en mislukte pogingen: die zijn bij de aanbieder al weg. */
  nodes(where = "status NOT IN ('removed','failed')"): NodeRow[] {
    return this.db!.prepare(`SELECT * FROM nodes WHERE ${where} ORDER BY created`).all() as NodeRow[];
  }

  private registryMembers(): Member[] {
    // Tot de leider zijn register heeft bijgewerkt (bijv. na wekken staan oude nodes er nog in) blijft het lidmaatschap ongewijzigd.
    if (!this.db || !this.leaderInit) return this.db ? [...this.raft.servers, ...this.buitenleden()] : this.raft.members;
    const rows = this.nodes("status IN ('syncing', 'ready')");
    const members: Member[] = rows
      .filter((r) => r.cluster_url)
      .map((r) => ({ id: r.id, kind: r.kind, clusterUrl: r.cluster_url!, apiUrl: r.api_url ?? undefined, voter: r.status === "ready" }));
    return [...members.sort((a, b) => a.id.localeCompare(b.id)), ...this.buitenleden()];
  }
  /** Wie mee kan stemmen zonder server te zijn: telefoons en je eigen opslag. */
  private buitenleden(): Member[] { return [...telefoonLeden(this), ...opslagLeden(this)]; }

  event(kind: string, message: string, level: "info" | "warn" | "error" = "info", data?: unknown) {
    alleenHier(() => console.log(`[${level}] ${kind}: ${message}`));
    if (this.db && this.raft?.isLeader()) try {
      this.db.prepare("INSERT INTO cluster_events (ts, level, kind, message, data) VALUES (?, ?, ?, ?, ?)").run(Date.now(), level, kind, message, data ? JSON.stringify(data) : null);
      return;
    } catch (e) { if (!isNotLeader(e)) throw e; }
    // Wie niet leidt mag niets in de database zetten: dan alleen in het centrale logboek.
    noteer(level, TAAKSOORTEN.has(kind) ? "taak" : "cloud", message);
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

  due(name: string, everyMs: number) {
    const now = Date.now();
    if ((this.timers[name] ?? 0) + everyMs > now) return false;
    this.timers[name] = now;
    return true;
  }

  private async loop() {
    if (this.looping) return;
    this.looping = true; this.lusSinds = Date.now();
    try {
      if (this.db) {
        if (this.due("adminCfg", 5000)) await this.doorloop.stap("config", "Instellingen overnemen", () => this.applyAdminConfig()).catch((e) => console.error("config:", e.message));
        if (this.due("caddy", 10_000)) this.schrijfCaddy();
        if (this.due("herkomst", process.env.CLUSTER_FAST === "1" ? 1000 : 60_000)) herkomstRonde(this, this.cfgFile);
        if (!this.cfg.oefening) bestanden.verdeel(this);
        if (this.due("schijf", process.env.CLUSTER_FAST === "1" ? 3000 : 5 * 60_000)) void schijfRonde(this).catch((e) => console.error("schijf:", (e as Error).message));
        await this.doorloop.stap("spool", "Binnengekomen mail doorgeven", () => spool.flushSpool(this)).catch((e) => console.error("spool:", e.message));
        if (this.raft.isLeader()) await this.leaderLoop();
        else { const eind = Date.now() + 700; do await bestanden.fetchSome(this); while (this.fetchQueue.size && this.fetchPause < Date.now() && Date.now() < eind); }
      }
    } catch (e) {
      if (!isNotLeader(e)) console.error("Clusterlus:", e);
    } finally {
      this.looping = false; this.lusSinds = 0;
    }
  }

  private adminV = 0;
  /** Opslag waarvan nog niet is nagekeken of alle bestanden er staan. */
  toCheck = new Set<string>();

  /**
   * Een extra back-up koppelen (of de sleutel ervan vernieuwen), met behoud van alle andere opslag. Nog eens met dezelfde
   * gegevens: dan verandert er niets en zie je alleen hoe ver de back-up is.
   */
  linkBackup(store: StoreConfig) { return opslag.linkBackup(this, store); }

  /**
   * Een opslagplaats niet meer gebruiken. Er wordt niets gewist, en het kan alleen als alles al in minstens twee andere staat. Koos de
   * eigenaar in het profiel voor één back-up, dan is één andere genoeg (`over`); dan staat ook elk bestand nog op deze server.
   */
  unlinkStore(name: string, over: 1 | 2 = 2) { return opslag.unlinkStore(this, name, over); }
  /** Opslag, aanbieders of DNS wijzigen, op alle dataservers tegelijk. */
  async zetBeheer(w: Partial<Pick<ClusterConfig, "stores" | "providers" | "dns">>) {
    const { stores, providers, dns } = this.cfg;
    this.setSettingRaw("admin_config", JSON.stringify({ v: Math.max(Date.now(), this.adminV + 1), stores, providers, dns, ...w }));
    await this.applyAdminConfig();
  }

  /** Neemt opslag/aanbieders/DNS uit de (gerepliceerde) beheerconfiguratie over. Draait op elke data-node. */
  async applyAdminConfig() {
    if (pasToe(this.getSetting(EIGEN_INST))) this.providerCache.clear();
    // Wakker worden na overstappen: tot de leider de nieuwe configuratie heeft vastgelegd, geldt die uit het opstarten.
    if (this.cfg.adminOverride || this.cfg.oefening) return;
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
    if (this.due("opvolging", process.env.CLUSTER_FAST === "1" ? 1000 : 60_000)) await this.doorloop.stap("opvolging", "Nakijken of je cloud nergens anders verderging", () => magLeiden(this));
    if (!this.raft.isLeader()) return;
    const pol = this.policy();
    // Elke stap waar iets van buiten bij komt (opslag, aanbieder, andere server) gaat via `stap`: hangt er een, dan gaat de rest door.
    const stap = async (naam: string, titel: string, werk: () => Promise<unknown>) => { if (this.raft.isLeader()) await this.doorloop.stap(naam, titel, werk); };

    // Elke opslag apart: een trage houdt de andere niet op.
    if (this.due("segments", pol.segmentEverySec * 1000)) await Promise.all(this.stores.map((s) => stap(`opslag:${s.name}`, `Wijzigingen naar opslag ${s.name} brengen`, () => opslag.uploadSegments(this, undefined, [s]))));
    if (this.due("snapshotCheck", 60_000) && !geremd("backup") && snapshotNodig(Date.now() - this.lastSnapshotAt, lastSeq(db) - this.lastSnapshotSeq, pol.snapshotEveryHours)) await stap("backup", "Een volledige back-up maken", () => volg("backup", () => this.snapshot()).catch((e) => opslag.backupMislukt(this, e)));
    if (this.due("losseBackups", process.env.CLUSTER_FAST === "1" ? 500 : 5_000)) void losRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("losse back-ups:", (e as Error).message); });
    if (this.due("langslot", process.env.CLUSTER_FAST === "1" ? 500 : 60_000)) void langslotRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("back-up op slot:", (e as Error).message); });
    await stap("ophalen", "Ontbrekende bestanden ophalen", () => bestanden.fetchSome(this)); // na terughalen: ook de leider haalt ontbrekende bestanden op, zodat elke opslag weer compleet wordt
    this.promoteSyncing();
    if (this.due("trim", 60_000)) this.trimLog();
    // Een oefening (oefening/server.ts) doet alleen wat hierboven staat: je gegevens hebben en doorgeven. De rest gaat over je echte servers.
    if (this.cfg.oefening) {
      // Alleen de proefcloud die van aanbieder wisselt legt zijn stand vast: daar begint hij op de volgende plek mee (oefening/overstap.ts).
      if (this.cfg.oefening.rol === "overstap" && this.due("manifest", process.env.CLUSTER_FAST === "1" ? 1000 : 30_000)) { this.manifestDirty = true; await stap("manifest", "De stand van je cloud opslaan", () => this.writeManifest()); }
      return;
    }
    await runJobs(this);
    if (this.due("gelijk", process.env.CLUSTER_FAST === "1" ? 2000 : 10 * 60_000)) void gelijkRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("servers vergelijken:", (e as Error).message); });
    if (this.due("getuigesleutel", process.env.CLUSTER_FAST === "1" ? 2000 : 60_000)) await stap("sleutel", "Je scheidsrechter een eigen sleutel geven", () => sleutelRonde(this));
    if (this.due("heal", 5_000)) await stap("herstel", "Kapotte servers vervangen", () => autoHeal(this));
    if (this.due("terug", 5_000)) await stap("terug", "De leiding teruggeven", () => terugRonde(this));
    if (this.due("extraserver", process.env.CLUSTER_FAST === "1" ? 1000 : 30_000)) await stap("extraserver", "De extra server opruimen", () => ruimExtraOp(this));
    if (this.due("eigen", 5_000)) void eigenRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("eigen server:", (e as Error).message); });
    if (this.due("eigenopslag", 5_000)) void opslagRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("eigen opslag:", (e as Error).message); });
    if (this.due("stil", 5_000)) void stilRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("stille servers:", (e as Error).message); });
    if (this.due("ingreep", 5 * 60_000)) void ingreepRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("onderhoud:", (e as Error).message); });
    if (this.due("telefoon", TELT_MS)) telBereik(this);
    if (this.due("onderdelen", 60_000)) void onderdelenRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("onderdelen:", (e as Error).message); });
    if (this.due("vanzelf", process.env.CLUSTER_FAST === "1" ? 3000 : 3600e3)) void vanzelfRonde(this).then(() => vraagRonde(this)).catch((e) => { if (!isNotLeader(e)) console.error("zelf ruimte maken:", (e as Error).message); });
    if (this.due("groeivoorstel", 3600e3)) void groeiRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("voorstel om te groeien:", (e as Error).message); });
    if (this.due("krimpvoorstel", 3600e3)) void krimpRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("voorstel om te krimpen:", (e as Error).message); });
    if (this.due("prijzen", 60_000)) void prijsRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("prijzen:", (e as Error).message); });
    if (this.due("verbruik", 3600e3)) void verbruikRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("verbruik:", (e as Error).message); });
    if (this.due("verkeer", 3600e3)) void verkeerRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("netwerkverkeer:", (e as Error).message); });
    if (this.due("toets", 3600e3)) try { toetsRonde(this); } catch (e) { if (isNotLeader(e)) throw e; console.error("beoordeling van aanbieders:", (e as Error).message); }
    if (this.due("profiel", 5_000)) await stap("profiel", "Je profiel uitvoeren", () => profielRonde(this)).catch((e) => { if (isNotLeader(e)) throw e; console.error("profiel:", (e as Error).message); });
    // Valt er een server uit of komt er een terug, dan meteen; lukte het bij een aanbieder niet, dan na een minuut opnieuw.
    // Andere adressen wachten niet tot een aanbieder die net weigerde weer aan de beurt is: de tweede DNS moet het meteen weten.
    if (this.cfg.dns.length && JSON.stringify(this.dnsAdressen()) !== this.dnsStand) { this.dnsDirty = true; this.dnsNa = 0; }
    if (this.dnsDirty ? Date.now() > this.dnsNa : this.due("dns", 10 * 60_000)) await stap("dns", "De adressen van je cloud bijwerken", async () => { if (await magLeiden(this)) await this.syncDns(); }); // een oude cloud die net terug is mag je adres niet terugzetten
    if (this.manifestDirty || this.due("manifest", 60_000)) await stap("manifest", "De stand van je cloud opslaan", () => this.writeManifest());
    if (this.due("prune", 6 * 3600e3)) await Promise.all(this.stores.map((s) => stap(`prune:${s.name}`, `Oude back-ups in opslag ${s.name} opruimen`, () => prune(s, pol.retentionDays).catch((e) => console.error(`oude back-ups opruimen (${s.name}):`, (e as Error).message)))));
    if (this.due("reconcile", 12 * 3600e3)) await stap("reconcile", "Je bestanden in de opslag nakijken", () => bestanden.reconcileBlobs(this));
    if (this.due("purge", 3600e3)) bestanden.purgeTrash(this);
    if (this.due("oude", process.env.CLUSTER_FAST === "1" ? 2000 : 10 * 60_000)) await stap("oude", "Kijken of er nog oude servers staan", () => oudeRonde(this));
    if (this.due("zombies", 30 * 60_000)) await stap("zombies", "Vergeten servers opruimen", () => this.cleanupZombies());
    if (!this.healthRunning && this.due("health", 15 * 60_000)) {
      // Niet blokkeren: DNS-controles kunnen even duren.
      this.healthRunning = true;
      void this.healthRound().catch((e) => console.error("health:", e)).finally(() => { this.healthRunning = false; });
    }
    // Gmail-koppeling: elke minuut een ronde, zonder de lus op te houden (tickGmail wacht nergens op).
    if (this.due("gmail", 60_000) && this.getSetting("gmail_mode") && this.getSetting("gmail_mode") !== "uit") tickGmail();
    if (this.due("mailkopie", 60_000)) tickKopie();
    if (this.due("terughalen", 5 * 60_000)) void haalMailTerug(this.kwijt().map((k) => k.rel)).then((n) => { if (n) this.event("store", `${n} kwijtgeraakte bestanden van je mail opnieuw opgehaald uit je andere postvak`); }).catch((e) => { if (!isNotLeader(e)) console.error("mail terughalen:", (e as Error).message); });
    // Versies van de servers bijhouden en (volgens je instelling) bijwerken naar de nieuwste versie.
    const fast = process.env.CLUSTER_FAST === "1";
    // Is er net een server bij gekomen, dan kijken we eerder: zolang zijn versie onbekend is, blijven importeren en meer dicht.
    const onbekend = this.nodes("kind='data' AND status IN ('syncing','ready')").some((n) => !updates.nodeInfos(this)[n.id]?.at);
    if (this.due("nodeInfo", fast ? 3000 : onbekend ? 15_000 : 5 * 60_000)) await stap("versies", "De versies van je servers opvragen", () => updates.pollNodeInfo(this).then(() => updates.noteerVersie(this))).catch((e) => console.error("versies:", e.message));
    // Firewall van oudere servers: poort 993/465 voor mailprogramma's (zie mailports.ts).
    if (this.due("mailPorts", Number(process.env.EIGEN_MAILPORTS_MS ?? 6 * 3600e3))) void pollMailPorts(this).catch((e) => console.error("mailpoorten:", e.message));
    // De firewall van de aanbieder: elke minuut kijken of er een nieuwe server is (zie firewall.ts).
    if (!this.firewallRunning && this.due("firewall", 60_000)) {
      this.firewallRunning = true;
      void firewallRound(this).catch((e) => console.error("firewall:", (e as Error).message)).finally(() => { this.firewallRunning = false; });
    }
    if (!this.timers.release) this.timers.release = Date.now() - updates.RELEASE_CHECK_MS + (fast ? 5000 : 2 * 60_000); // eerste keer kort na de start
    if (this.due("release", Number(process.env.EIGEN_RELEASE_CHECK_MS ?? updates.RELEASE_CHECK_MS))) void updates.checkForUpdates(this).catch((e) => console.error("updates:", e.message));
    else if (this.due("updateWindow", 10 * 60_000)) await stap("bijwerken", "Kijken of er een nieuwe versie is", () => updates.maybeStartUpdate(this)).catch((e) => { if (!isNotLeader(e)) console.error("bijwerken:", (e as Error).message); });
    if (this.due("drillCheck", 10 * 60_000)) backupRonde(this);
    if (process.uptime() > 600 && this.due("programma", 15 * 60_000)) void programmaRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("programma bewaren:", (e as Error).message); });
    if (this.due("beheerkopie", fast ? 2000 : 60_000)) void beheerRonde(this).catch((e) => { if (!isNotLeader(e)) console.error("kopie van je instellingen:", (e as Error).message); });
    if (this.due("oefening", fast ? 1000 : 10_000)) for (const ronde of [oefenRonde, overstapRonde]) void ronde(this).catch((e) => { if (!isNotLeader(e)) console.error("oefening:", (e as Error).message); });
  }

  /** Wat het inhalen opleverde; komt in de gebeurtenissen zodra deze leider mag schrijven. */
  private ingehaald: { aantal: number; gemist: string[] } | null = null;

  /** Vóór de eerste schrijfactie als leider: bevestigde wijzigingen die alleen nog in de opslag staan alsnog overnemen (inhalen.ts). */
  private async inhalen(term: number): Promise<boolean> {
    // Eerste start of wekken: de database komt net uit de opslag. Een lege database handelt initLeadership af.
    if (!this.db || !this.keys.db || this.cfg.bootstrapLeader) return true;
    if (!(await magLeiden(this, 2500))) return false;
    if (!lastSeq(this.db)) return true;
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
        const volledig = await listAlle(s).catch(() => null);
        if (volledig?.some((x) => x.seq > 0)) return this.requestRestore("lege database terwijl er een back-up bestaat");
      }
    }
    if (this.cfg.bootstrapLeader && !(await begin(this))) return;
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
      if (this.cfg.oudBewaren) onthoudOude(this);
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
          // Na een inbraak: iedereen eruit, voordat er iemand in kan (nainbraak/start.ts).
          if (ov.settings?.[INBRAAK]) sluitAf(db, Number(ov.settings[INBRAAK]) || now);
          const wens = ov.nietVanzelf ? JSON.parse(this.getSetting("plaats_voorkeur") || "null") as { zelf?: boolean } | null : null;
          if (wens?.zelf) up.run("plaats_voorkeur", JSON.stringify({ ...wens, zelf: false }));
        })();
        this.adminV = Number(JSON.parse(this.getSetting("admin_config")!).v);
        delete this.cfg.adminOverride;
        this.event("config", "Opslag, servers en DNS van de nieuwe aanbieder overgenomen");
      }
      this.cfg.bootstrapLeader = false;
      delete this.cfg.bootstrapTerm; delete this.cfg.oudBewaren;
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
    // Hervat uploads vanaf wat de opslag al heeft.
    if (await hoeVer(this, lastSeq(db))) await this.snapshot();
    this.toCheck = new Set(this.stores.map((s) => s.name));
    this.dnsDirty = true;
    this.manifestDirty = true;
    this.timers.reconcile = Date.now() - 12 * 3600e3 + 30_000;
    this.timers.health = Date.now() - 15 * 60_000 + 90_000; // eerste controle na anderhalve minuut
  }

  // ───────── Wijzigingen en snapshots naar opslag ─────────

  /** Opslag die net een fout gaf, slaan we op de achtergrond even over: zo houdt een storing daar de andere opslag niet op. */
  private storePause = new Map<string, number>();
  retryAt() { return Date.now() + (process.env.CLUSTER_FAST === "1" ? 1000 : 60_000); }
  pauseStore(name: string, fout?: Error) { this.storePause.set(name, this.retryAt()); if (fout) this.storeFout.set(name, waaromNiet(fout.message)); }
  /** Waarom een opslag nu niets aanneemt, voor Gezondheid. Weg zodra het weer lukt. */
  storeFout = new Map<string, OpslagFout>();
  /** Er is een reden om het meteen weer te proberen. */
  opnieuw(name: string) { this.storePause.delete(name); }
  paused(name: string) { return (this.storePause.get(name) ?? 0) > Date.now(); }
  /** Nam deze opslag de laatste keer niets aan? */
  opslagStil = (name: string) => this.storeFout.has(name) || this.paused(name);

  /** `upTo`: stop zodra één opslag tot en met deze wijziging bij is (voor het bevestigen van een schrijfactie). */
  uploadSegments(upTo?: number, door?: () => boolean) { return opslag.uploadSegments(this, upTo, undefined, door); }

  /** Hoeveel er veranderde sinds de laatste volledige back-up. */
  sindsBackup() { return lastSeq(this.db!) - this.lastSnapshotSeq; }

  snapshot(stores = this.stores) { return opslag.snapshot(this, stores); }

  // ───────── Bestanden ─────────

  /** Bestanden in de wachtrij die al op een tweede plek staan: een schrijfactie hoeft daar niet op te wachten. */
  safeBlobs = new Set<string>();
  /** Daarvan: die tweede plek is een andere server, niet een opslag. Zo'n server mag nog niet weg (alleendaar.ts). */
  opServer = new Set<string>();
  blobRetry = new Map<string, number>();

  /** Wat nu naar een opslag gaat ("opslag/bestand"): vraagt iets anders hetzelfde, dan wacht dat daarop. */
  zetten = new Map<string, Promise<void>>();
  readonly eerst: BestandEerst;
  readonly kopie = new EersteKopie(this);
  /** Los van de hoofdlus: een groot bestand of een trage opslag houdt zo niets op, en andersom. */
  private brengWeg() { this.eerst.tik(); this.kopie.start(); this.kopie.overal(); }
  uploadBlobs(max = 20) { return bestanden.uploadBlobs(this, max); }
  /** Meteen opnieuw kijken, bijvoorbeeld na een ander profiel. */
  verdeelNu() { this.timers.verdeel = 0; }
  haalOp(rels: string[]) { for (const r of rels) this.fetchQueue.add(r); }
  gewonePrijs(naam: string): number | null {
    const s = this.cfg.stores.find((x) => x.name === naam) ?? { name: naam, purpose: "replica" as const, region: undefined }, id = storeOfferId(naam, adapters().filter((a) => a.storage).map((a) => a.id)) ?? aanbieder(s);
    const a = id ? getAdapter(id)?.storage : undefined;
    // Een plek die de aanbieder zelf niet in zijn lijst heeft (een eigen adres) kan een andere prijs hebben.
    return opslagPrijs(s, "gewoon") ?? ((a && !a.regions.some((r) => r.id === s.region) && regioPrijs(id!, s.region)) || a?.pricePerGbMonth || null);
  }

  blobQueueLength() {
    return (this.db!.prepare("SELECT COUNT(*) AS n FROM blob_queue").get() as { n: number }).n;
  }

  /** Hoeveel bestanden deze server nog moet ophalen; nog niet nagekeken telt als één. */
  ontbreekt() { return this.fetchQueue.size + (this.gezien ? 0 : 1); }
  /** Bestanden die nergens meer te vinden zijn (kwijt.ts). */
  kwijt() { return this.db ? this.zoektocht.lijst(this.db, (rel) => bestanden.isReferenced(this, rel)) : []; }

  recoveryInfo() {
    const kwijt = this.kwijt();
    const pending = this.db!.prepare("SELECT COUNT(*) AS count, MIN(added) AS oldest FROM blob_queue").get() as { count: number; oldest: number | null };
    const drill = laatsteTest(this.db!);
    let results: { store: string; ok: boolean; seq: number | null; lastTs: number | null; durationMs: number | null; checked: number | null; missing: number | null; damaged: number | null }[] = [];
    try { results = JSON.parse(drill?.data ?? "[]").map((r: any) => ({ store: r.store, ok: !!r.ok, seq: r.seq ?? null, lastTs: r.lastTs ?? null, durationMs: r.durationMs ?? null, checked: r.blobs?.checked ?? null, missing: r.blobs?.missing ?? null, damaged: r.blobs?.damaged ?? null })); } catch { /* older events have no proof */ }
    return { kwijt: kwijt.length ? { aantal: kwijt.length, wat: telling(kwijt) } : null, pendingBlobs: pending.count, alleenHier: this.kopie.aantal(), oldestPendingAt: pending.oldest, lastSuccessfulRestoreAt: laatstGelukt(this.db!),
      verifiedAt: drill?.ts ?? null, verified: drill?.oordeel === "goed" && results.length > 0 && results.every((r) => r.checked !== null), results,
      stores: this.stores.map((s) => ({ name: s.name, contiguousSeq: this.storeProgress.get(s.name) ?? null, lag: this.storeProgress.has(s.name) ? Math.max(0, lastSeq(this.db!) - this.storeProgress.get(s.name)!) : null })) };
  }

  private onEntryApplied(e: Entry) {
    for (const rel of blobRefs(e)) if (!this.elders.has(rel) && !staatHier(path.join(this.dataDir, rel))) this.fetchQueue.add(rel);
  }

  /** Alle bestanden waar de database naar verwijst. In stukken: alles in één vraag zette een cloud met veel mail seconden stil. */
  referencedBlobs(): Promise<string[]> { return bestanden.referencedBlobs(this); }

  fetchPause = 0;

  /** Haalt een bestand op bij een andere server of uit de opslag, ontsleutelt en controleert de hash. */
  fetchBlob(rel: string, van?: string, vraag = true): Promise<boolean> { return bestanden.fetchBlob(this, rel, van, vraag); }
  /** Bestanden die alleen in het archief te vinden waren, en wanneer we dat zagen (service/bestanden.ts). */
  readonly inArchief = new Map<string, number>();
  zetBlob(s: ObjectStore, rel: string, abs: string, size: number) { return bestanden.zetBlob(this, s, rel, abs, size); }

  // ───────── Volger ─────────

  private onAppended(info: { uploadedSeq: number; lastSeq: number; opvolging?: number }) {
    if (info.opvolging && info.opvolging > (this.cfg.opvolging ?? 0)) { this.cfg.opvolging = info.opvolging; writeClusterConfig(this.cfgFile, this.cfg); }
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
    // Een server die ver achterloopt haalt alles uit een opslag; dan moet er wel een zijn die bij is.
    const last = lastSeq(db), bijst = Math.max(0, ...this.stores.map((s) => this.storeProgress.get(s.name) ?? 0));
    const floor = Math.min(this.uploadedSeq, bijst < last - 1000 ? Math.min(...acks) : totWaar(acks, last)) - 1000;
    if (floor > 0 && trim(db, floor)) this.timers.trim = Date.now() - 58_000; // er ligt nog meer: zo weer een stukje
  }

  private promoteSyncing() {
    const db = this.db!;
    const last = this.eerst.tot(lastSeq(db));
    for (const n of this.nodes("status = 'syncing'")) {
      const p = this.raft.peers.get(n.id);
      if (!p || Date.now() - p.lastContact > 5000) continue;
      if (n.kind === "data" && p.ackSeq < last - 5) continue;
      db.prepare("UPDATE nodes SET status = 'ready', updated = ? WHERE id = ?").run(Date.now(), n.id);
      this.event("node", `Nieuwe ${role(n.kind)} in ${place(n)} is klaar`);
      this.dnsDirty = true;
      this.manifestDirty = true;
      void wisStart(this.stores, n.id);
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
        try { await deliverInbound(Buffer.from(String(m.raw), "base64")); } catch (e) { if (onleesbaar(e)) return { ok: false, onleesbaar: true }; throw e; }
        return { ok: await runtime.waitDurable() };
      }
      case "persistBlobs": {
        if (!this.db || !Array.isArray(m.rels) || m.rels.length > 250 || !Number.isSafeInteger(m.seq)) return { ok: false };
        for (const rel of m.rels) {
          if (typeof rel !== "string" || rel.length > 500 || path.isAbsolute(rel) || rel.includes("..")) return { ok: false };
          // Een bijna volle schijf neemt er niets bij: dan zoekt de vrager een andere plek.
          if ((!staatHier(path.join(this.dataDir, rel)) && schijfVol(this.dataDir)) || !(await this.fetchBlob(rel, typeof m.van === "string" ? m.van : undefined))) return { ok: false };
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
          id: n.id, kind: n.kind, provider: n.provider, region: n.region, country: n.country, size: n.size, status: n.status, ipv4: n.ipv4, ipv6: n.ipv6,
          monthly_cost: n.monthly_cost, isLeader: n.id === this.self.id,
          lastContact: n.id === this.self.id ? Date.now() : this.raft.peers.get(n.id)?.lastContact ?? null,
        }));
        return {
          leader: true, id: this.self.id, term: this.raft.term, domain: this.cfg.domain ?? null, policy: pol, nodes,
          sleeping: this.getSetting("cluster_mode") === "sleeping", opslagKlaar: opslagstand(this).klaar,
          health: health.previousHealth(), healthCheckedAt: Number(this.getSetting("health_checked_at") ?? 0) || null,
          lastSnapshotAt: this.lastSnapshotAt || null,
          lastDrill: laatsteTestKort(this.db),
          jobs: this.db.prepare("SELECT id, type, status, error, created FROM cluster_jobs ORDER BY created DESC LIMIT 10").all(),
          update: updates.updateSummary(this), vorige: nogOver(this),
          events: this.db.prepare("SELECT ts, level, kind, message FROM cluster_events WHERE kind != 'job' ORDER BY id DESC LIMIT 30").all(),
        };
      }
      case "nodeInfo":
        return { ...updates.localNodeInfo(), ...(this.slot?.eigen ? { eigenSleutel: true } : {}), mist: this.ontbreekt(), ...(this.gezien ? {} : { telt: true }), kwijt: this.kwijt().length, alleenHier: this.db ? this.kopie.aantal() : 0 };
      case "schijfstand":
        return this.db ? schijfstand(!!m.vers) : {};
      case "ruimtestand":
        return this.db ? ruimteHier(this, m.reken === true) : {};
      case "verkeer":
        return meterstand();
      case "mailKlaar":
        return kijkHier();
      case "logboek":
        return logboekVoor(m.heeft);
      case "backuptest":
        return testHier(this, { opdracht: String(m.opdracht), store: String(m.store), verwacht: Number(m.verwacht) || 0, stop: m.stop === true });
      case "sleutels":
        return sleutelsHier(this, m.vraag as Sleutelvraag);
      case "kwijt":
        return { lijst: this.kwijt() };
      case "applyUpdate": {
        // Van de leider (berichten zijn versleuteld en ondertekend met de clustersleutel).
        // Of de versie echt is gaat deze server zelf na; de uitslag komt in update-result.json. Een oudere leider kent `zonder` niet.
        void updates.neemVerzoek({ id: String(m.id), app: String(m.app), caddy: (m.caddy as string) ?? null, version: String(m.version), saveApp: (m.saveApp as string) ?? null, saveCaddy: (m.saveCaddy as string) ?? null }, m.zonder === true || updates.zonderKenmerk(this, String(m.app)));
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
          const rel = (await updates.checkForUpdates(this, { force: true })) ?? updates.latestKnown(this), vals = updates.onecht(this);
          if (vals) return { ok: false, error: `versie ${vals.version} is niet geïnstalleerd. ${vals.waarom}` };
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
      case "beheerStand": {
        // De kluis op je telefoon of computer vraagt hoe het er nu voor staat. Op slot met de hoofdsleutel: een scheidsrechter heeft die niet.
        if (!this.raft.isLeader() || !this.db) return { ok: false, error: "geen leider" };
        if (!this.cfg.masterKey || !verifyAdminProof(this.cfg.masterKey, m.vraag, m.proof as { ts: number; mac: string })) return { ok: false, error: "niet ondertekend" };
        return { ok: true, inhoud: sealJson(this.keys.manifest!, { at: Date.now(), beheer: beheerNu(this) }, "beheerstand").toString("base64") };
      }
      case "adminConfig": {
        // Wijzigingen uit de beheerconsole (opslag, aanbieders, DNS, plaatsing, mailinstellingen).
        if (!this.raft.isLeader() || !this.db) return { ok: false, error: "geen leider" };
        if (!this.cfg.masterKey || !verifyAdminProof(this.cfg.masterKey, m.update, m.proof as { ts: number; mac: string })) return { ok: false, error: "niet ondertekend" };
        const u = m.update as { stores?: unknown; providers?: unknown; dns?: unknown; placement?: unknown; settings?: Record<string, string>; /** Van welke stand de kluis uitging. */ basis?: string; policy?: Beheer["policy"] };
        const beleid = this.policy() as unknown as Record<string, unknown>;
        // Veranderde er intussen hier iets, dan kijkt de kluis eerst opnieuw; zo gaat er nooit iets terug naar vroeger.
        if (u.basis !== undefined && u.basis !== standVan(beheerNu(this))) return { ok: false, veranderd: true };
        const up = this.db.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value");
        this.db.transaction(() => {
          up.run("admin_config", JSON.stringify({ v: Date.now(), ...(u.basis !== undefined ? { stores: u.stores, providers: u.providers } : { stores: metEigen(this.cfg.stores, u.stores), providers: uitDeApp(this.cfg.providers, u.providers) }), dns: u.dns }));
          if (u.basis !== undefined && u.policy) {
            // Alleen wat echt anders is: de rest blijft volgen wat je in de app kiest.
            const nieuw = Object.entries(u.policy).filter(([k, v]) => afdruk(v) !== afdruk(beleid[k]));
            if (nieuw.length) up.run("cluster_policy", JSON.stringify({ ...JSON.parse(this.getSetting("cluster_policy") ?? "{}"), ...Object.fromEntries(nieuw) }));
          } else if (u.placement) {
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
      for (const seed of this.raft.servers.filter((s) => s.kind === "data" && s.id !== this.self.id)) {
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

  spool(raw: Buffer): Promise<boolean> { return spool.spool(this, raw); }

  // ───────── DNS, manifest, opruimen ─────────

  /** De adressen die in de DNS horen: wie al een tijdje niets laat horen, gaat eruit en komt vanzelf terug. */
  dnsAdressen() { return dns.dnsAdressen(this); }

  /** Publiceert alle verwachte records (A/AAAA, MX, SPF, DKIM, DMARC) bij elke DNS-aanbieder. */
  syncDns(alles = false) { return dns.syncDns(this, alles); }

  // ───────── Gezondheid ─────────

  healthInfo(): health.ClusterInfo { return gezondheid.healthInfo(this); }

  /**
   * Kosten bijwerken: een schatting (servers × maandprijs, bytes in elke bucket × de lijstprijs, zie costs.ts), plus wat de
   * aanbieder zelf als verbruik en tegoed opgeeft als hij dat laat zien. src/kosten.ts maakt er budgetten en meldingen van.
   */
  refreshCosts(vers = false) { return kosten.refreshCosts(this, vers); }
  /** Wat een server per maand kost, met zijn vaste adres en schijf. null = onbekend. */
  serverKost(n: Parameters<typeof kosten.metBij>[1]) { return kosten.metBij(this, n); }

  /** Voor het scherm Kosten: de laatste stand, of nu opnieuw (hooguit eens per minuut). */
  kostenStand(vers: boolean): Promise<Stand | null> { return kosten.kostenStand(this, vers); }

  /** Wat er in een afgelopen maand echt verbruikt is, bij alle aanbieders die dat laten zien. */
  kostenVerbruik(maand: string): Promise<number | null> { return kosten.kostenVerbruik(this, maand); }

  healthFix(action: string, vanzelf = false) { return gezondheid.healthFix(this, action, vanzelf); }

  /** Elk kwartier op de leider: controleren, veilige dingen zelf repareren, melden bij veranderingen. */
  healthRound() { return gezondheid.healthRound(this); }

  /**
   * Abonnement bij een aanbieder: technische gezondheid melden (versie, problemen, opslaggebruik, aantal gebruikers,
   * servers). Nooit inhoud. De aanbieder ziet zo een storing, en zijn klant krijgt er een bericht over.
   */
  reportToDienst(checks: health.Check[]) { return gezondheid.reportToDienst(this, checks); }

  manifest(state: "awake" | "asleep" = "awake", topology?: unknown[]) {
    const active = this.nodes("status IN ('provisioning','syncing','ready')");
    const lastDrill = this.db!.prepare("SELECT ts, message FROM cluster_events WHERE kind = 'drill' ORDER BY ts DESC LIMIT 1").get();
    return {
      cluster: this.cfg.cluster, state, term: this.raft.term, lastSeq: lastSeq(this.db!), updated: Date.now(), leader: this.self.id,
      nodes: active.map((n) => ({ id: n.id, kind: n.kind, provider: n.provider, region: n.region, country: n.country, ipv4: n.ipv4, clusterUrl: n.cluster_url, status: n.status })),
      topology: topology ?? active.filter((n) => n.provider !== "manual").map((n) => ({ kind: n.kind, provider: n.provider, region: n.region, size: n.size })),
      lastDrill, opruimen: this.opruimen(), weggegooid: weggooikeuze(this.db!), schijf: process.env.CLUSTER_FAST === "1" ? 0 : schijfNu(),
    };
  }

  /** Voor de sleutel van de eigenaar, waar je cloud zelf niets mag wissen (console/backupsuitdunnen.ts). */
  private opruimen() { const k = keuzes(this); return { vanaf: k.vanaf, schemas: Object.fromEntries(this.cfg.stores.filter((s) => s.purpose === "backup").map((s) => [s.name, schemaVoor(k, s)])), los: teWissen(this.db!) }; }

  /** De stand van nu, met een slot dat niemand kan openen (langslot.ts). Zonder die stand is er niets terug te halen. */
  standVast(s: ObjectStore, tot: number) { return s.put("manifest.enc", sealJson(this.keys.manifest!, this.manifest(), "manifest"), undefined, undefined, { tot, voorNiemand: true }); }

  async writeManifest(state: "awake" | "asleep" = "awake", topology?: unknown[]) {
    const body = sealJson(this.keys.manifest!, this.manifest(state, topology), "manifest");
    let ok = 0;
    // De extra back-up bewaart elke versie: zonder nieuws daar hooguit eens per uur schrijven.
    const all = this.manifestDirty || state === "asleep" || this.due("manifestBackup", 3600e3);
    // Vooraf: koppelt iemand tijdens het schrijven een opslag, dan volgt er meteen nog een ronde. Anders had die pas na een uur een stand, en zonder stand is er niets terug te halen.
    this.manifestDirty = false;
    for (const s of this.stores) if (all || s.purpose !== "backup") await s.put("manifest.enc", body).then(() => ok++, () => {});
    if (!ok && all) this.manifestDirty = true;
    return ok;
  }

  private async cleanupZombies() {
    const known = perServer(this.nodes("1=1"));
    // Ook op naam: schrijft een aanbieder het nummer van een server een keer anders, dan is hij nog steeds van ons.
    const levend = new Set(this.nodes("1=1").filter((n) => !dood(n)).map((n) => n.id)), bewaard = bewaardeServers(this);
    for (const name of Object.keys(this.cfg.providers)) {
      try {
        const p = this.provider(name);
        for (const s of await p.list(this.cfg.cluster)) {
          const n = known.get(s.serverId);
          if ((n && !dood(n)) || levend.has(s.nodeId) || bewaard.has(s.nodeId)) continue;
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
      seeds: this.raft.servers,
      bootstrapLeader: false,
      joinToken,
    };
    delete base.bootstrapTerm;
    if (node.kind === "witness") {
      // Alleen wat hij nodig heeft om te stemmen. Komt er iets bij in de configuratie, dan krijgt hij dat dus niet vanzelf.
      const { cluster, nodeId, kind, clusterPort, advertise, seeds, bootstrapLeader, domain, apiServername, image, policy } = base;
      return { cluster, nodeId, kind, clusterPort, advertise, seeds, bootstrapLeader, joinToken, domain, apiServername, image, policy, ...sleutelVoorNieuwe(this, node.id), stores: [], providers: {}, dns: [], appEnv: {} };
    }
    return base;
  }

  bootstrapKey(token: string) {
    return deriveKey(Buffer.from(token, "hex"), "bootstrap");
  }
}
