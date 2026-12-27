/**
 * Rekenen met een looptijd: wanneer loopt iets af, en tot welke dag kun je opzeggen? Zuiver: geen database, geen klok. Dagen zijn
 * jjjj-mm-dd, een termijn is "30d", "2w" of "12m" (een jaar is 12 maanden).
 */
const DAG = 864e5;
export type Termijn = string;
export const TERMIJN = /^([1-9]\d{0,2})([dwm])$/;
const ms = (dag: string) => Date.parse(`${dag}T00:00:00Z`), alsDag = (x: number) => new Date(x).toISOString().slice(0, 10);
/** Bestaat de dag niet in die maand (31 april), dan de laatste dag van die maand. */
function plusMaanden(dag: string, n: number): string {
  const d = new Date(ms(dag)), laatste = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n + 1, 0)).getUTCDate();
  return alsDag(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + n, Math.min(d.getUTCDate(), laatste)));
}
/** Een aantal keer een termijn erbij, of eraf met een negatief aantal. */
export function schuif(dag: string, termijn: Termijn, keer = 1): string {
  const m = TERMIJN.exec(termijn); if (!m) return dag;
  const n = Number(m[1]) * keer;
  return m[2] === "m" ? plusMaanden(dag, n) : alsDag(ms(dag) + n * (m[2] === "w" ? 7 : 1) * DAG);
}
export const dagenErbij = (dag: string, n: number) => alsDag(ms(dag) + n * DAG);

export interface Loop { eind: string | null; opzeg: Termijn | ""; verlengt: Termijn | ""; opgezegd: string | null }
/**
 * opzeggen: het loopt vanzelf door, tenzij je uiterlijk op die dag opzegt. eind: het stopt vanzelf op die dag. doorlopend: de eerste periode is om en je
 * kunt nu elk moment opzeggen. voorbij: het is afgelopen.
 */
export type Stand = { wat: "geen" } | { wat: "opzeggen" | "eind"; uiterlijk: string; eind: string } | { wat: "opgezegd" | "voorbij" | "doorlopend"; eind: string };

/** Loopt het steeds maar zo kort door (per maand, per kwartaal), dan kun je na de eerste periode steeds weg en hoef je er niet meer aan te denken. */
const kort = (t: Termijn) => { const m = TERMIJN.exec(t)!; return Number(m[1]) * (m[2] === "m" ? 30 : m[2] === "w" ? 7 : 1) < 150; };
/** De eerste periode waarin je op `dag` nog kunt opzeggen. Steeds vanaf de eerste einddatum gerekend: zo blijft 31 januari ook na een korte maand de 31e. */
function periode(p: Loop, dag: string): { uiterlijk: string; eind: string } {
  for (let n = 0; ; n++) {
    const eind = p.verlengt ? schuif(p.eind!, p.verlengt, n) : p.eind!, uiterlijk = p.opzeg ? schuif(eind, p.opzeg, -1) : eind;
    if (uiterlijk >= dag || !p.verlengt || n > 1500) return { uiterlijk, eind };
  }
}
export function stand(p: Loop, vandaag: string): Stand {
  if (!p.eind) return { wat: "geen" };
  if (p.opgezegd) { const { eind } = periode(p, p.opgezegd); return { wat: eind < vandaag ? "voorbij" : "opgezegd", eind }; }
  if (!p.verlengt) return p.eind < vandaag ? { wat: "voorbij", eind: p.eind } : { wat: "eind", uiterlijk: p.eind, eind: p.eind };
  const nu = periode(p, vandaag);
  return nu.eind !== p.eind && kort(p.verlengt) ? { wat: "doorlopend", eind: p.eind } : { wat: "opzeggen", ...nu };
}

/** Wat net voorbij is, blijft nog even staan: een rekening die je vergat, of een garantie waar je net naast zit. */
const NOG = 14;
/** De dag waar het nu om gaat, als het tijd is om er iets mee te doen; anders null. `gehad`: de dag waarvoor je dat al deed. */
export function aandacht(p: Loop & { gehad: string | null }, vandaag: string, vooraf: number): string | null {
  const s = stand(p, vandaag), dag = s.wat === "opzeggen" || s.wat === "eind" ? s.uiterlijk : s.wat === "voorbij" && !p.opgezegd && dagenErbij(s.eind, NOG) >= vandaag ? s.eind : null;
  return dag && dag !== p.gehad && dagenErbij(dag, -vooraf) <= vandaag ? dag : null;
}
