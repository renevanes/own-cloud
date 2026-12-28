/**
 * Het cijfer voor de prijs: wat je bij deze aanbieder betaalt, vergeleken met de goedkoopste waar je cloud de prijs van kent. Servers uit de
 * eigen prijslijst (alleen met een sleutel), opslag uit die lijst of anders de prijs die wij bij de aanbieder hebben nagekeken.
 *
 * Alleen om te laten zien. De afweging in Profiel rekent met de echte bedragen.
 */
import { adapters } from "../adapters.js";
import { r2 } from "../costs.js";
import { TOON, lijstenVan, opslagPer100 } from "../prijzen.js";
import type { ClusterService } from "../service.js";
import type { Cijfer } from "./criteria.js";

/** Zoveel geheugen (GB) heeft de server waarmee we vergelijken minstens. */
export const VERGELIJK_RAM = 4;
export interface Prijs { cijfer: Cijfer; servers: number | null; opslag: number | null }

const naast = (bedrag: number | null, laagste: number) => (bedrag === null ? null : bedrag <= laagste * 1.25 ? 0 : bedrag <= laagste * 2 ? 1 : 2);

export function prijzenNaast(svc: ClusterService | null, nu = Date.now()): Record<string, Prijs> {
  const van = adapters().filter((a) => a.servers || a.storage).map((a) => {
    const servers = (svc ? lijstenVan(svc, a.id) : []).filter((l) => nu - l.at < TOON).flatMap((l) => l.sizes.filter((s) => !s.uit && s.monthly !== null && s.ramGb >= VERGELIJK_RAM).map((s) => s.monthly! + l.bij));
    return { id: a.id, servers: servers.length ? r2(Math.min(...servers)) : null, opslag: opslagPer100(svc, a.id) };
  });
  const laagste = (l: (number | null)[]) => Math.min(...l.filter((x): x is number => x !== null)), s = laagste(van.map((x) => x.servers)), o = laagste(van.map((x) => x.opslag));
  return Object.fromEntries(van.map(({ id, servers, opslag }) => {
    // Servers kosten het meest, dus die geven de doorslag.
    const n = naast(servers, s) ?? naast(opslag, o);
    return [id, { cijfer: n === null ? "onbekend" : (["goed", "redelijk", "zwak"] as const)[n], servers, opslag }];
  }));
}
