/** Meldingen van een omgeving alleen op de tijden die je daarvoor koos. Wat later binnenkomt blijft in de lijst staan en komt in één bericht zodra het weer mag. */
import { utcToWall } from "../calendar/recurrence.js";
import { omgevingen, plekVan } from "../omgevingen/index.js";
import { minuten } from "./instellingen.js";
import { soort } from "./soorten.js";

/** Mag een melding nu niet storen? `postvak` is waar de mail binnenkwam. Wat van je werk is, hoort bij je eerste bedrijf. */
export function vrijVanWerk(me: number, soortId: string, postvak: number | null | undefined, nu: number, tz: string): boolean {
  const alle = omgevingen(me); if (!alle.some((o) => o.uren.aan)) return false;
  const u = (postvak ? plekVan(me, "postvak", postvak, postvak) : soort(soortId)?.onderdeel === "werk" ? alle.find((o) => o.soort === "bedrijf") : undefined)?.uren;
  if (!u?.aan) return false;
  const wand = new Date(utcToWall(nu, tz)), t = wand.getUTCHours() * 60 + wand.getUTCMinutes(), dag = wand.getUTCDay(), van = minuten(u.van), tot = minuten(u.tot), op = (d: number) => u.dagen.includes((d + 7) % 7);
  return !(van < tot ? t >= van && t < tot && op(dag) : (t >= van && op(dag)) || (t < tot && op(dag - 1)));
}
