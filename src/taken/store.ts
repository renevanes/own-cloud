/**
 * Taken en notities: wat beide delen, en het rekenwerk van taken (volgende keer, herinneringen).
 *
 * Een datum van een taak is een kalenderdag ("2026-12-24"), geen tijdstip: die schuift dus niet als je in een andere
 * tijdzone bent. Een herinnering is wel een tijdstip; bij een herhalende taak blijft hij op dezelfde kloktijd staan.
 */
import { db } from "../db.js";
import { runtime } from "../cluster/runtime.js";
import { utcToWall, wallToUtc } from "../calendar/recurrence.js";
import { lijstLeden, stopDelen } from "../sharing.js";
import { meld } from "../meldingen/index.js";
import { eersteGrens, verlopen } from "../prullenbak.js";
import { wisTeam } from "./team.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";

export const TAKEN_FEATURE = "taken-v1";
/** Weggegooide taken en notities blijven zo lang terug te halen. */
const DAY = 864e5;
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(TAKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Taken en notities kunnen zodra alle dataservers de nieuwste versie draaien." : null);

export const REPEATS = ["", "dag", "werkdag", "week", "maand", "jaar"] as const;
export type Repeat = (typeof REPEATS)[number];

export interface TaskRow {
  id: number; user_id: number; list_id: number | null; title: string; note: string; due: string | null;
  remind_at: number | null; reminded_at: number | null; repeat: Repeat; repeat_day: number | null; tz: string;
  done_at: number | null; created: number; updated: number; deleted_at: number | null;
}

/** Een bestaande kalenderdag, als middernacht UTC. */
export function parseDay(day: string): number {
  const ms = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(`${day}T00:00:00Z`) : NaN;
  if (!Number.isFinite(ms) || formatDay(ms) !== day) throw fail(400, "Deze datum bestaat niet");
  return ms;
}
export const formatDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);
export const today = (tz: string, now = Date.now()) => formatDay(utcToWall(now, tz));
export function checkZone(tz: string): string {
  try { new Intl.DateTimeFormat("nl-NL", { timeZone: tz }); return tz; } catch { throw fail(400, "Onbekende tijdzone"); }
}

/** De eerstvolgende keer ná `after`, gerekend vanaf `due`. `day` = de dag van de maand waarmee de taak begon (31 blijft zo 31). */
export function nextDue(due: string, repeat: Repeat, after: string, day = Number(due.slice(8))): string {
  const start = parseDay(due), from = Math.max(start, parseDay(after));
  if (repeat === "dag") return formatDay(from + DAY);
  if (repeat === "week") return formatDay(start + (Math.floor((from - start) / (7 * DAY)) + 1) * 7 * DAY);
  if (repeat === "werkdag") {
    let d = from + DAY;
    while ([0, 6].includes(new Date(d).getUTCDay())) d += DAY;
    return formatDay(d);
  }
  const s = new Date(start), f = new Date(from), step = repeat === "jaar" ? 12 : 1;
  const months = (f.getUTCFullYear() - s.getUTCFullYear()) * 12 + f.getUTCMonth() - s.getUTCMonth();
  for (let n = Math.max(step, Math.floor(months / step) * step); ; n += step) {
    // Bestaat de dag niet in die maand (31 april, 29 februari), dan de laatste dag van die maand.
    const last = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + n + 1, 0));
    const d = Date.UTC(last.getUTCFullYear(), last.getUTCMonth(), Math.min(day, last.getUTCDate()));
    if (d > from) return formatDay(d);
  }
}

/** Een tijdstip evenveel kalenderdagen opschuiven, op dezelfde kloktijd (ook over zomer- en wintertijd heen). */
export function shiftDays(at: number, days: number, tz: string): number {
  return wallToUtc(utcToWall(at, tz) + days * DAY, tz);
}

/** Een taak afvinken. Een herhalende taak blijft open en gaat naar de volgende keer. */
export function complete(t: TaskRow, now = Date.now()): TaskRow {
  if (!t.repeat || !t.due) {
    db.prepare("UPDATE tasks SET done_at = ?, updated = ? WHERE id = ?").run(now, now, t.id);
  } else {
    const due = nextDue(t.due, t.repeat, today(t.tz, now), t.repeat_day ?? undefined);
    const remind = t.remind_at === null ? null : shiftDays(t.remind_at, Math.round((parseDay(due) - parseDay(t.due)) / DAY), t.tz);
    db.prepare("UPDATE tasks SET due = ?, remind_at = ?, reminded_at = NULL, updated = ? WHERE id = ?").run(due, remind, now, t.id);
  }
  return db.prepare("SELECT * FROM tasks WHERE id = ?").get(t.id) as TaskRow;
}

/** Herinneringen die nu af moeten gaan: een melding voor wie de taak doet, of anders voor die gebruiker en voor wie in die lijst mag schrijven. De telefoon heeft er zelf ook al een wekker voor gezet. */
export function drainReminders(now = Date.now()): number {
  if (!runtime.isLeader() || blocked()) return 0;
  const due = db.prepare(`SELECT id, user_id, list_id, remind_at, title, (SELECT wie FROM taak_team k WHERE k.task_id = tasks.id) AS wie FROM tasks WHERE remind_at <= ? AND reminded_at IS NULL AND done_at IS NULL AND deleted_at IS NULL
    ORDER BY remind_at LIMIT 500`).all(now) as { id: number; user_id: number; list_id: number | null; remind_at: number; title: string; wie: number | null }[];
  if (!due.length) return 0;
  db.transaction(() => { for (const t of due) db.prepare("UPDATE tasks SET reminded_at = ? WHERE id = ?").run(now, t.id); })();
  for (const t of due) for (const wie of t.wie ? [t.wie] : [t.user_id, ...lijstLeden(t.list_id)]) meld(wie, "taken.herinnering", { titel: t.title, tekst: vertaalBericht(taalVoor(wie), "Herinnering", { los: true }), vertaald: true, link: `taken/${t.id}`, sleutel: `taak:${t.id}:${t.remind_at}`, wekker: true }, now);
  return due.length;
}

export function purgeTaken(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  for (const table of ["tasks", "user_notes"]) {
    const old = db.prepare(`SELECT id, user_id, deleted_at FROM ${table} WHERE deleted_at < ?`).all(eersteGrens(now)) as { id: number; user_id: number; deleted_at: number }[];
    for (const { id } of verlopen(old, now)) db.transaction(() => { if (table === "user_notes") stopDelen("note", id); else wisTeam([id]); db.prepare(`DELETE FROM ${table} WHERE id = ?`).run(id); })();
  }
}
