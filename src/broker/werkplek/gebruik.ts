/**
 * Welke functies mensen gebruiken, van wie in zijn cloud zelf ja zei (src/cijfers). Een cloud meldt zich met zijn eigen toegang, zodat niemand
 * anders cijfers kan insturen, maar er wordt niet bewaard welke cloud wat stuurde: alles gaat meteen op één hoop.
 */
import type { Ctx } from "../context.js";
import { UserError } from "../billing.js";
import { FUNCTIES, kent, maandVan } from "../../cijfers/lijst.js";

/** Bij minder clouds zou een getal over één klant kunnen gaan. */
export const MINSTENS = 5;

export function telGebruik(ctx: Ctx, body: any, nu = Date.now()) {
  const { maand, mensen, functies } = body ?? {}, getal = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 1 && (n as number) <= 100_000;
  if (typeof maand !== "string" || !/^\d{4}-(0[1-9]|1[0-2])$/.test(maand) || maand >= maandVan(nu) || maand < maandVan(nu - 100 * 86400_000) || !getal(mensen)) throw new UserError(400, "Deze cijfers kloppen niet");
  const rijen = Object.entries(functies && typeof functies === "object" ? functies : {});
  if (rijen.length > 200 || rijen.some(([id, n]) => !kent(id) || !getal(n) || n > mensen)) throw new UserError(400, "Deze cijfers kloppen niet");
  const erbij = ctx.db.prepare("INSERT INTO functiegebruik (maand, functie, mensen, clouds) VALUES (?, ?, ?, 1) ON CONFLICT(maand, functie) DO UPDATE SET mensen = mensen + excluded.mensen, clouds = clouds + 1");
  ctx.db.transaction(() => { erbij.run(maand, "", mensen); for (const [id, n] of rijen) erbij.run(maand, id, n as number); })();
}

/** De laatste maand met genoeg clouds. */
export function gebruikView(ctx: Ctx, t = (naam: string) => naam) {
  const m = ctx.db.prepare("SELECT maand, mensen, clouds FROM functiegebruik WHERE functie = '' AND clouds >= ? ORDER BY maand DESC LIMIT 1").get(MINSTENS) as { maand: string; mensen: number; clouds: number } | undefined;
  if (!m) return { maand: null, minstens: MINSTENS };
  const rijen = ctx.db.prepare("SELECT functie, mensen FROM functiegebruik WHERE maand = ? AND functie <> '' AND clouds >= ? ORDER BY mensen DESC, functie").all(m.maand, MINSTENS) as { functie: string; mensen: number }[];
  return { ...m, minstens: MINSTENS, functies: rijen.map((r) => ({ naam: FUNCTIES[r.functie] ? t(FUNCTIES[r.functie]) : r.functie.slice(5), pct: Math.round((r.mensen / m.mensen) * 100) })) };
}
