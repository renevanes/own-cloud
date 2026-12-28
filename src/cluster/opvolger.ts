/**
 * Welke andere dataserver kan het werk van deze overnemen? Bij twee servers is dat er altijd dezelfde; bij meer gaat het om de server die nu
 * antwoordt en het meest bij is. Zo wacht een verhuizing of een herstart niet op een reserve die toevallig vooraan in de lijst staat maar stil ligt.
 */
import type { ClusterService, NodeRow } from "./service.js";

/** Zo kort geleden moet hij van zich hebben laten horen. */
const VERS = 10_000;

/** Alleen op de leider: die heeft contact met iedereen. `alleenLevend`: niemand is dan beter dan een server die stil is. */
export function opvolger(svc: ClusterService, { alleenLevend = false, nu = Date.now() } = {}): NodeRow | undefined {
  const contact = (n: NodeRow) => svc.raft.peers.get(n.id)?.lastContact ?? 0, leeft = (n: NodeRow) => nu - contact(n) < VERS;
  return svc.nodes("status = 'ready' AND kind = 'data'").filter((n) => n.id !== svc.self.id && (!alleenLevend || leeft(n)))
    .sort((a, b) => Number(leeft(b)) - Number(leeft(a)) || (svc.raft.peers.get(b.id)?.ackSeq ?? 0) - (svc.raft.peers.get(a.id)?.ackSeq ?? 0) || contact(b) - contact(a))[0];
}
