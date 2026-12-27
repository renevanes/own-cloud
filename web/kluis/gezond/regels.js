// taal: niet vertalen, hier staat alleen rekenwerk.
/** Check-in: op welke dagen een vraag komt, welke periode daarbij hoort en hoe lang je reeks is. Overgenomen uit René Tools, zonder tijden. */
const dagVan = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const datum = (dag) => new Date(`${dag}T12:00`);
export const verder = (dag, n) => { const d = datum(dag); d.setDate(d.getDate() + n); return dagVan(d); };

/** Komt deze vraag op deze dag? 31 is in een korte maand de laatste dag. */
export function valtOp(v, dag) {
  const d = datum(dag); if (!v.maanddag) return v.dagen.includes(d.getDay() || 7);
  return d.getDate() === Math.min(v.maanddag, new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate());
}
/** De periode waar een antwoord bij hoort: een dag, of de hele maand. */
export const periode = (v, dag) => (v.maanddag ? dag.slice(0, 7) : dag);
export const sleutel = (v, dag) => `${periode(v, dag)}|${v.id}`;

/** Hoeveel keer achter elkaar ingevuld, terug vanaf vandaag. Wat vandaag nog open staat breekt de reeks niet. */
export function reeks(v, antwoorden, vandaag) {
  let n = 0;
  for (let dag = vandaag, i = 0; i < 4000; dag = verder(dag, -1), i++) {
    if (!valtOp(v, dag)) continue;
    if (antwoorden[sleutel(v, dag)]) n++; else if (dag !== vandaag) break;
  }
  return n;
}
/** De weken van een maand, van maandag tot zondag; null = een dag van een andere maand. */
export function weken(maand) {
  const [j, m] = maand.split("-").map(Number), voor = (new Date(j, m - 1, 1).getDay() + 6) % 7, laatste = new Date(j, m, 0).getDate();
  const cellen = [...Array(voor).fill(null), ...Array.from({ length: laatste }, (_, i) => `${maand}-${String(i + 1).padStart(2, "0")}`)]; while (cellen.length % 7) cellen.push(null);
  return Array.from({ length: cellen.length / 7 }, (_, i) => cellen.slice(i * 7, i * 7 + 7));
}
