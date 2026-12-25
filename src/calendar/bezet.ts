/** Wanneer iemand iets heeft staan: eigen agenda's en de feestdagen die je volgt. Wat een ander met je deelt, telt niet mee. */
import { db } from "../db.js";
import { expand, wallToUtc, type EventRow, type Occurrence } from "./recurrence.js";

export type Blok = [van: number, tot: number];
const DAG = 864e5;

/** `volgt` = ook agenda's op internet die je volgt. Ruim genomen, omdat een hele dag in elke tijdzone ergens anders begint. */
export function staatErIn(userId: number, van: number, tot: number, volgt = false): Occurrence[] {
  const rijen = db.prepare(`SELECT e.* FROM events e JOIN calendars c ON c.id = e.calendar_id LEFT JOIN agenda_volgen v ON v.calendar_id = c.id
    WHERE c.user_id = ? AND (v.calendar_id IS NULL OR v.soort = 'feestdagen' OR (? AND v.soort = 'adres')) AND e.start < ? AND (e.rrule IS NOT NULL OR e.end > ?)`).all(userId, Number(volgt), tot + 2 * DAG, van - 2 * DAG) as EventRow[];
  return rijen.flatMap((e) => expand(e, van - 2 * DAG, tot + 2 * DAG));
}
/** Een hele dag staat als datum opgeslagen; hier wordt het die dag in de tijdzone van wie kijkt. */
export const blok = (o: Occurrence, tz: string): Blok => (o.all_day ? [wallToUtc(o.occurrence_start, tz), wallToUtc(o.occurrence_end, tz)] : [o.occurrence_start, o.occurrence_end]);
export const raakt = (rij: Blok[], van: number, tot: number) => rij.some(([a, b]) => a < tot && b > van);
