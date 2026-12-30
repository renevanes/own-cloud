/** Het scherm "Waar je gegevens staan": voor iedereen in de cloud, zonder adressen, sleutels of namen van servers. */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { adapters } from "../cluster/adapters.js";
import { ritme } from "../cluster/backupdoelen.js";
import { eigenPlek } from "../cluster/eigeneisen.js";
import { zelfLijst } from "../cluster/aanbiedereigen.js";
import { place } from "../cluster/places.js";
import { programmaStaat } from "../cluster/programmaronde.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import { HOOFD } from "../cluster/updates.js";
import { gast } from "../groepen/index.js";
import { OWNER_ID } from "../users.js";
import { kopieVers } from "../kastjes/gezond.js";
import { kastjes } from "../kastjes/leden.js";
import { opslagPlek } from "./opslagplek.js";
import { buitenstem } from "./meebeslist.js";
import { blijftWerken, gevolgenVan, nietsKwijt, type Plek } from "./plekken.js";
import { besteTelefoon, telefoonKopieVers, VERS_MS } from "./kopiestand.js";
import { thuisStand } from "./thuiskopie.js";

/** Zo lang mag een server stil zijn (bijwerken, herstarten) voordat we zeggen dat hij het niet doet. */
const STIL_MS = 2 * 60_000;
const DAG = 864e5;
export function plekkenVan(svc: ClusterService, now = Date.now()): Plek[] {
  const alle = adapters(), leider = svc.raft.status().leaderId;
  const nodes = svc.nodes("status = 'ready'");
  const uit: Plek[] = nodes.map((n) => {
    const a = alle.find((x) => x.id === n.provider), stad = a?.servers?.regions.find((r) => r.id === n.region)?.city ?? (eigenPlek(n, nodes) || null);
    return {
      soort: n.kind === "witness" ? "getuige" : n.id === leider ? "hoofd" : "reserve", stad, land: n.country ?? null,
      cloud: a?.id ?? null, naam: a?.name ?? place(n), kaart: `${n.provider}/${n.region}`,
      werkt: n.id === svc.self.id || now - (svc.raft.peers.get(n.id)?.lastContact ?? 0) < STIL_MS,
    } as Plek;
  });
  for (const s of svc.cfg.stores) uit.push(opslagPlek(svc, s, nodes, alle));
  return uit;
}

export function zekerheidRoutes(app: FastifyInstance) {
  app.get("/api/zekerheid", { preHandler: requireAuth }, async (req, reply) => {
    if (gast(uid(req))) return reply.code(403).send({ error: "Dit is voor de mensen van deze cloud" });
    const svc = clusterService(), now = Date.now();
    if (!svc?.db) return { cluster: false, plekken: [] };
    const plekken = plekkenVan(svc, now), thuis = thuisStand();
    // Een NAS en een kastje staan allebei thuis: dat is één plek.
    const opKastje = kastjes().filter((k) => k.rol === "kopie");
    if (thuis.aan || opKastje.length) plekken.push({ soort: "thuis", stad: null, land: null, cloud: null, naam: "thuis", werkt: thuis.aan && !thuis.verlopen && !!thuis.heel && now - thuis.heel < VERS_MS || opKastje.some((k) => kopieVers(k, now)) });
    const mee = buitenstem(svc); if (mee) plekken.push(mee.plek);
    // Alleen de eigenaar ziet welke server het precies is, en kan daar naar de gegevens.
    const eigenaar = uid(req) === OWNER_ID, wijst = eigenaar ? [...svc.nodes("status = 'ready'").map((n) => n.id), ...svc.cfg.stores.map((s) => s.name)] : [];
    if (eigenaar && mee?.wie === "opslag") wijst[plekken.indexOf(mee.plek)] = mee.opslag;
    const beleid = svc.policy(), test = svc.recoveryInfo();
    const getest = !!test.lastSuccessfulRestoreAt && now - test.lastSuccessfulRestoreAt < ritme(svc, "terug") * 2 * DAG;
    const gevolgen = gevolgenVan(plekken), stad = (id: string | undefined) => { const n = svc.nodes("status = 'ready'").find((x) => x.id === id); return n ? adapters().find((a) => a.id === n.provider)?.servers?.regions.find((r) => r.id === n.region)?.city ?? null : null; };
    const vast = svc.getSetting(HOOFD), leider = svc.raft.status().leaderId ?? undefined, tel = besteTelefoon();
    return {
      cluster: true, zelf: zelfLijst(svc), plekken: plekken.map((p, i) => (wijst[i] ? { ...p, onderdeel: wijst[i] } : p)), gevolgen, blijft: blijftWerken(gevolgen), kwijt: nietsKwijt(plekken, getest),
      getest: test.lastSuccessfulRestoreAt, terugDagen: beleid.retentionDays, vanzelf: beleid.autoHeal,
      /** Doet een andere server het werk dan je als hoofdcloud koos? */
      wissel: vast && leider && vast !== leider && stad(vast) && stad(leider) ? { nu: stad(leider), anders: stad(vast) } : null,
      /** Staat het programma zelf ook in je eigen opslag? Dan kan een nieuwe server beginnen zonder GitHub. */
      programma: programmaStaat(svc),
      /** De versleutelde kopie op de telefoon van de eigenaar. Er staat ook in wat anderen hier hebben, dus iedereen mag weten dat hij er is. */
      opTelefoon: tel ? { heel: tel.heel ?? null, vers: telefoonKopieVers(now), deels: !!tel.rest || !tel.delen?.includes("fotos") } : null,
      adres: svc.cfg.domain ?? null, adresBij: new Set(svc.cfg.dns.map((d) => d.type)).size,
      eigenaar: uid(req) === OWNER_ID,
    };
  });
}
