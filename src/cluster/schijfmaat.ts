/** Hoe groot de schijf van een server moet zijn, en wat dat bij een aanbieder extra kost. Zonder bestanden of processen: Beheer op de telefoon rekent hier ook mee. */
import type { ServersCapability, SizeOption } from "./adapters/types.js";

/** Zoveel GB krijgt een server gewoonlijk. */
export const STANDAARD = 25;
/** Wat er besteld is bij een schijf die je zelf kiest. Een server meet hem iets kleiner. */
export const besteld = (gemeten: number) => Math.ceil((gemeten * 1.04) / 5) * 5;
/**
 * Wat een gemeten schijf extra kost boven de 25 GB die al in de prijs van de server zit. Zo telt Profiel hem.
 * Een server meet zelf iets minder dan er betaald wordt, en tot 5 GB verschil telt niet. null = de maat is onbekend.
 */
export function schijfExtra(prijsGb: number | undefined, gemeten: number | undefined): number | null {
  if (!prijsGb) return 0;
  if (gemeten == null || !(gemeten > 0)) return null;
  return Math.max(0, gemeten * 1.04 - STANDAARD - 5) * prijsGb;
}
/** De schijf die dit formaat krijgt en wat hij extra kost. undefined = onbekend; null = zo groot kan hier niet. */
export function schijfBij(s: ServersCapability["schijf"], velden: Record<string, string>, inbegrepen: number | undefined, nodig: number): { gb?: number; extra: number } | null {
  const gewoon = Number(velden.disk ?? velden.diskGb) || STANDAARD;
  if (s?.kies) {
    if (s.prijsGb) { const gb = Math.max(gewoon, nodig); return { gb, extra: Math.max(0, gb - STANDAARD) * s.prijsGb }; }
    // Wat bij het formaat inbegrepen is betaal je toch al, dus dan de hele schijf (UpCloud).
    const heel = Math.max(gewoon, inbegrepen ?? 0);
    return nodig <= heel ? { gb: heel, extra: 0 } : null;
  }
  if (inbegrepen === undefined) return { extra: 0 };
  return inbegrepen >= nodig ? { gb: inbegrepen, extra: 0 } : null;
}
/** Het goedkoopste formaat dat dit allemaal haalt, met de schijf die het krijgt. Elke aanbieder heeft zijn eigen stappen, dus vaak is die ruimer dan nodig. */
export function goedkoopst<T extends SizeOption>(sizes: T[], schijf: ServersCapability["schijf"], velden: Record<string, string>, inbegrepen: Record<string, number>, eis: { ram: number; cpus: number; gb: number; traag?: boolean }): (T & { gb?: number; prijs: number }) | undefined {
  return sizes.filter((x) => !x.uit && !!x.traag === !!eis.traag && x.monthly !== null && x.ramGb >= eis.ram && x.cpus >= eis.cpus)
    .flatMap((x) => { const d = schijfBij(schijf, velden, inbegrepen[x.size], eis.gb); return d ? [{ ...x, gb: d.gb, prijs: x.monthly! + d.extra }] : []; }).sort((x, y) => x.prijs - y.prijs)[0];
}
