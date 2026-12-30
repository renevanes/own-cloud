/**
 * Pakketten zonder derde server. Valt een van twee servers uit, dan moet iets anders bevestigen dat de reserve het mag overnemen. Dat kan een kleine
 * derde server zijn (de witness), of de opslag die al bij het pakket hoort (src/cluster/opslagstem). Bij drie of meer servers met gegevens zijn er genoeg
 * om samen te beslissen, en voegt een witness niets toe.
 *
 * Zuivere regels over een pakket; de eigenaar kiest zelf (web-dienst/aanbod.js). Een pakket verandert nooit vanzelf, en de prijs ook niet: die staat
 * daarna bij Prijs en herziening, met de vergoeding die gelijk blijft (prijs/vast.ts).
 */
import { getAdapter } from "../cluster/adapters.js";
import { opslagTrede, zelfdeStad, type Stemplek } from "../cluster/opslagstem/plaats.js";
import { fromCents } from "./bedrag.js";
import type { Bundle, BundlePlacement } from "./config.js";
import type { Ctx } from "./context.js";
import { kostenVan } from "./prijs/kosten.js";

type Pakket = Pick<Bundle, "placement" | "storage">;

const metGegevens = (l: BundlePlacement[]) => l.filter((p) => p.kind === "data");
/** Beslist in dit pakket de opslag mee? Bij precies twee servers met gegevens en geen witness. */
export const opslagBeslist = (l: BundlePlacement[]) => l.length === 2 && metGegevens(l).length === 2;

const plek = (p: BundlePlacement) => ({ provider: p.provider, stad: getAdapter(p.provider)?.servers?.regions.find((r) => r.id === p.region)?.city ?? null });
/** De opslag van een klant staat bij Scaleway, in de stad van de regio. */
const opslagplekken = (b: Pakket): Stemplek[] => b.storage.map((s) => ({ provider: "scaleway", stad: getAdapter("scaleway")?.storage?.regions.find((r) => r.id === s.region)?.label ?? null }));

/**
 * Wat er weg mag vallen terwijl de cloud blijft werken: 0 niets, 1 een server, 2 ook alles in een stad, 3 ook alles bij een aanbieder. Er moet telkens
 * meer dan de helft over zijn, met een server met gegevens erbij (src/cluster/stemmers.ts).
 */
export function vangtOp(b: Pakket): 0 | 1 | 2 | 3 {
  const l = b.placement.map((p) => ({ ...plek(p), data: p.kind === "data" }));
  if (opslagBeslist(b.placement)) return opslagTrede(l, opslagplekken(b)) as 0 | 1 | 2 | 3;
  const houdt = (weg: (s: (typeof l)[number]) => boolean) => { const over = l.filter((s) => !weg(s)); return over.length > l.length / 2 && over.some((s) => s.data); };
  if (l.length < 3 || !l.every((een) => houdt((s) => s === een))) return 0;
  if (!l.every((een) => houdt((s) => s === een || zelfdeStad(s.stad, een.stad)))) return 1;
  return l.every((een) => houdt((s) => s.provider === een.provider)) ? 3 : 2;
}

/** Hetzelfde pakket zonder witness. */
const zonder = <T extends Pakket>(b: T): T => ({ ...b, placement: metGegevens(b.placement) });

/** Kan de opslag in dit pakket meebeslissen? Zo niet, dan zou bij een storing niemand het overnemen. */
export function keurScheids(b: Pakket) {
  if (opslagBeslist(b.placement) && !vangtOp(b)) throw new Error("Zonder witness beslist de opslag mee, en die staat bij Scaleway. Valt Scaleway uit, dan zijn de opslag en een van deze twee servers tegelijk weg. Zet er een witness bij, of zet beide servers bij een andere aanbieder.");
}

/** Voor het beheer: wat het scheelt als dit pakket zonder derde server kan, en wat er dan nog weg mag vallen. Null als er geen witness is. */
export function zonderDerde(ctx: Ctx, b: Bundle) {
  if (!b.placement.some((p) => p.kind === "witness") || metGegevens(b.placement).length < 2) return null;
  const straks = zonder(b), was = kostenVan(ctx, b), wordt = kostenVan(ctx, straks), kan = vangtOp(straks) > 0;
  return { kan, opslag: opslagBeslist(straks.placement), scheelt: kan && was !== null && wordt !== null ? fromCents(was - wordt) : null, nu: vangtOp(b), straks: vangtOp(straks) };
}
