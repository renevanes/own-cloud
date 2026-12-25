/** Welk btw-tarief van het pakket bij een regel hoort. */
import { fout } from "../koppelingen/index.js";
import type { Boekregel, Soort } from "./index.js";

export interface Tarief { id: string; name: string; percentage: string | number | null }
const EU = /^(AT|BE|BG|CY|CZ|DE|DK|EE|EL|ES|FI|FR|HR|HU|IE|IT|LT|LU|LV|MT|PL|PT|RO|SE|SI|SK|XI)$/;
/** De tarieven zonder btw herkennen we aan hun naam; die kan iemand zelf veranderen, dus we raden niet als er niets past. */
export function kiesTarief<T extends Tarief>(lijst: T[], soort: Soort, r: Pick<Boekregel, "btw" | "land">, pakket: string): T {
  const pct = (n: number) => lijst.filter((t) => Number(t.percentage) === n), naam = (re: RegExp) => lijst.find((t) => re.test(t.name));
  const bijzonder = /verlegd|intra|binnen (?:de )?eu|buiten (?:de )?eu|export|import|reverse|vrijgesteld|geen btw|exempt/i, gewoon = (n: number) => pct(n).find((t) => !bijzonder.test(t.name));
  const buiten = /buiten (?:de )?eu|outside|export|import/i, eu = /intra|binnen (?:de )?eu|within the eu/i, geen = /vrijgesteld|geen btw|exempt|no vat/i;
  const t = r.btw === "hoog" ? gewoon(21) : r.btw === "laag" ? gewoon(9) : r.btw === "nul" ? gewoon(0) ?? naam(geen) : r.btw === "vrij" || r.btw === "geen" ? naam(geen) ?? gewoon(0) : r.btw === "export" ? naam(buiten) : r.btw === "eu" ? naam(eu)
    : soort === "inkoop" && r.land && r.land !== "NL" ? naam(EU.test(r.land) ? eu : buiten) : naam(/verlegd|reverse/i);
  if (!t) throw fout(`In ${pakket} vonden we geen btw-tarief dat hierbij past. Zet deze factuur er zelf in.`);
  return t;
}
