/** Meldingen van je werk alleen onder werktijd. Wat later binnenkomt blijft in de lijst staan en komt in één bericht zodra je weer begint. */
import { utcToWall } from "../calendar/recurrence.js";
import { getSetting, setSetting } from "../db.js";
import { minuten } from "./instellingen.js";
import { soort } from "./soorten.js";

export interface Werktijd {
  /** Het postvak dat voor werk is; null = je hebt geen apart postvak voor werk. */
  postvak: number | null;
  /** Dagen: 0 = zondag. Gaat de tijd over middernacht, dan hoort de nacht bij de dag waarop hij begint. */
  uren: { aan: boolean; van: string; tot: string; dagen: number[] };
}
const GEWOON: Werktijd = { postvak: null, uren: { aan: false, van: "08:00", tot: "18:00", dagen: [1, 2, 3, 4, 5] } };
const sleutel = (me: number) => `werktijd:${me}`;
export function werktijd(me: number): Werktijd {
  let w: Partial<Werktijd> = {}; try { w = JSON.parse(getSetting(sleutel(me)) ?? "{}") as Partial<Werktijd>; } catch { /* dan de gewone */ }
  return { postvak: w.postvak ?? null, uren: { ...GEWOON.uren, ...w.uren } };
}
export const bewaarWerktijd = (me: number, w: Werktijd) => setSetting(sleutel(me), JSON.stringify(w));

/** Hoort deze melding bij je werk en ben je nu vrij? `postvak` is waar de mail binnenkwam. */
export function vrijVanWerk(me: number, soortId: string, postvak: number | null | undefined, nu: number, tz: string): boolean {
  const { postvak: vak, uren: u } = werktijd(me);
  if (!u.aan || !(soort(soortId)?.onderdeel === "werk" || (vak !== null && postvak === vak))) return false;
  const wand = new Date(utcToWall(nu, tz)), t = wand.getUTCHours() * 60 + wand.getUTCMinutes(), dag = wand.getUTCDay(), van = minuten(u.van), tot = minuten(u.tot), op = (d: number) => u.dagen.includes((d + 7) % 7);
  return !(van < tot ? t >= van && t < tot && op(dag) : (t >= van && op(dag)) || (t < tot && op(dag - 1)));
}
