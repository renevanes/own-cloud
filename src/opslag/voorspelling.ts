/**
 * Wanneer een server vol raakt. Elke server met je gegevens heeft een eigen schijf en meet zelf hoe hard hij groeit (verloop.ts); de server die als
 * eerste vol is telt. Hier alleen rekenen, zodat ook een voorstel voor een grotere server hiermee kan werken.
 */
import { houdVrij, ruimteVoor } from "../schijfruimte.js";

export interface Meting { id: string; /** Weggelaten bij de enige server. */ naam?: string; totaal: number; vrij: number; /** Zoveel bytes komen er per dag bij; weggelaten zolang dat niet bekend is. */ perDag?: number }
export interface Volste extends Meting { /** Nog zoveel dagen tot grote dingen er niet meer bij passen. */ dagen: number; /** Past wat er nog binnenkomt er niet eens bij? */ past: boolean }

/** De server die als eerste vol raakt, of null als geen enkele groeit en er niets binnenkomt. `komt`: wat er op elke server nog bij komt (onderweg.ts). */
export function eersteVol(metingen: Meting[], komt = 0): Volste | null {
  const l = metingen.flatMap((m): Volste[] => {
    const over = m.vrij - houdVrij(m.totaal) - komt;
    // Wat nog binnenkomt wacht al eerder, zodat er plek blijft voor nieuwe mail.
    if (over <= 0 || (komt > 0 && ruimteVoor(m, "oud") < komt)) return komt > 0 || m.perDag ? [{ ...m, dagen: 0, past: komt === 0 }] : [];
    return m.perDag ? [{ ...m, dagen: Math.floor(over / m.perDag), past: true }] : [];
  });
  return l.sort((a, b) => Number(a.past) - Number(b.past) || a.dagen - b.dagen || a.vrij - b.vrij)[0] ?? null;
}
