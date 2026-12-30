/**
 * Een reserve aanzetten vanuit "Mijn cloud" (src/console/reserve.ts): de cloud krijgt een eigen sleutel om servers te maken en
 * hoort waar zijn servers moeten staan. Daarna vult hij zichzelf aan (autoHeal in jobs.ts): een tweede dataserver, en een
 * getuige die meebeslist wie de hoofdcloud is. Nog eens met dezelfde gegevens verandert niets en laat zien hoe ver het is.
 */
import { lastSeq } from "./changelog.js";
import type { ClusterConfig, Policy } from "./config.js";
import { geenLeider } from "./fence.js";
import { createJob } from "./jobs.js";
import type { ClusterService } from "./service.js";
import { HOOFD } from "./updates.js";

export interface ReserveOpdracht {
  providers: ClusterConfig["providers"];
  policy: Pick<Policy, "minDataNodes" | "witnesses" | "placement" | "autoReplaceAfterMin">;
  /** Het echte formaat van de server die er al is; na 'formaat' klopt het register anders niet. */
  size?: string;
}

const klopt = (o: ReserveOpdracht) => !!o.providers && typeof o.providers === "object" && !!o.policy && Array.isArray(o.policy.placement)
  && [1, 2].includes(o.policy.minDataNodes) && [0, 1].includes(o.policy.witnesses) && o.policy.autoReplaceAfterMin > 0
  && o.policy.placement.every((p) => p.provider in o.providers && !!p.region && !!p.size);

export async function stelReserveIn(svc: ClusterService, o: ReserveOpdracht) {
  if (!svc.raft.isLeader() || !svc.db) throw geenLeider();
  if (!klopt(o)) return { ok: false, klaar: false, servers: [], wachten: [] };
  const providers = { ...svc.cfg.providers, ...o.providers };
  if (JSON.stringify(providers) !== JSON.stringify(svc.cfg.providers)) await svc.zetBeheer({ providers });
  const policy = { ...JSON.parse(svc.getSetting("cluster_policy") ?? "{}"), autoHeal: true, minDataNodes: o.policy.minDataNodes, witnesses: o.policy.witnesses, placement: o.policy.placement, autoReplaceAfterMin: o.policy.autoReplaceAfterMin };
  if (JSON.stringify(policy) !== svc.getSetting("cluster_policy")) svc.setSettingRaw("cluster_policy", JSON.stringify(policy));
  if (o.size) svc.db.prepare("UPDATE nodes SET size = ?, updated = ? WHERE id = ? AND size IS NOT ?").run(o.size, Date.now(), svc.self.id, o.size);

  // De eerste plek is de hoofdcloud, tenzij je zelf een andere koos.
  const [eerste] = o.policy.placement, hoofd = svc.nodes("status = 'ready' AND kind = 'data'").find((n) => n.provider === eerste?.provider && n.region === eerste.region);
  if (hoofd && !svc.getSetting(HOOFD)) svc.setSettingRaw(HOOFD, hoofd.id);

  // Staat de getuige ergens anders dan je nu koos, dan verhuist hij: eerst de nieuwe erbij, dan de oude weg. Na een mislukking niet meteen weer.
  const plek = o.policy.placement.find((p) => p.kind === "witness"), goed = (n: { provider: string; region: string | null }) => !plek || (n.provider === plek.provider && n.region === plek.region);
  const verkeerd = svc.nodes("status = 'ready' AND kind = 'witness'").find((n) => !goed(n));
  const bezig = svc.db.prepare("SELECT 1 FROM cluster_jobs WHERE (type IN ('move','spawn','remove') AND status IN ('pending','running')) OR (type = 'move' AND status = 'failed' AND updated > ?)").get(Date.now() - 30 * 60_000);
  if (plek && verkeerd && !bezig) createJob(svc, "move", { nodeId: verkeerd.id, to: plek, kind: "witness" });

  const nodes = svc.nodes("status IN ('provisioning','syncing','ready')"), laatste = lastSeq(svc.db);
  const bij = (id: string) => id === svc.self.id || (svc.raft.peers.get(id)?.ackSeq ?? -1) >= laatste;
  const klaar = (kind: "data" | "witness") => nodes.filter((n) => n.kind === kind && n.status === "ready" && (kind === "witness" ? goed(n) : bij(n.id))).length;
  const fouten = svc.db.prepare("SELECT COUNT(*) AS n FROM cluster_jobs WHERE type = 'spawn' AND (status = 'failed' OR error IS NOT NULL) AND updated > ?").get(Date.now() - 30 * 60_000) as { n: number };
  return { ok: true, klaar: klaar("data") >= policy.minDataNodes && klaar("witness") >= policy.witnesses && !verkeerd, fouten: fouten.n,
    servers: nodes.map((n) => ({ kind: n.kind, region: n.region, status: n.status, hoofd: n.id === svc.self.id })) };
}

/** Een andere sleutel voor een aanbieder die je cloud al gebruikt, bijvoorbeeld een eigen account dat alleen bij je servers kan. */
export async function zetSleutel(svc: ClusterService, o: { id: string; velden: Record<string, string> }) {
  if (!svc.raft.isLeader() || !svc.db) throw geenLeider();
  if (typeof o.id !== "string" || !svc.cfg.providers[o.id] || !o.velden || !Object.values(o.velden).every((v) => typeof v === "string")) return { ok: false };
  if (JSON.stringify(o.velden) !== JSON.stringify(svc.cfg.providers[o.id])) await svc.zetBeheer({ providers: { ...svc.cfg.providers, [o.id]: o.velden } });
  return { ok: true };
}

export interface HoofdStand { hoofd: string; servers: { id: string; kind: string; status: string; bij: boolean }[] }

/** Zonder `nodeId` alleen kijken wie de hoofdcloud is en of iedereen bij is; met `nodeId` wordt die server de hoofdcloud. */
export function hoofdStand(svc: ClusterService, nodeId?: string): HoofdStand {
  if (!svc.raft.isLeader() || !svc.db) throw geenLeider();
  if (nodeId) svc.maakHoofd(nodeId);
  const laatste = lastSeq(svc.db);
  return { hoofd: svc.self.id, servers: svc.nodes("status IN ('provisioning','syncing','ready')").map((n) => ({ id: n.id, kind: n.kind, status: n.status, bij: n.id === svc.self.id || (svc.raft.peers.get(n.id)?.ackSeq ?? -1) >= laatste })) };
}
