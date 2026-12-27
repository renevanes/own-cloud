/**
 * Check-in, CPAP en Slaappraat staan in de Kluis (web/kluis/gezond): alles wordt op het toestel versleuteld en de cloud kan er niet
 * bij. Hier staat alleen dat ze bestaan, en wanneer iemand een herinnering voor de check-in wil. Dus dagen en tijden, nooit een vraag
 * of antwoord. De melding zelf noemt daarom ook niets.
 */
import type { FastifyInstance } from "fastify";
import { uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { bekendeZone, STANDAARD } from "../calendar/tijdzone.js";
import { utcToWall } from "../calendar/recurrence.js";
import { runtime } from "../cluster/runtime.js";
import { registreerOnderdeel } from "../gebruik/index.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { bak, beschermd, blocked, gebruikersMet, instellingen } from "./bak.js";

const eigen = { voor: [], label: "prive", pakket: "persoonlijk", scherm: true } as const;
registreerOnderdeel({ id: "checkin", naam: "Check-in", uitleg: "Elke dag in één tik hoe het gaat, en later terugkijken.", icoon: "gezond", ...eigen,
  kan: ["Zelf de vragen en de tijden kiezen", "Terugkijken over een langere tijd"],
  gegevens: "Staat versleuteld in je Kluis. Alleen jij kunt het lezen.",
});
registreerOnderdeel({ id: "cpap", naam: "CPAP", uitleg: "Je nachten met het masker, ook uit een export van myAir. Staat versleuteld in je Kluis.", icoon: "maan", ...eigen });
registreerOnderdeel({ id: "slaappraat", naam: "Slaappraat", uitleg: "Neemt 's nachts alleen op als je iets zegt. Het scherm moet aan blijven. Staat versleuteld in je Kluis.", icoon: "geluid", ...eigen });
registreerSoort({ id: "checkin.moment", onderdeel: "persoonlijk", deel: "checkin", naam: "Tijd voor je check-in", uitleg: "Op de tijden die je in de Kluis koos.", standaard: { belang: "gewoon" }, direct: true });

/** dagen: 1 = maandag tot 7 = zondag, of maanddag: 1 tot 31 (31 is in een korte maand de laatste dag). */
interface Moment { dagen: number[]; maanddag: number; tijd: string }
interface Wekker { momenten: Moment[]; zone: string }
const DEEL = "checkin", wekker = instellingen<Wekker>(DEEL, { momenten: [], zone: STANDAARD }), rijen = bak<Wekker>(DEEL, "instellingen");

export function valtOp(m: Moment, wand: Date): boolean {
  if (!m.maanddag) return m.dagen.includes(wand.getUTCDay() || 7);
  const laatste = new Date(Date.UTC(wand.getUTCFullYear(), wand.getUTCMonth() + 1, 0)).getUTCDate();
  return wand.getUTCDate() === Math.min(m.maanddag, laatste);
}
export function checkinRonde(nu = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  const wie = gebruikersMet(DEEL); if (!wie.size) return;
  for (const d of rijen.alles()) {
    if (!wie.has(d.user)) continue;
    const wand = new Date(utcToWall(nu, d.kort.zone)), dag = wand.toISOString().slice(0, 10), minuut = wand.getUTCHours() * 60 + wand.getUTCMinutes();
    for (const m of d.kort.momenten) {
      const [u, min] = m.tijd.split(":").map(Number), laat = minuut - (u * 60 + min);
      // Was de server even weg, dan komt hij tot een half uur later nog.
      if (laat >= 0 && laat < 30 && valtOp(m, wand)) meld(d.user, "checkin.moment", { titel: "Tijd voor je check-in", tekst: "Open je Kluis om hem in te vullen.", link: "deel/checkin", sleutel: `checkin:${dag}:${m.tijd}`, eigen: true }, nu);
    }
  }
}

export function gezondheidRoutes(app: FastifyInstance) {
  beschermd(app, DEEL);
  const moment = object({ dagen: list(integer(1, 7), 7), maanddag: integer(0, 31), tijd: { ...string(5), pattern: "^([01][0-9]|2[0-3]):[0-5][0-9]$" } }, ["dagen", "maanddag", "tijd"]);
  // Onder /api/kluis, want de Kluis in de app mag nergens anders bij (KluisActivity).
  app.put<{ Body: Wekker }>("/api/kluis/checkin-wekker", { schema: { body: object({ momenten: list(moment, 20), zone: string(60) }, ["momenten", "zone"]) } }, async (req) => {
    wekker.zet(uid(req), { momenten: req.body.momenten, zone: bekendeZone(req.body.zone) ?? STANDAARD });
    return { ok: true };
  });
}
