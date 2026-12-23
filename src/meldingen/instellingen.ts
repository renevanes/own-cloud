import { db } from "../db.js";
import { utcToWall } from "../calendar/recurrence.js";
import { standaard, type Keuze, type Soort } from "./soorten.js";

/** Wat iemand voor al zijn meldingen samen koos. Per soort bewaren we alleen wat afwijkt van de standaard. */
export interface Instellingen {
  /** Hoofdschakelaar: uit = niets op telefoon of computer; de lijst loopt gewoon door. */
  aan: boolean;
  /** Pauze tot dit moment (ms), 0 = geen pauze. */
  pauze: number;
  /** Stille uren op deze dagen (0 = zondag); een nacht hoort bij de dag waarop hij begint. */
  stil: { aan: boolean; van: string; tot: string; dagen: number[] };
  /** alles = altijd de inhoud; ontgrendeld = pas na ontgrendelen; niets = nooit, alleen wat voor melding het is. */
  tonen: "alles" | "ontgrendeld" | "niets";
  tz: string;
  soorten: Record<string, Partial<Keuze>>;
}
export const STANDAARD: Instellingen = { aan: true, pauze: 0, stil: { aan: false, van: "22:00", tot: "07:00", dagen: [0, 1, 2, 3, 4, 5, 6] }, tonen: "alles", tz: "Europe/Amsterdam", soorten: {} };

export function lees(userId: number): Instellingen {
  const data = db.prepare("SELECT data FROM melding_instellingen WHERE user_id = ?").pluck().get(userId) as string | undefined;
  if (!data) return structuredClone(STANDAARD);
  const s = JSON.parse(data) as Partial<Instellingen>;
  return { ...structuredClone(STANDAARD), ...s, stil: { ...STANDAARD.stil, ...s.stil } };
}
export function bewaar(userId: number, i: Instellingen, now = Date.now()) {
  db.prepare("INSERT INTO melding_instellingen (user_id, data, bijgewerkt) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET data=excluded.data, bijgewerkt=excluded.bijgewerkt").run(userId, JSON.stringify(i), now);
}
export const keuze = (i: Instellingen, s: Soort): Keuze => ({ ...standaard(s), ...i.soorten[s.id] });

export const minuten = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));

/** Moet het op dit moment stil blijven (pauze of stille uren)? */
export function stilOp(i: Instellingen, at: number): boolean {
  if (at < i.pauze) return true;
  if (!i.stil.aan) return false;
  const wand = new Date(utcToWall(at, i.tz)), nu = wand.getUTCHours() * 60 + wand.getUTCMinutes(), dag = wand.getUTCDay();
  const van = minuten(i.stil.van), tot = minuten(i.stil.tot), op = (d: number) => i.stil.dagen.includes((d + 7) % 7);
  if (van < tot) return nu >= van && nu < tot && op(dag);
  return (nu >= van && op(dag)) || (nu < tot && op(dag - 1));
}
