/**
 * Het scherm "Versleuteling": wat hangt af van hoe déze cloud draait. De rest van de uitleg staat vast in web/features/versleuteling.js en in
 * TRUST.md. Alleen wat we weten: een schijf waarvan we het niet zeker weten heet "onbekend", en of een verbinding bestand is tegen
 * quantumcomputers wordt gemeten, niet aangenomen.
 */
import tls from "node:tls";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { object } from "../apiContract.js";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { db, getSetting } from "../db.js";
import { mailStreng, mailStrengOp, zetMailStreng } from "../mail/streng.js";
import { OWNER_ID } from "../users.js";
import { clusterService } from "../cluster/routes.js";
import { zetSlotNu } from "../cluster/updates.js";
import { HOST_LEVEL } from "../cluster/hostlevel.js";
import { runtime } from "../cluster/runtime.js";
import { nodeInfos } from "../cluster/updates.js";
import { gast } from "../groepen/index.js";
import { linksOn } from "../bestanden/linksaan.js";
import { plekkenVan } from "./routes.js";
import { telefoonKopieen } from "./telefoonkopie.js";
import { thuisStand } from "./thuiskopie.js";

/** "eigen": niet de aanbieder maar onze eigen versleutelde map (schijfslot in cluster/cloudinit.ts). */
export type Schijf = "ja" | "eigen" | "nee" | "onbekend";
/**
 * Bij deze aanbieders is elke nieuwe schijf versleuteld, met een sleutel van de aanbieder. AWS vragen we er zelf om (adapters/aws.ts); de andere
 * doen het altijd (nagekeken 26-12-2026: learn.microsoft.com/azure/virtual-machines/disk-encryption, docs.cloud.google.com/security/encryption/
 * default-encryption, community.exoscale.com/product/compute/instances/reference/encryption-at-rest).
 */
const ALTIJD = new Set(["aws", "azure", "google", "exoscale"]);
/** Hier versleutelt de aanbieder de schijf van een cloudserver niet, of belooft hij er niets over. Een nieuwe dataserver zet er zelf een slot op ("eigen"). */
const NIET = new Set(["scaleway", "hetzner", "ovh", "transip", "leaseweb", "cyso", "leafcloud", "ionos", "syseleven", "infomaniak", "cloudscale", "safespring", "elastx", "binero", "digitalocean", "vultr"]);

/** `dicht`: het beveiligingsniveau van de server. Vanaf 2 vraagt UpCloud-code om een versleutelde schijf; daarvoor niet. */
export const schijfVan = (cloud: string | null, dicht: number | null | undefined, slot = false): Schijf =>
  slot ? "eigen" : !cloud ? "onbekend" : ALTIJD.has(cloud) ? "ja" : cloud === "upcloud" ? (dicht ? (dicht >= HOST_LEVEL ? "ja" : "nee") : "onbekend") : NIET.has(cloud) ? "nee" : "onbekend";

/**
 * Kan deze server een sleutel afspreken die ook een quantumcomputer niet kan terugrekenen (X25519MLKEM768)? We bieden alleen die aan: lukt de
 * verbinding, dan kan het. Zegt de server dat hij hem niet kent, dan niet. Al het andere (geen verbinding, een certificaat dat niet klopt, deze Node kent hem niet) is: weten we niet.
 */
export function kanQuantum(host: string, port = 443, ms = 5000, servername = host, ca?: string): Promise<boolean | null> {
  return new Promise((klaar) => {
    let s: tls.TLSSocket | undefined;
    const uit = (v: boolean | null) => { clearTimeout(wekker); klaar(v); s?.destroy(); }, wekker = setTimeout(() => uit(null), ms);
    try { s = tls.connect({ host, port, servername, ecdhCurve: "X25519MLKEM768", minVersion: "TLSv1.3", ca }, () => uit(true)); }
    catch { uit(null); return; }
    s.on("error", (e: NodeJS.ErrnoException) => uit(/HANDSHAKE_FAILURE|PROTOCOL_VERSION/.test(e.code ?? "") ? false : null));
  });
}

const UUR = 3600_000, gemeten = new Map<string, { at: number; kan: Promise<boolean | null> }>();
/** Hooguit eens per uur per adres; weten we het niet, dan na vijf minuten opnieuw. */
function meet(host: string) {
  const m = gemeten.get(host); if (m && Date.now() - m.at < UUR) return m.kan;
  const nieuw = { at: Date.now(), kan: kanQuantum(host) }; gemeten.set(host, nieuw);
  void nieuw.kan.then((v) => { if (v === null) nieuw.at -= UUR - 5 * 60_000; });
  return nieuw.kan;
}
const hostVan = (url: string | undefined) => { try { const u = new URL(url ?? ""); return u.protocol === "https:" && !u.port ? u.hostname : null; } catch { return null; } };
/** Van meer adressen: alleen "ja" als ze het allemaal kunnen, en "nee" zodra er één niet kan. */
const samen = (l: (boolean | null)[]) => (l.includes(false) ? false : !l.length || l.includes(null) ? null : true);

/** Hoeveel fysieke sleutels iemands kluis heeft, en of het wachtwoord uit staat. null = nog geen kluis. */
function kluisSleutels(user: number) {
  const s = db.prepare("SELECT sleutels FROM kluizen WHERE user_id = ?").pluck().get(user) as string | undefined, k = s ? JSON.parse(s) : null;
  return k && { sleutels: (k.fysiek?.length ?? 0) as number, alleen: !!k.alleen };
}

/** Wat de eigenaar strenger kan zetten; een ander ziet alleen hoe het staat. */
const streng = (req: FastifyRequest) => ({ mail: mailStreng(), op: mailStrengOp(), slotOp: Number(getSetting("slot_nu")) || null, wijzigen: uid(req) === OWNER_ID });

export function versleutelingRoutes(app: FastifyInstance) {
  app.put<{ Body: { mail: boolean } }>("/api/versleuteling/streng", { preHandler: requireOwner, schema: { body: object({ mail: { type: "boolean" } }, ["mail"]) } }, async (req) => {
    zetMailStreng(req.body.mail);
    return { ok: true, mail: mailStreng() };
  });
  app.post("/api/versleuteling/slot-nu", { preHandler: requireOwner }, async (_req, reply) => {
    const svc = clusterService();
    if (!svc?.db) return reply.code(409).send({ error: "Dit staat al goed" });
    if (!runtime.nieuwSlot()) zetSlotNu(svc);
    return { ok: true };
  });
  app.get("/api/versleuteling", { preHandler: requireAuth }, async (req, reply) => {
    if (gast(uid(req))) return reply.code(403).send({ error: "Dit is voor de mensen van deze cloud" });
    const svc = clusterService(), links = linksOn();
    if (!svc?.db) return { cluster: false, slot: runtime.nieuwSlot(), streng: streng(req), kluis: kluisSleutels(uid(req)), servers: [], opslag: 0, thuis: false, links, quantum: { app: null, opslag: null } };
    const infos = nodeInfos(svc), adressen = [...new Set(svc.cfg.stores.map((s) => hostVan(s.endpoint)).filter((h): h is string => !!h))];
    const [naarApp, naarOpslag] = await Promise.all([svc.cfg.domain ? meet(`cloud.${svc.cfg.domain}`) : null, Promise.all(adressen.map(meet))]);
    const plekken = plekkenVan(svc), nodes = svc.nodes("status = 'ready'");
    return {
      cluster: true, slot: runtime.nieuwSlot(), streng: streng(req), kluis: kluisSleutels(uid(req)), links, thuis: thuisStand().aan, opTelefoon: telefoonKopieen().length > 0, opslag: svc.cfg.stores.length,
      // Dezelfde volgorde als plekkenVan: eerst de servers. De scheidsrechter heeft geen gegevens en telt dus niet mee.
      servers: nodes.map((n, i) => ({ ...plekken[i], dicht: infos[n.id]?.dicht, slot: infos[n.id]?.slot })).filter((p) => p.soort !== "getuige")
        .map((p) => ({ soort: p.soort, stad: p.stad, naam: p.naam, schijf: schijfVan(p.cloud, p.dicht, p.slot) })),
      quantum: { app: naarApp, opslag: samen(naarOpslag) },
    };
  });
}
