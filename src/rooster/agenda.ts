/** Je eigen diensten in je agenda, in een agenda die zichzelf vult (src/calendar/volgen.ts). Weg te halen en weer aan te zetten bij Instellingen van Rooster. */
import { afStoppen, rondAf } from "../afronden.js";
import { exportIcs } from "../calendar/ics.js";
import { wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { STANDAARD } from "../calendar/tijdzone.js";
import { dienstBronnen, heeftVanzelf, roosterStraks, volgVanzelf, werkBij } from "../calendar/volgen.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { adem } from "../druk.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { parseDay } from "../taken/store.js";
import { dienstenVan, plus, type Dienst } from "./basis.js";

const METEEN = 5;
const tijd = (d: Dienst, min: number) => wallToUtc(parseDay(d.dag) + min * 6e4, STANDAARD);
dienstBronnen.rooster = (wie) => exportIcs(dienstenVan(wie, plus(dagHier(), -92), "9999").map((d): EventRow => ({ id: 0, uid: `dienst-${d.id}`, calendar_id: 0, title: d.taak || vertaalBericht(taalVoor(wie), "Werken", { los: true }), description: d.notitie || null, location: null,
  start: tijd(d, d.begin), end: tijd(d, d.eind), all_day: 0, tz: STANDAARD, rrule: null, exdates: "[]", reminder_min: null, updated: 0 })));

async function een(id: number) { const er = heeftVanzelf(id, "rooster") ?? (dienstenVan(id, dagHier(), "9999").length ? volgVanzelf(id, "rooster") : undefined); if (er) await werkBij(er); }
/**
 * Na elke wijziging. De eerste keer dat iemand een dienst krijgt, komt de agenda er vanzelf bij, behalve als die hem eerder weghaalde. Een paar
 * mensen meteen; is het een groot team, dan de rest op de achtergrond, zodat Delen niet op ieders agenda wacht.
 */
export async function agendaBij(wie: Iterable<number | null>) {
  const ids = [...new Set(wie)].filter((id): id is number => id !== null), rest = ids.slice(METEEN); for (const id of ids.slice(0, METEEN)) await een(id); if (!rest.length) return;
  roosterStraks(rest); // komt er een herstart tussen, dan doet de vaste ronde de rest
  void rondAf((async () => { for (const id of rest) { await adem(); if (afStoppen()) return; await een(id); } })()).catch((e) => console.error("rooster in de agenda:", (e as Error).message));
}
/** Wie diensten heeft en nog geen agenda ervoor: er kwam iets tussen. */
export async function agendaRonde() {
  for (const id of db.prepare("SELECT DISTINCT user_id FROM diensten WHERE dag >= ? AND user_id IS NOT NULL").pluck().all(dagHier()) as number[]) if (heeftVanzelf(id, "rooster") === undefined) { await adem(); await een(id); }
}
