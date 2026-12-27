import { db } from "../db.js";
import { expand, utcToWall, wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { keuze, type Instellingen } from "./instellingen.js";
import { soort } from "./soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek } from "../taal/index.js";
import { calendarAccessSql, takenAccessSql } from "../delen/toegang.js";

/** Een herinnering met een vast moment. De telefoon zet hiervoor zelf de wekker, zodat hij ook zonder verbinding afgaat. */
export interface Wekker {
  /** begin = wanneer het zelf begint; daarna heeft herinneren geen zin meer. */
  begin: number;
  sleutel: string; soort: "agenda.herinnering" | "taken.herinnering"; om: number; titel: string; tekst: string; link: string;
  /** Taak: nummer en datum, voor "Klaar" op de melding. */
  taak?: number; datum?: string | null;
  /** Afspraak met een eigen herinnering: die geeft de agenda-app van de telefoon ook, als je agenda daarin staat. */
  eigen?: boolean;
}

const klok = (ms: number, tz: string, taal: string) => new Date(ms).toLocaleTimeString(streek(taal), { hour: "numeric", minute: "2-digit", timeZone: tz });
const DAY = 864e5;
const dagNr = (ms: number, tz: string) => Math.floor(utcToWall(ms, tz) / DAY);
/** "vandaag om 15:00", gerekend vanaf het moment van de melding. */
export function wanneer(start: number, vanaf: number, heleDag: boolean, tz: string, taal = "nl"): string {
  const dagen = (heleDag ? Math.floor(start / DAY) : dagNr(start, tz)) - dagNr(vanaf, tz);
  const dag = dagen === 0 ? "vandaag" : dagen === 1 ? "morgen" : new Date(start).toLocaleDateString(streek(taal), { weekday: "long", day: "numeric", month: "long", timeZone: heleDag ? "UTC" : tz });
  return vertaalBericht(taal, heleDag ? `${dag}, de hele dag` : `${dag} om ${klok(start, tz, taal)}`, { los: true });
}
export const hoofdletter = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Herinneringen aan afspraken van deze gebruiker, ook uit agenda's die met hem gedeeld zijn. */
export function agendaWekkers(userId: number, i: Instellingen, van: number, tot: number): Wekker[] {
  const taal = taalVoor(userId), k = keuze(i, soort("agenda.herinnering")!), uit: Wekker[] = [];
  const rijen = db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")} AND (e.reminder_min IS NOT NULL OR (? AND e.all_day = 0)) AND (e.rrule IS NOT NULL OR e.start >= ?)`)
    .all(userId, userId, k.vooraf === null ? 0 : 1, van - DAY) as EventRow[];
  for (const e of rijen) {
    if (k.agendasUit.includes(e.calendar_id)) continue;
    const vooraf = e.reminder_min ?? k.vooraf!;
    for (const o of expand(e, van - DAY, tot + vooraf * 60_000 + DAY)) {
      // Een hele dag staat in UTC; hij begint om middernacht waar jij bent.
      const begin = e.all_day ? wallToUtc(o.occurrence_start, i.tz) : o.occurrence_start, om = begin - vooraf * 60_000;
      if (om < van || om >= tot) continue;
      uit.push({ begin, sleutel: `agenda:${e.id}:${o.occurrence_start}:${vooraf}`, soort: "agenda.herinnering", om, titel: e.title, eigen: e.reminder_min !== null,
        tekst: hoofdletter(wanneer(o.occurrence_start, om, !!e.all_day, i.tz, taal)) + (e.location ? `, ${e.location}` : ""), link: `agenda/${e.id}/${o.occurrence_start}` });
    }
  }
  return uit.sort((a, b) => a.om - b.om);
}

export function takenWekkers(userId: number, van: number, tot: number): Wekker[] {
  const tekst = vertaalBericht(taalVoor(userId), "Herinnering", { los: true });
  return (db.prepare(`SELECT id, title, due, remind_at FROM tasks t WHERE ${takenAccessSql("t", true)} AND remind_at >= ? AND remind_at < ? AND done_at IS NULL AND deleted_at IS NULL ORDER BY remind_at, id LIMIT 200`)
    .all(userId, userId, van, tot) as { id: number; title: string; due: string | null; remind_at: number }[])
    .map((t) => ({ begin: t.remind_at, sleutel: `taak:${t.id}:${t.remind_at}`, soort: "taken.herinnering", om: t.remind_at, titel: t.title, tekst, link: `taken/${t.id}`, taak: t.id, datum: t.due }));
}
