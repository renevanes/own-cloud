/** Meldingen van een omgeving alleen op de tijden die je daarvoor koos. Wat later binnenkomt blijft in de lijst staan en komt in één bericht zodra het weer mag. */
import { utcToWall } from "../calendar/recurrence.js";
import { db } from "../db.js";
import { plekGesprek } from "../omgevingen/gesprek.js";
import { omgevingen } from "../omgevingen/index.js";
import { minuten } from "./instellingen.js";
import { soort } from "./soorten.js";

/** Mag een melding nu niet storen? `postvak` is waar de mail binnenkwam, `bericht` welke het is. Wat van je werk is, hoort bij je eerste bedrijf. */
export function vrijVanWerk(me: number, soortId: string, postvak: number | null | undefined, nu: number, tz: string, bericht?: number | null): boolean {
  const alle = omgevingen(me); if (!alle.some((o) => o.uren.aan)) return false;
  const u = (postvak ? plekGesprek(me, postvak, bericht ? db.prepare("SELECT thread_key FROM messages WHERE id = ?").pluck().get(bericht) as string | null : null) : soort(soortId)?.onderdeel === "werk" ? alle.find((o) => o.soort === "bedrijf") : undefined)?.uren;
  if (!u?.aan) return false;
  const wand = new Date(utcToWall(nu, tz)), t = wand.getUTCHours() * 60 + wand.getUTCMinutes(), dag = wand.getUTCDay(), van = minuten(u.van), tot = minuten(u.tot), op = (d: number) => u.dagen.includes((d + 7) % 7);
  return !(van < tot ? t >= van && t < tot && op(dag) : (t >= van && op(dag)) || (t < tot && op(dag - 1)));
}
