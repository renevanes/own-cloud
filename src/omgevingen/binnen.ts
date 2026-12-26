/**
 * Iets dat er op de achtergrond bij komt, zoals bij een import: daar is geen scherm open waar het uit volgt, dus kiest iemand
 * vooraf in welke omgeving het hoort. Zonder keuze, of met je vaste omgeving, komt alles waar het altijd al kwam.
 */
import { zetInBoek } from "../contacten/boeken.js";
import { DINGEN } from "./dingen.js";
import { omgevingen, omgevingenBlocked, plekVan, zetPlek, type DingSoort, type Omgeving } from "./index.js";

/** De agenda, lijst of het adresboek waar iets nieuws in deze omgeving komt. Is er nog geen, dan komt die er nu. */
export function thuisIn(me: number, o: Omgeving, soort: DingSoort): number {
  const { lijst, maak } = DINGEN[soort], er = lijst(me).find((d) => d.nieuw && plekVan(me, soort, d.id, d.eigenaar)?.id === o.id);
  if (er) return Number(er.id);
  const id = maak!(me, o); zetPlek(me, soort, id, o.id); return id;
}
export interface Binnen { zet(soort: DingSoort, ding: number | string): void; contact(id: string): void; /** null = Mijn taken. */ lijst(): number | null }
export function binnenIn(me: number, omgeving?: number): Binnen {
  /** Steeds opnieuw: een lange import kan een omgeving overleven die intussen is weggehaald. */
  const o = () => { const x = omgeving && !omgevingenBlocked() ? omgevingen(me).find((y) => y.id === omgeving) : undefined; return x?.vast ? undefined : x; };
  return {
    zet(soort, ding) { const x = o(); if (x) zetPlek(me, soort, ding, x.id); },
    contact(id) { const x = o(), boek = x && thuisIn(me, x, "adresboek"); if (boek) zetInBoek(id, boek, me, true); },
    lijst() { const x = o(); return (x && thuisIn(me, x, "takenlijst")) || null; },
  };
}
