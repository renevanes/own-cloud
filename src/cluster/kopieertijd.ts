/**
 * Hoe lang het overzetten naar een nieuwe server mag duren. Een grote cloud haalt dat niet binnen een dag. Zolang de nieuwe server bestanden binnenhaalt
 * loopt de tijd dus door; staat het een dag stil, dan gaat alles terug, want twee servers kosten dubbel.
 */
import type { ClusterService } from "./service.js";
import { fetchNodeInfo } from "./updates.js";

/** Hooguit zo vaak vastleggen: elke keer gaat het naar al je servers. */
const ELKE = 10 * 60_000;
/** Het minste wat er ooit nog te halen was, en sinds wanneer. Nieuwe mail telt zo niet als vooruitgang. */
export interface Voortgang { rest: number; at: number }

/** Zoveel bestanden moeten de servers die blijven samen nog ophalen; null als een ervan het niet zegt of nog aan het tellen is. */
export async function nogOpTeHalen(svc: ClusterService, blijft: { id: string }[]): Promise<number | null> {
  const l = await Promise.all(svc.nodes("status IN ('syncing','ready')").filter((n) => n.id !== svc.self.id && blijft.some((b) => b.id === n.id)).map((n) => fetchNodeInfo(svc, n).then((i) => (i.telt ? null : i.mist ?? null), () => null)));
  return l.length < blijft.filter((b) => b.id !== svc.self.id).length || l.includes(null) ? null : l.reduce<number>((a, x) => a + x!, 0);
}
/** Wat er vast te leggen valt, of null als er niets nieuws is. */
export function verder(was: Voortgang | undefined, rest: number | null, nu: number): Voortgang | null {
  return rest === null || (was && (rest >= was.rest || (rest > 0 && nu - was.at < ELKE))) ? null : { rest, at: nu };
}
/** Vanaf wanneer de dag telt. */
export const sindsVooruit = (sinds: number, v: Voortgang | undefined) => Math.max(sinds, v?.at ?? 0);
