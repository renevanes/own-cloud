import { weekStart } from "/shared/weergave.js";

/** Rekenen met de dagen van taken: altijd JJJJ-MM-DD, in de tijd van dit toestel. */
const pad = (n) => String(n).padStart(2, "0");
/** De kalenderdag van een moment. */
export const dagVan = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
/** Een moment op een kalenderdag, een aantal dagen verderop. */
export const moment = (dag, plus, uur, minuut = 0) => { const [y, m, d] = dag.split("-").map(Number); return new Date(y, m - 1, d + plus, uur, minuut).getTime(); };
/** Een moment zoals een invulveld voor dag en tijd het wil: JJJJ-MM-DDTuu:mm. */
export const invoerTijd = (ms, d = new Date(ms)) => `${dagVan(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
/** De dag die zoveel dagen na `dag` komt; zonder `dag` geteld vanaf vandaag. */
export const over = (n, dag = dagVan(new Date())) => dagVan(new Date(moment(dag, n, 12)));

export function dagTekst(dag) {
  if (dag === over(0)) return "vandaag";
  if (dag === over(1)) return "morgen";
  if (dag === over(-1)) return "gisteren";
  const d = new Date(moment(dag, 0, 12));
  return d.toLocaleDateString("nl-NL", { weekday: "short", day: "numeric", month: "short", ...(d.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
}

/** Onder welk kopje een taak hoort. De week begint op de dag die je bij Weergave en regio koos. */
export function groepVan(dag) {
  if (!dag) return "Zonder datum";
  if (dag < over(0)) return "Te laat";
  if (dag === over(0)) return "Vandaag";
  if (dag === over(1)) return "Morgen";
  const eind = 6 - (new Date().getDay() - weekStart() + 7) % 7; // zoveel dagen tot de laatste dag van deze week
  return dag <= over(eind) ? "Deze week" : dag <= over(eind + 7) ? "Volgende week" : "Later";
}
