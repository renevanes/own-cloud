/** Iets op een andere plek leggen en onthouden wat het was, voor losse dingen (breng.ts) en voor iets in zijn geheel (geheel.ts). */
import { db } from "../db.js";
import { omgevingen, plekVan, zetPlek, type DingSoort } from "./index.js";

/** Wat het was en wat het werd. Bij een kopie: het nieuwe nummer, en wanneer hij gemaakt is (dan zien we of er iets aan gewijzigd is). */
export type Stap = [ding: number | string, was: number, nu: number, ...rest: (number | string)[]];

export const plekNu = (me: number, soort: DingSoort, ding: number | string) => (db.prepare("SELECT omgeving_id FROM omgeving_plek WHERE user_id = ? AND soort = ? AND ding = ?").pluck().get(me, soort, String(ding)) as number | undefined) ?? 0;
/** 0 = staat nergens apart. */
export const legPlek = (me: number, soort: DingSoort, ding: number | string, omgeving: number) => { if (omgeving && omgevingen(me).some((o) => o.id === omgeving)) zetPlek(me, soort, ding, omgeving); else db.prepare("DELETE FROM omgeving_plek WHERE user_id = ? AND soort = ? AND ding = ?").run(me, soort, String(ding)); };
/** Niets te doen als het daar al hoort. */
export const naarPlek = (me: number, soort: DingSoort, id: number | string, naar: number, eigenaar?: number): Stap[] => {
  if (plekVan(me, soort, id, eigenaar)?.id === naar) return [];
  const was = plekNu(me, soort, id); zetPlek(me, soort, id, naar); return [[id, was, naar]];
};
/** false = intussen ergens anders neergezet: dan blijft het zo. */
export const plekTerug = (me: number, soort: DingSoort, [id, was, nu]: Stap) => { if (plekNu(me, soort, id) !== nu) return false; legPlek(me, soort, id, was); return true; };
