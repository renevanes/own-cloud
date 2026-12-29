/**
 * Staat een opslag op een goede plek om mee te beslissen? Zuivere regels, voor nu (leden.ts) en voor een plan van Profiel (afweging.ts).
 *
 * Valt de plek van de reserve uit en staat de opslag daar ook, dan zijn er twee van de drie stemmen tegelijk weg en staat een gezonde hoofdserver stil.
 * Dat is slechter dan zonder, dus dan doet die opslag niet mee. Ligt de hoofdserver er op zo'n moment zelf ook uit, dan maakt het niets uit.
 */
export interface Stemplek { /** De aanbieder; null bij een eigen machine. */ provider: string | null; stad: string | null }
/** Een server bij een aanbieder, of een eigen machine ("manual"): daar zegt alleen de stad waar hij staat. */
export interface Serverplek { provider: string; stad: string | null }

/** "Wenen 1" en "Wenen 2" zijn twee gebouwen in dezelfde stad. */
const stad = (s: string | null) => (s ?? "").replace(/ \d+$/, "").toLowerCase();
export const zelfdeStad = (a: string | null, b: string | null) => !!stad(a) && stad(a) === stad(b);
export const staatBij = (p: Stemplek, s: Serverplek) => (s.provider === "manual" ? !p.provider && zelfdeStad(p.stad, s.stad) : p.provider === s.provider);

/** Kan de opslag samen met de reserve wegvallen terwijl de hoofdserver nog werkt? Een storing of een geblokkeerd account raakt alles bij één aanbieder. */
export function valtMetReserve(p: Stemplek, hoofd: Serverplek | undefined, reserve: Serverplek, bij = staatBij): boolean {
  if (!bij(p, reserve)) return false;
  return !(hoofd && bij(p, hoofd) && (zelfdeStad(hoofd.stad, reserve.stad) || (!!stad(p.stad) && !zelfdeStad(p.stad, reserve.stad))));
}

/**
 * Wat twee servers met een opslag die meebeslist halen, in de treden van `uitval`: 0 niets, 1 de reserve neemt het over, 2 ook als een stad uitvalt,
 * 3 ook als de aanbieder van de hoofdserver uitvalt. Het telt alleen als het klopt wie van de twee ook de leiding heeft: na een storing is dat de ander.
 */
export function opslagTrede([a, b]: Serverplek[], plekken: Stemplek[]): number {
  const haalt = (p: Stemplek) => {
    const derdeStad = !!stad(p.stad) && !!stad(a.stad) && !!stad(b.stad) && ![a, b].some((s) => zelfdeStad(s.stad, p.stad)) && !zelfdeStad(a.stad, b.stad);
    return !derdeStad ? 1 : a.provider !== b.provider && !staatBij(p, a) && !staatBij(p, b) ? 3 : 2;
  };
  const als = (hoofd: Serverplek, reserve: Serverplek) => Math.max(0, ...plekken.filter((p) => !valtMetReserve(p, hoofd, reserve)).map(haalt));
  return Math.min(als(a, b), als(b, a));
}
