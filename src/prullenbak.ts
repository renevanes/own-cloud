/**
 * Hoe lang iets in de prullenbak blijft: bestanden, foto's, taken, notities, de kluis en back-ups van apps. Dertig dagen, of langer als jij, je groep of je cloud
 * dat kiest. Nooit korter, en eisen er twee groepen iets anders, dan telt de langste: zo is er nooit iets te vroeg weg.
 */
import { geldt } from "./beleid/index.js";
import { registreerInstelling } from "./beleid/lijst.js";

export const KORTST = 30;
const DAG = 864e5;
registreerInstelling({ id: "prullenbak", naam: "Hoe lang iets in de prullenbak blijft", icoon: "prullenbak", uitleg: "Bestanden, foto's, taken, notities, je kluis en back-ups van apps. Daarna gaan ze definitief weg. Zolang ze er staan, tellen ze mee voor je ruimte.",
  soort: "getal", vak: "bewaren", standaard: KORTST, strengst: (a: number, b: number) => Math.max(a, b), keuzes: [[30, "30 dagen"], [60, "60 dagen"], [90, "90 dagen"], [180, "Een half jaar"], [365, "Een jaar"]] });

export const bewaarDagen = (userId: number) => Math.max(KORTST, geldt("prullenbak", userId).waarde as number);
/** Wat vóór dit moment is weggegooid kan verlopen zijn; `verlopen` zegt of het dat voor deze eigenaar ook is. */
export const eersteGrens = (nu: number) => nu - KORTST * DAG;
export function verlopen<T extends { user_id: number; deleted_at: number }>(rijen: T[], nu: number): T[] {
  const dagen = new Map<number, number>();
  return rijen.filter((r) => {
    if (!dagen.has(r.user_id)) dagen.set(r.user_id, bewaarDagen(r.user_id));
    return r.deleted_at < nu - dagen.get(r.user_id)! * DAG;
  });
}
