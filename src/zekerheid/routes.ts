/** Het scherm "Waar je gegevens staan": voor iedereen in de cloud, zonder adressen, sleutels of namen van servers. */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { adapters, opslagIds } from "../cluster/adapters.js";
import { storeOfferId } from "../cluster/costs.js";
import { aanbieder } from "../cluster/lagen.js";
import { eigenPlek } from "../cluster/eigeneisen.js";
import { zelfLijst } from "../cluster/aanbiedereigen.js";
import { place } from "../cluster/places.js";
import { clusterService } from "../cluster/routes.js";
import type { ClusterService } from "../cluster/service.js";
import type { StoreConfig } from "../cluster/stores.js";
import { HOOFD } from "../cluster/updates.js";
import { gast } from "../groepen/index.js";
import { OWNER_ID } from "../users.js";
import { blijftWerken, gevolgenVan, nietsKwijt, type Plek } from "./plekken.js";
import { thuisStand, VERS_MS } from "./thuiskopie.js";

/** Zo lang mag een server stil zijn (bijwerken, herstarten) voordat we zeggen dat hij het niet doet. */
const STIL_MS = 2 * 60_000;
const DAG = 864e5;
/** UpCloud noemt bij opslag alleen een regio; elke regio staat in één datacenter (upcloud.com/docs/products/managed-object-storage/availability, 26-12-2026). */
const UPCLOUD_OPSLAG: Record<string, [string, string]> = { "europe-1": ["Helsinki", "FI"], "europe-2": ["Frankfurt", "DE"], "europe-3": ["Stockholm", "SE"], "europe-4": ["Kopenhagen", "DK"] };

/** Bij wie een opslag staat; de naam zegt het meestal, anders het adres. */
function opslagBij(s: StoreConfig): string | null {
  const id = storeOfferId(s.name, opslagIds()) ?? aanbieder(s);
  if (id) return id;
  const host = (() => { try { return new URL(s.endpoint ?? "").host; } catch { return ""; } })();
  return host.endsWith(".upcloudobjects.com") ? "upcloud" : host.endsWith(".your-objectstorage.com") ? "hetzner" : null;
}

/** Waar een opslag staat, in woorden voor mensen. */
export function opslagPlek(svc: ClusterService, s: StoreConfig, nodes = svc.nodes("status = 'ready'"), alle = adapters()): Plek {
  const werkt = svc.storeProgress.has(s.name) && !svc.storeFout?.has(s.name);
  if (s.eigen) {
    // Staat hij achter hetzelfde internetadres als een eigen server, dan is het dezelfde plek.
    const ip = (() => { try { return new URL(s.endpoint ?? "").hostname; } catch { return ""; } })(), buur = nodes.find((n) => n.ipv4 === ip && eigenPlek(n, nodes));
    return { soort: "kopie", stad: buur ? eigenPlek(buur, nodes) : s.eigen, land: s.country ?? null, cloud: null, naam: `Eigen machine ${s.eigen}`, werkt };
  }
  const id = opslagBij(s), a = alle.find((x) => x.id === id), regio = a?.storage?.regions.find((r) => r.id === s.region && r.endpoint);
  const upc = id === "upcloud" ? UPCLOUD_OPSLAG[s.region ?? ""] : undefined;
  return { soort: "kopie", stad: upc?.[0] ?? regio?.label ?? null, land: upc?.[1] ?? s.country ?? regio?.country ?? null, cloud: id, naam: a?.name ?? "Eigen opslag", kaart: `${id}/${s.region}`, werkt };
}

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
    if (thuis.aan) plekken.push({ soort: "thuis", stad: null, land: null, cloud: null, naam: "thuis", werkt: !thuis.verlopen && !!thuis.heel && now - thuis.heel < VERS_MS });
    const beleid = svc.policy(), test = svc.recoveryInfo();
    const getest = !!test.lastSuccessfulRestoreAt && now - test.lastSuccessfulRestoreAt < beleid.drillEveryDays * 2 * DAG;
    const gevolgen = gevolgenVan(plekken), stad = (id: string | undefined) => { const n = svc.nodes("status = 'ready'").find((x) => x.id === id); return n ? adapters().find((a) => a.id === n.provider)?.servers?.regions.find((r) => r.id === n.region)?.city ?? null : null; };
    const vast = svc.getSetting(HOOFD), leider = svc.raft.status().leaderId ?? undefined;
    return {
      cluster: true, zelf: zelfLijst(svc), plekken, gevolgen, blijft: blijftWerken(gevolgen), kwijt: nietsKwijt(plekken, getest),
      getest: test.lastSuccessfulRestoreAt, terugDagen: beleid.retentionDays, vanzelf: beleid.autoHeal,
      /** Doet een andere server het werk dan je als hoofdcloud koos? */
      wissel: vast && leider && vast !== leider && stad(vast) && stad(leider) ? { nu: stad(leider), anders: stad(vast) } : null,
      adres: svc.cfg.domain ?? null, adresBij: new Set(svc.cfg.dns.map((d) => d.type)).size,
      eigenaar: uid(req) === OWNER_ID,
    };
  });
}
