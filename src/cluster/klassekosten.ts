/**
 * Is een goedkope klasse onder de streep echt goedkoper? Bewaren kost er minder, maar bij de meeste aanbieders kost eruit halen geld. En je cloud haalt
 * alles geregeld op om te kijken of het nog heel is. Dit telt alles bij elkaar, per GB per maand:
 *
 *   bewaren      de prijs van de klasse, met de grootte die je minstens betaalt
 *   nakijken     de dagelijkse controle, de volledige proef en de oefening zonder je servers (backupdoelen.ts), zo vaak als ze nu ingesteld staan
 *   openen       een oud bestand ongeveer één keer per jaar
 *   verplaatsen  één keer erin zetten en daarna één keer nakijken, uitgesmeerd over een jaar
 *
 * Alles in de munt van de aanbieder zelf: om twee klassen te vergelijken hoeft er niets omgerekend te worden. Weten we een prijs niet, dan is het
 * antwoord nee. Verkeer telt niet mee, want dat is in elke klasse gelijk.
 */
import { eigenRitme, ritme } from "./backupdoelen.js";
import { aanbieder, betaaldeKlasse, klasse, opslagPrijs, type Laag, type Plek, type Reken, type Tempo } from "./lagen.js";
import { plaats } from "./klassen.js";
import type { ClusterService } from "./service.js";

/** Waar lezen geld kost, kijkt je cloud de inhoud zo vaak na (in dagen), zolang een andere plek in het gewone ritme klopt. */
const HALF_JAAR = 180;
/** Scheelt het minder dan dit deel, dan is het de moeite niet: bij de volgende prijswijziging kan het andersom zijn. */
const MINSTENS = 0.05;
/** Zo vaak per maand gaat een oud bestand open, en wordt het na het verplaatsen nagekeken. */
const OPENEN = 1 / 12, NA_VERPLAATSEN = 1 / 12;

type Ritme = Parameters<typeof ritme>[0];
/** Hoe vaak je cloud de inhoud nakijkt van wat in een klasse met ophaalkosten staat. Koos de eigenaar zelf een ritme, dan geldt dat ook hier. */
export const duurRitme = (svc: Ritme) => eigenRitme(svc).heel ?? Math.max(HALF_JAAR, ritme(svc, "heel"));

/** Hoe vaak per maand een bestand gelezen wordt: `naast` als een andere plek het gewone nakijken doet, `alleen` als dat hier moet. */
export interface Leest { naast: number; alleen: number }
export function leestVan(svc: Ritme & { stores: unknown[] }): Leest {
  // De volledige proef en de oefening nemen steeds één opslagplaats, om de beurt.
  const n = Math.max(1, svc.stores.length), per = (dagen: number) => (dagen ? 30 / dagen : 0), terug = ritme(svc, "terug") * n;
  const altijd = per(ritme(svc, "ramp") * n) + OPENEN + NA_VERPLAATSEN;
  return { naast: per(Math.min(duurRitme(svc), terug)) + altijd, alleen: per(ritme(svc, "heel")) + per(terug) + altijd };
}

/** Wat een GB van bestanden van deze grootte per maand kost, in de gewone klasse en in deze. null = een prijs is onbekend. */
export function onderDeStreep(s: Plek, laag: Exclude<Laag, "gewoon">, gewonePrijs: number | null, grootte: number, leest: number): { gewoon: number; kost: number; munt: "euro" | "dollar" } | null {
  const p = plaats(aanbieder(s), s.region), k = p?.[laag]; if (!p || !k) return null;
  const gewoon = p.munt === "euro" ? gewonePrijs : p.gewoon, prijs = (p.munt === "euro" ? opslagPrijs(s, laag) : null) ?? k.prijs;
  // Uit het archief leest je cloud niets, op een kleine steekproef na (archiefproef.ts).
  const keer = laag === "archief" ? 0 : leest, ophalen = keer ? k.ophalen : 0;
  if (gewoon === null || prijs === null || ophalen === null) return null;
  const perGb = 1e9 / Math.max(1, grootte);
  return { gewoon, munt: p.munt, kost: prijs * Math.max(1, k.minstens / Math.max(1, grootte)) + keer * ophalen + (perGb * (keer * k.lezen + k.zetten / 12)) / 1000 };
}

/** Kijkt een andere opslag dit in het gewone ritme na? Waar lezen gratis is altijd, en anders de eerste in de rij (backupheel.ts doet het ook zo). */
function anderLeest(alle: Plek[], s: Plek, t: Tempo | null): boolean {
  const hier = alle.findIndex((x) => x.name === s.name), eerste = t?.backup === "archief" ? alle.find((x) => x.purpose === "backup" && klasse(x, "archief")) : undefined;
  return !t?.diep && alle.some((y, i) => y.name !== s.name && y !== eerste && (!betaaldeKlasse(y) || i < hier));
}
export function maakReken(alle: Plek[], gewonePrijs: (naam: string) => number | null, leest: Leest): Reken {
  const som = (s: Plek, laag: Exclude<Laag, "gewoon">, grootte: number, t: Tempo | null) => onderDeStreep(s, laag, gewonePrijs(s.name), grootte, anderLeest(alle, s, t) ? leest.naast : leest.alleen);
  return {
    loont: (s, grootte, t) => { const x = som(s, "zuinig", grootte, t); return !!x && x.kost <= x.gewoon * (1 - MINSTENS); },
    scheelt: (s, laag, grootte, t) => { const x = som(s, laag, grootte, t); return x?.munt === "euro" ? x.gewoon - x.kost : null; },
  };
}
type Bron = Ritme & Pick<ClusterService, "stores" | "gewonePrijs">;
export const rekenVan = (svc: Bron): Reken => maakReken(svc.stores.map((s) => s.config), (naam) => (svc.stores.find((s) => s.name === naam)?.config.eigen ? 0 : svc.gewonePrijs(naam)), leestVan(svc));

/** Wat het nakijken en openen per maand ongeveer kost van wat hier in een klasse met ophaalkosten staat, in euro. */
export function leesKosten(svc: Ritme & Pick<ClusterService, "stores">, s: Plek, zuinig: number): number {
  const k = betaaldeKlasse(s); if (!k?.ophalen || !zuinig) return 0;
  const l = leestVan(svc); return (zuinig / 1e9) * k.ophalen * (anderLeest(svc.stores.map((x) => x.config), s, null) ? l.naast : l.alleen);
}
