/**
 * Rekenen met een bewaartermijn. Zuiver: geen database, geen klok. Een termijn is "4w" of "84m", een dag jjjj-mm-dd (src/papieren/termijn.ts).
 */
import { schuif } from "../papieren/termijn.js";

/** wijziging: vanaf de laatste keer dat het veranderde (mail: de datum van het bericht). jaar: vanaf het einde van dat jaar. komst: vanaf dat het in je cloud kwam. */
export const VANAF = ["wijziging", "jaar", "komst"] as const;
export type Vanaf = (typeof VANAF)[number];
/** vraag: het komt op de lijst en jij zegt ja. vanzelf: het gaat weg nadat het een tijd op de lijst stond. */
export const DAARNA = ["niets", "vraag", "vanzelf"] as const;
export type Daarna = (typeof DAARNA)[number];
/** Van vier weken tot twintig jaar. Hoe ze heten staat in het scherm. */
export const TERMIJNEN = ["4w", "3m", "6m", "12m", "24m", "36m", "60m", "84m", "120m", "180m", "240m"] as const;
export interface Loop { termijn: string; vanaf: Vanaf }

const DAG = 864e5, ms = (dag: string) => Date.parse(`${dag}T00:00:00Z`), alsDag = (x: number) => new Date(x).toISOString().slice(0, 10);
/** Alles van vóór dit moment is over zijn termijn heen. */
export const grens = (r: Loop, vandaag: string): number => { const toen = schuif(vandaag, r.termijn, -1); return ms(r.vanaf === "jaar" ? `${toen.slice(0, 4)}-01-01` : toen); };
/** De laatste dag dat het blijft. Rekent terug met `grens`, zodat die twee het altijd eens zijn (een maand is niet altijd even lang). */
export function blijftTot(r: Loop, moment: number): string {
  const begin = r.vanaf === "jaar" ? `${alsDag(moment).slice(0, 4)}-12-31` : alsDag(moment);
  let dag = schuif(begin, r.termijn);
  while (moment < grens(r, dag)) dag = alsDag(ms(dag) - DAG);
  while (moment >= grens(r, alsDag(ms(dag) + DAG))) dag = alsDag(ms(dag) + DAG);
  return dag;
}
