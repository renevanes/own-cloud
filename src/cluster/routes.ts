import type { FastifyInstance } from "fastify";
import { requireOwner } from "../auth.js";
import { lastSeq } from "./changelog.js";
import { choosePlacement, createJob, type JobType } from "./jobs.js";
import { geenNieuweServer } from "./geenieuwe.js";
import type { ClusterService, NodeRow } from "./service.js";
import { place } from "./places.js";
import * as updates from "./updates.js";
import { eerdere, voortgang } from "./voortgang.js";
import { VERSION } from "../version.js";
import { BACKUP_ROUTE, verifyAdminProof } from "./admin.js";
import { zetDns } from "./adresvolgt.js";
import { hoofdStand, stelReserveIn, zetSleutel, type ReserveOpdracht } from "./reserve.js";
import type { StoreConfig } from "./stores.js";
import { mailPorts } from "./mailports.js";
import { STANDAARD_KEUZES, alsKeuzes, plan as tijden, wijzig } from "./bijwerktijd.js";
import { onthoudKeuzes } from "../onderhoud/herkomst.js";
import { wieVraagt } from "../security/onderhoud.js";
import { keuze, klaar, stand, standaard } from "../onderhoud/keuze.js";
import { onderhoudMet } from "../security/onderhoud.js";
import { eigenServerRoutes } from "./eigenroutes.js";
import { telefoonRoutes } from "./telefoon/routes.js";
import { opslagstemRoutes } from "./opslagstem/routes.js";
import { eigenApparaten } from "../zekerheid/apparaten.js";
import { naarAppRoutes } from "./naarapp.js";
import { techniekKluisRoutes } from "../techniek/kluisroutes.js";
import { cloudRoutes } from "./clouds.js";
import { aanbiederRoutes } from "./aanbiederroutes.js";
import { zelfLijst } from "./aanbiedereigen.js";
import { groeiRoutes } from "./groeivoorstel.js";
import { krimpRoutes } from "./krimpvoorstel.js";
import { profielRoutes } from "./profiel.js";
import { soortenRoutes } from "./soortenroutes.js";
import { opslagKostenRoutes } from "./opslagkosten.js";
import { onderdelenRoutes } from "./onderdelen/routes.js";
import { prijzenRoutes } from "./prijzen.js";
import { toetsRoutes } from "./toets/routes.js";

let svc: ClusterService | null = null;
export function setClusterService(s: ClusterService) {
  svc = s;
  onderhoudMet(() => svc?.cfg.masterKey);
}

/** Voor onderdelen die alleen willen weten waar de cloud draait (src/zekerheid). */
export const clusterService = () => svc;

/** Hoe een server er vanaf deze server bij staat: wanneer hij voor het laatst antwoordde, en hoeveel wijzigingen hij nog moet ophalen. */
function contact(s: ClusterService, n: NodeRow, laatste: number) {
  const p = s.raft.peers.get(n.id), isSelf = n.id === s.self.id;
  return { isSelf, lastContact: isSelf ? Date.now() : p?.lastContact ?? null, lag: n.kind === "data" && p?.lastContact ? Math.max(0, laatste - p.ackSeq) : isSelf ? 0 : null };
}

const ALLOWED: JobType[] = ["spawn", "move", "remove", "sleep", "drill", "snapshot"];

export function clusterRoutes(app: FastifyInstance) {
  /**
   * Extra back-up koppelen vanuit "Mijn cloud" (src/console/mijncloud.ts). Ondertekend met de hoofdsleutel, net als
   * opdrachten over de clusterpoort; inloggen is niet nodig en alleen met een wachtwoord kom je er niet in.
   */
  app.post<{ Body: { store?: StoreConfig; weg?: string; reserve?: ReserveOpdracht; hoofd?: { id?: string }; dns?: unknown; sleutel?: { id: string; velden: Record<string, string> }; proof?: { ts: number; mac: string } } }>(BACKUP_ROUTE, { bodyLimit: 16 * 1024 }, async (req, reply) => {
    if (!svc?.db || !svc.cfg.masterKey) return reply.code(400).send({ error: "Geen cluster" });
    const { store, weg, reserve, hoofd, dns, sleutel, proof } = req.body ?? {};
    if (typeof proof?.ts !== "number" || typeof proof.mac !== "string" || !verifyAdminProof(svc.cfg.masterKey, typeof weg === "string" ? { weg } : reserve ? { reserve } : hoofd ? { hoofd } : dns ? { dns } : sleutel ? { sleutel } : store, proof)) return reply.code(403).send({ error: "Niet ondertekend" });
    if (typeof weg === "string") return svc.unlinkStore(weg);
    if (reserve) return stelReserveIn(svc, reserve);
    if (dns) return zetDns(svc, dns);
    if (sleutel) return zetSleutel(svc, sleutel);
    if (hoofd) return hoofdStand(svc, typeof hoofd.id === "string" ? hoofd.id : undefined);
    if (!store || !["backup", "replica"].includes(store.purpose) || store.type !== "s3" || !store.name || !store.endpoint || !store.bucket || !store.accessKey || !store.secretKey) return reply.code(400).send({ error: "Ongeldige opslag" });
    return svc.linkBackup(store);
  });

  app.addHook("preHandler", async (req, reply) => {
    // Servers en back-ups beheren: alleen de eigenaar.
    if (req.url.startsWith("/api/cluster")) return requireOwner(req, reply);
  });

  cloudRoutes(app, () => svc); groeiRoutes(app, () => svc); krimpRoutes(app, () => svc);
  aanbiederRoutes(app, () => svc);
  profielRoutes(app, () => svc);
  soortenRoutes(app, () => svc); opslagKostenRoutes(app, () => svc);
  onderdelenRoutes(app, () => svc);
  prijzenRoutes(app, () => svc);
  toetsRoutes(app, () => svc);
  eigenServerRoutes(app, () => svc); telefoonRoutes(app, () => svc); opslagstemRoutes(app, () => svc);
  naarAppRoutes(app, () => svc);
  techniekKluisRoutes(app, () => svc);

  /** Status van déze node (wordt niet doorgestuurd naar de leider). */
  app.get("/api/cluster/local", async () => (svc ? { enabled: true, ...svc.raft.status() } : { enabled: false }));

  app.get("/api/cluster/status", async () => {
    if (!svc?.db) return { enabled: false };
    const db = svc.db;
    const st = svc.raft.status();
    const ports = mailPorts(svc);
    const nodes = svc.nodes("status != 'failed'").filter((n) => n.status !== "removed" || Date.now() - n.updated < 7 * 864e5).map((n) => ({
      ...n, join_token_hash: undefined, place: place(n),
      isLeader: n.id === st.leaderId,
      ...contact(svc!, n, st.lastSeq),
      // Firewall van vóór versie 1.30: mailprogramma's komen er niet in (vernieuwen lost het op).
      mailPortsClosed: n.kind === "data" && ports[n.id]?.state === "dicht",
    }));
    return {
      enabled: true,
      cluster: svc.cfg.cluster,
      domain: svc.cfg.domain ?? null,
      self: svc.self.id,
      leader: st.leaderId,
      term: st.term,
      lastSeq: lastSeq(db),
      durableSeq: st.durableSeq,
      sleeping: svc.getSetting("cluster_mode") === "sleeping",
      /** Beslist er nu een telefoon mee? Dan telt die als scheidsrechter. */
      telefoon: !!svc.raft.stemtTelefoon,
      /** Of je eigen opslag? Dan de naam daarvan. */
      opslagstem: svc.raft.stemtOpslag,
      /** Je telefoon of NAS: geen server, wel iets wat voor je cloud draait. */
      eigen: eigenApparaten(svc),
      policy: svc.policy(),
      providers: Object.keys(svc.cfg.providers),
      stores: svc.stores.map((s) => ({ name: s.name, purpose: s.purpose, country: s.config.country ?? null, uploadedSeq: svc!.storeProgress.get(s.name) ?? null })),
      dns: svc.cfg.dns.map((d) => d.type), zelf: zelfLijst(svc),
      blobQueue: svc.blobQueueLength(),
      recovery: svc.recoveryInfo(),
      monthlyCost: nodes.filter((n) => n.status !== "removed").reduce((a, n) => a + (n.monthly_cost ?? 0), 0),
      nodes,
      jobs: db.prepare("SELECT id, type, params, status, error, created, updated FROM cluster_jobs ORDER BY created DESC LIMIT 20").all(),
      update: updates.updateSummary(svc),
      events: db.prepare("SELECT ts, level, kind, message, CASE WHEN kind = 'leader' THEN json_extract(data, '$.traag') END AS traag FROM cluster_events WHERE kind != 'job' ORDER BY id DESC LIMIT 60").all(),
    };
  });

  /** Voortgang van updates (voortgang.ts): hoe ver de lopende is, of anders wat er straks komt, en de eerdere. Met `voor` alleen de updates van daarvoor. */
  app.get<{ Querystring: { voor?: string } }>("/api/cluster/voortgang", async (req) => {
    if (!svc?.db) return { cluster: false };
    const voor = Number(req.query.voor) || undefined;
    if (voor) return { cluster: true, eerder: eerdere(voor) };
    const loopt = voortgang(), u = updates.updateSummary(svc), st = svc.raft.status();
    return {
      cluster: true, versie: VERSION(), loopt, eerder: eerdere(), aantal: svc.db.prepare("SELECT COUNT(*) FROM cluster_jobs WHERE type = 'update' AND status IN ('done','failed')").pluck().get(),
      // Wat elke server nu draait (web/features/serverversies.js).
      nodes: svc.nodes("status IN ('syncing','ready')").map((n) => ({ id: n.id, kind: n.kind, place: place(n), isLeader: n.id === st.leaderId, ...contact(svc!, n, st.lastSeq) })),
      update: { nodes: Object.fromEntries(Object.entries(u.nodes).map(([id, n]) => [id, { version: n.version }])), running: u.running && { current: u.running.current } },
      straks: loopt ? null : { klaar: u.available, om: u.komt?.om ?? null, komt: u.komt?.version ?? null, wijze: u.mode, wacht: u.wacht, volgt: u.volgt, mislukt: u.failed && { versie: u.failed.version, fout: u.failed.error }, kijken: u.mode === "uit" ? null : u.checkError },
    };
  });

  app.post<{ Body: { type: JobType; params?: Record<string, unknown> } }>("/api/cluster/jobs", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    const { type, params = {} } = req.body ?? ({} as never);
    if (!ALLOWED.includes(type)) return reply.code(400).send({ error: "Onbekend jobtype" });
    if (type === "spawn") {
      const kind = params.kind === "witness" ? "witness" : "data";
      if (!params.provider) {
        const p = choosePlacement(svc, kind);
        if (!p) return reply.code(400).send({ error: "Bij geen van je aanbieders mag een server bij. Kijk bij Profiel, of kies zelf een plek." });
        Object.assign(params, { provider: p.provider, region: p.region, size: p.size, country: p.country, disk: p.disk });
      }
      if (!(params.region && params.size)) return reply.code(400).send({ error: "region en size zijn verplicht" });
      if (!svc.cfg.providers[String(params.provider)]) return reply.code(400).send({ error: `Aanbieder ${params.provider} is niet geconfigureerd` });
      const nee = geenNieuweServer(String(params.provider), String(params.region), kind);
      if (nee) return reply.code(400).send({ error: nee });
      params.kind = kind;
    }
    if ((type === "move" || type === "remove") && !params.nodeId) return reply.code(400).send({ error: "nodeId is verplicht" });
    return { id: createJob(svc, type, params) };
  });

  /** Wisselen: een reserve de hoofdcloud maken. */
  app.post<{ Body: { nodeId?: string } }>("/api/cluster/hoofd", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    try { return svc.maakHoofd(String(req.body?.nodeId ?? "")); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
  });

  app.put<{ Body: Record<string, unknown> }>("/api/cluster/policy", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    const allowed = ["minDataNodes", "witnesses", "autoHeal", "autoReplaceAfterMin", "placement", "snapshotEveryHours", "retentionDays", "drillEveryDays", "terugNaarHoofd"];
    const cur = JSON.parse(svc.getSetting("cluster_policy") ?? "{}");
    for (const k of allowed) if (k in req.body) cur[k] = req.body[k];
    const was = svc.policy().autoReplaceAfterMin;
    svc.db.prepare("INSERT INTO settings (key, value) VALUES ('cluster_policy', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(cur));
    onthoudKeuzes(svc, { "grens.vervang": was }, { "grens.vervang": svc.policy().autoReplaceAfterMin }, { "grens.vervang": 1440 }, { door: wieVraagt(req.sessionId) });
    return { ok: true, policy: svc.policy() };
  });

  /** Updates: instelling wijzigen (automatisch/melden/uit, venster), nu kijken, of nu bijwerken. */
  app.post<{ Body: { mode?: string; window?: string; plan?: Record<string, unknown>; reden?: string; check?: boolean; now?: boolean; /** Een versie zonder geldig echtheidskenmerk toch toelaten (uitgave.ts). */ toch?: string } }>("/api/cluster/update", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    const b = req.body ?? {}, keuzes = () => { const k = keuze(svc!, "bijwerken"); return { ...alsKeuzes(tijden(svc!), updates.updateWindow(svc!)), "onderhoud.bijwerken": `${k.wijze} ${k.na}` }; }, was = keuzes();
    const set = (k: string, v: string) => svc!.db!.prepare("INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
    if (b.mode !== undefined) {
      if (!["auto", "melden", "uit"].includes(b.mode)) return reply.code(400).send({ error: "Kies automatisch, melden of uit" });
      set("update_mode", b.mode);
    }
    if (b.window !== undefined) {
      if (!/^\d{1,2}-\d{1,2}$/.test(b.window) || b.window.split("-").some((x) => Number(x) > 24)) return reply.code(400).send({ error: "Geef het venster als uren, bijvoorbeeld 3-5" });
      set("update_window", b.window);
    }
    if (b.plan !== undefined) {
      const p = b.plan && typeof b.plan === "object" ? wijzig(tijden(svc), b.plan) : "Kies wanneer je cloud zich bijwerkt";
      if (typeof p === "string") return reply.code(400).send({ error: p });
      set("update_plan", JSON.stringify(p));
    }
    onthoudKeuzes(svc, was, keuzes(), (() => { const k = standaard(stand(svc!), "bijwerken"); return { ...STANDAARD_KEUZES, "onderhoud.bijwerken": `${k.wijze} ${k.na}` }; })(), { door: wieVraagt(req.sessionId), reden: typeof b.reden === "string" ? b.reden : undefined });
    if (b.now || b.toch) {
      await (b.toch ? updates.laatToch(svc, String(b.toch)) : updates.startNu(svc));
      klaar(svc, "bijwerken:");
    } else if (b.check) await updates.checkForUpdates(svc, { force: true });
    return { ok: true, update: updates.updateSummary(svc) };
  });

  /** Tijdens het proefdraaien: nu afmaken, of terug naar de vorige versie (proef.ts). */
  app.post<{ Body: { keuze?: string } }>("/api/cluster/proef", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    const keuze = req.body?.keuze;
    if (keuze !== "door" && keuze !== "terug") return reply.code(400).send({ error: "Kies afronden of terugzetten" });
    try { updates.kiesProef(svc, keuze); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    return { ok: true, update: updates.updateSummary(svc) };
  });

  /** Terug naar een versie die hier al goed draaide (vorige.ts). */
  app.post<{ Body: { version?: string; zonderBackup?: boolean } }>("/api/cluster/terug", async (req, reply) => {
    if (!svc?.db) return reply.code(400).send({ error: "Geen cluster" });
    try { await updates.gaTerug(svc, String(req.body?.version ?? ""), req.body?.zonderBackup === true); } catch (e) { return reply.code(409).send({ error: (e as Error).message }); }
    return { ok: true, update: updates.updateSummary(svc) };
  });
}
