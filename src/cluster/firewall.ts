/**
 * De firewall van de aanbieder, vóór elke server. De server heeft zelf ook een firewall (ufw), maar die staat op dezelfde
 * machine: wie daar binnen is, zet hem uit. Deze staat erbuiten en wordt ook op bestaande servers dichtgezet, zonder ze te
 * vervangen. De leider doet dat, met dezelfde sleutel als waarmee hij servers maakt.
 */
import type { ClusterService, NodeRow } from "./service.js";

export interface FirewallInfo { state: "dicht" | "open" | "proef" | "fout"; ports: string; at: number }

/** Een server die alleen meestemt, heeft genoeg aan de clusterpoort. */
export const portsFor = (kind: string, clusterPort: number) => kind === "data" ? [25, 80, 443, 465, 993, clusterPort] : [clusterPort];

export function firewalls(svc: ClusterService): Record<string, FirewallInfo> {
  try { return JSON.parse(svc.getSetting("host_firewall") || "{}"); } catch { return {}; }
}

/** Servers waarvan de aanbieder een firewall heeft die wij kunnen instellen. */
export function protectable(svc: ClusterService): NodeRow[] {
  return svc.nodes("status IN ('provisioning','syncing','ready')").filter((n) => n.server_id && svc.cfg.providers[n.provider] && !!svc.provider(n.provider).protect);
}

const RETRY_MS = 3600e3, CHECK_MS = 6 * 3600e3;
/** Laatste poging per server, alleen in het geheugen: een ronde zonder verandering schrijft niets in de database. */
const tried = new Map<string, number>();

/** Leider: nieuwe servers meteen, een mislukte poging elk uur, en elke zes uur nakijken of alles nog dicht staat. */
export async function firewallRound(svc: ClusterService, now = Date.now()) {
  const cur = firewalls(svc), next: Record<string, FirewallInfo> = {};
  for (const n of protectable(svc)) {
    const ports = portsFor(n.kind, svc.cfg.clusterPort), key = ports.join(","), known = cur[n.id];
    const wait = known?.ports !== key ? 0 : known.state === "fout" || known.state === "proef" ? RETRY_MS : CHECK_MS;
    if (known && now - (tried.get(n.id) ?? 0) < wait) { next[n.id] = known; continue; }
    tried.set(n.id, now);
    let state: FirewallInfo["state"] = "fout";
    try { state = await svc.provider(n.provider).protect!(n.server_id!, ports); } catch (e) { console.error("firewall van de aanbieder:", (e as Error).message); }
    next[n.id] = known?.state === state && known.ports === key ? known : { state, ports: key, at: now };
  }
  if (JSON.stringify(cur) !== JSON.stringify(next) && svc.raft.isLeader()) {
    svc.db!.prepare("INSERT INTO settings (key, value) VALUES ('host_firewall', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(next));
  }
  return next;
}
