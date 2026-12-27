/**
 * Voordat een server weggaat: staat er nog iets op wat nergens anders staat? De server zegt zelf wat hij nog niet heeft weggebracht. En wat de
 * leider mist en ook niet in een opslag staat, haalt de leider hier alsnog bij hem op. Een server die niet antwoordt kunnen we niets vragen;
 * van zo'n server blijft de schijf bewaard als de aanbieder dat kan (onderhoud/ingreep.ts).
 */
import path from "node:path";
import { staatHier } from "../ingepakt.js";
import type { ClusterService, NodeRow } from "./service.js";
import { fetchNodeInfo } from "./updates.js";
import { lijsten } from "./verdelen.js";

/** Zo lang wacht het weghalen hooguit. Daarna gaat het niet door, en kun je het later opnieuw vragen. */
export const WACHT = 3600_000;
const KEER = 200;

/** Hoeveel bestanden nog op deze server wachten. Nul: hij mag weg. */
export async function alleenDaar(svc: ClusterService, n: NodeRow): Promise<number> {
  if (n.kind !== "data" || Date.now() - (svc.raft.peers.get(n.id)?.lastContact ?? 0) > 10_000) return 0;
  let nog = (await fetchNodeInfo(svc, n)).alleenHier ?? 0;
  if (svc.fetchQueue.size) {
    const inOpslag = [...(await lijsten(svc)).values()], mist = [...svc.fetchQueue].filter((rel) => !svc.zoektocht.gezocht(rel, n.id) && !inOpslag.some((l) => l.has(rel)));
    for (let i = 0; i < Math.min(mist.length, KEER); i += 8) await Promise.all(mist.slice(i, i + 8).map((rel) => svc.fetchBlob(rel, n.id)));
    // Gevraagd en deze server had het ook niet: dan houdt het hem niet tegen.
    nog += mist.filter((rel) => svc.fetchQueue.has(rel) && !svc.zoektocht.gezocht(rel, n.id) && !staatHier(path.join(svc.dataDir, rel))).length;
  }
  // Wat alleen op een andere server een tweede plek heeft, moet eerst in een opslag staan: dat kan deze server zijn.
  return nog + svc.opServer.size;
}
