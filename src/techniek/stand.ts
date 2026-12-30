/**
 * Wie het technisch beheer doet, en hoeveel dat per maand extra mag kosten. Dit bestand leest en bewaart alleen; wat een beheerder kan staat in
 * index.ts en servers.ts.
 *
 *   techniek_grens   zoveel euro per maand mogen beheerders er in 30 dagen samen bij zetten (GRENZEN)
 *   techniek_erbij   wat ze er in die tijd bij zetten: [{ at, wie, bedrag }]
 *   techniek_wie     over wie de eigenaar al bericht kreeg
 */
import { euro, r2 } from "../cluster/costs.js";
import { getSetting, setSetting } from "../db.js";
import { regelsVan } from "../gezin/stil.js";
import { gast } from "../groepen/index.js";
import { heeftRecht, metRecht } from "../rollen/index.js";
import { OWNER_ID } from "../users.js";

export const DAG = 864e5, DAGEN = 30;
export const GRENZEN = [0, 10, 25, 50, 100], GRENS = 10;
const fout = (statusCode: number, tekst: string) => Object.assign(new Error(tekst), { statusCode });
export const lees = <T>(sleutel: string, leeg: T): T => { try { return (JSON.parse(getSetting(sleutel) || "null") as T) ?? leeg; } catch { return leeg; } };

/** Een gast van buiten en een kinderaccount nooit, ook niet als de groep waar ze in zitten dit recht heeft. */
const kan = (id: number) => !gast(id) && !regelsVan(id);
/** Mag deze persoon bij het technisch beheer? De eigenaar altijd. */
export const technisch = (id: number) => id === OWNER_ID || (heeftRecht(id, "techniek") && kan(id));
/** Iedereen die het naast de eigenaar doet. */
export const technici = () => metRecht("techniek").filter((id) => id !== OWNER_ID && kan(id));

// ───────── Wat het extra mag kosten ─────────

interface Erbij { at: number; wie: number; bedrag: number }
const erbij = (nu: number) => lees<Erbij[]>("techniek_erbij", []).filter((x) => nu - x.at < DAGEN * DAG);
export const grens = () => { const n = getSetting("techniek_grens"), g = Number(n); return n && GRENZEN.includes(g) ? g : GRENS; };
export const zetGrens = (bedrag: number) => setSetting("techniek_grens", String(bedrag));
/** Wat beheerders er in de laatste 30 dagen samen bij zetten, in euro per maand. Iets weghalen telt niet terug: dan blijft de grens een grens. */
export const gebruikt = (nu = Date.now()) => r2(erbij(nu).reduce((n, x) => n + x.bedrag, 0));
export const vrij = (nu = Date.now()) => Math.max(0, r2(grens() - gebruikt(nu)));

/**
 * Past dit nog binnen de grens? Dan telt het meteen mee; `terug` haalt het er weer af als het toch niet doorging. De eigenaar heeft geen grens.
 * Is de prijs niet bekend, dan kan het niet: anders was het geen grens.
 */
export function reserveer(wie: number, bedrag: number | null, nu = Date.now()): { terug: () => void } {
  if (wie === OWNER_ID || (bedrag !== null && bedrag <= 0)) return { terug: () => {} };
  if (bedrag === null) throw fout(409, "Wat dit kost is nu niet bekend. Probeer het later opnieuw, of vraag het de eigenaar.");
  if (r2(gebruikt(nu) + bedrag) > grens()) throw fout(403, `Dit kost ${euro(bedrag)} per maand erbij, en jij kunt er nu nog ${euro(vrij(nu))} bij zetten. Vraag de eigenaar om het te doen, of om je meer ruimte te geven.`);
  const nieuw: Erbij = { at: nu, wie, bedrag: r2(bedrag) };
  setSetting("techniek_erbij", JSON.stringify([...erbij(nu), nieuw]));
  return { terug: () => { const l = erbij(nu), i = l.findIndex((x) => x.at === nieuw.at && x.wie === wie && x.bedrag === nieuw.bedrag); if (i >= 0) setSetting("techniek_erbij", JSON.stringify(l.filter((_x, n) => n !== i))); } };
}
