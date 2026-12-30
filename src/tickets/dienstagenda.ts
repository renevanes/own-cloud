/** Iemands beurten in zijn agenda, in een agenda die zichzelf vult (src/calendar/volgen.ts). Weg te halen en weer aan te zetten bij Storingsdienst. */
import { exportIcs } from "../calendar/ics.js";
import type { EventRow } from "../calendar/recurrence.js";
import { STANDAARD } from "../calendar/tijdzone.js";
import { dienstBronnen, heeftVanzelf, stopVanzelf, volgVanzelf, werkBij } from "../calendar/volgen.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { beurten, diensten } from "./dienst.js";

const DAG = 864e5;
const van = (wie: number, nu = Date.now()) => diensten().flatMap(({ l, d }) => beurten(l, d, nu - 14 * DAG, nu + 180 * DAG).filter((b) => b.wie === wie).map((b) => ({ ...b, l })));
dienstBronnen.oproep = (wie) => exportIcs(van(wie).map((b): EventRow => ({ id: 0, uid: ["oproep", b.l.id, b.van].join("-"), calendar_id: 0, title: `${vertaalBericht(taalVoor(wie), "Storingsdienst", { los: true })} ${b.l.naam}`, description: null, location: null, start: b.van, end: b.tot, all_day: 0, tz: STANDAARD, rrule: null, exdates: "[]", reminder_min: null, updated: 0 })));

export const oproepAgendaAan = (wie: number) => heeftVanzelf(wie, "oproep") !== undefined;
/** Na elke wijziging. De eerste keer dat iemand een beurt krijgt komt de agenda er vanzelf bij, behalve als die hem eerder weghaalde. */
export async function agendaBij(wie: Iterable<number>) { for (const id of new Set(wie)) { const er = heeftVanzelf(id, "oproep") ?? (van(id).length ? volgVanzelf(id, "oproep") : undefined); if (er) await werkBij(er); } }
export async function zetOproepAgenda(wie: number, aan: boolean) { if (!aan) return stopVanzelf(wie, "oproep"); const er = volgVanzelf(wie, "oproep", true); if (er) await werkBij(er); }
