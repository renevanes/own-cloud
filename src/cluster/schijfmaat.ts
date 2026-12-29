/** Hoe groot de schijf van een server moet zijn, en wat dat bij een aanbieder extra kost. Zonder bestanden of processen: Beheer op de telefoon rekent hier ook mee. */
import type { ServersCapability } from "./adapters/types.js";

/** Zoveel GB krijgt een server gewoonlijk. */
export const STANDAARD = 25;
/** De schijf die dit formaat krijgt en wat hij extra kost. undefined = onbekend; null = zo groot kan hier niet. */
export function schijfBij(s: ServersCapability["schijf"], velden: Record<string, string>, inbegrepen: number | undefined, nodig: number): { gb?: number; extra: number } | null {
  const gewoon = Number(velden.disk ?? velden.diskGb) || STANDAARD;
  if (s?.kies) {
    const gb = Math.max(gewoon, nodig);
    if (s.prijsGb) return { gb, extra: Math.max(0, gb - STANDAARD) * s.prijsGb };
    return gb <= Math.max(gewoon, inbegrepen ?? 0) ? { gb, extra: 0 } : null;
  }
  if (inbegrepen === undefined) return { extra: 0 };
  return inbegrepen >= nodig ? { gb: inbegrepen, extra: 0 } : null;
}
