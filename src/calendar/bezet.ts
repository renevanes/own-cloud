/** Wanneer iemand iets heeft staan: eigen agenda's (ook bij Google of iCloud, als je cloud die bijhoudt) en de feestdagen die je volgt. Wat een ander met je deelt, telt niet mee. */
import { db } from "../db.js";
import { expand, wallToUtc, type EventRow, type Occurrence } from "./recurrence.js";

export type Blok = [van: number, tot: number];
const DAG = 864e5;

/** `volgt` = ook agenda's op internet die je volgt. Ruim genomen, omdat een hele dag in elke tijdzone ergens anders begint. */
export function staatErIn(userId: number, van: number, tot: number, volgt = false): Occurrence[] {
  // Twee losse vragen, elk met een eigen index: zo telt niet mee hoeveel afspraken iemand in totaal heeft (scripts/proef-team.ts).
  const agendas = db.prepare(`SELECT c.id FROM calendars c LEFT JOIN agenda_volgen v ON v.calendar_id = c.id WHERE c.user_id = ? AND (v.calendar_id IS NULL OR v.soort IN ('feestdagen','rooster') OR (v.soort = 'dienst' AND v.bron = 'eigen') OR (? AND v.soort IN ('adres','dienst')))`).pluck().all(userId, Number(volgt)) as number[];
  const rijen = agendas.flatMap((id) => [
    ...db.prepare("SELECT * FROM events WHERE calendar_id = ? AND rrule IS NULL AND end > ? AND start < ?").all(id, van - 2 * DAG, tot + 2 * DAG) as EventRow[],
    ...db.prepare("SELECT * FROM events WHERE calendar_id = ? AND rrule IS NOT NULL AND start < ?").all(id, tot + 2 * DAG) as EventRow[],
  ]);
  return rijen.flatMap((e) => expand(e, van - 2 * DAG, tot + 2 * DAG));
}
/** Een hele dag staat als datum opgeslagen; hier wordt het die dag in de tijdzone van wie kijkt. */
export const blok = (o: Occurrence, tz: string): Blok => (o.all_day ? [wallToUtc(o.occurrence_start, tz), wallToUtc(o.occurrence_end, tz)] : [o.occurrence_start, o.occurrence_end]);
export const raakt = (rij: Blok[], van: number, tot: number) => rij.some(([a, b]) => a < tot && b > van);
