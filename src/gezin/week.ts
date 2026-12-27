/** De week van iedereen bij elkaar, en wie er jarig is. */
import { expand, type EventRow } from "../calendar/recurrence.js";
import { feest, jarigen, type Jarige } from "../calendar/volgen.js";
import { db } from "../db.js";
import { plus, type Lid, type Thuis } from "./basis.js";
import { week as menu } from "./eten.js";
import { calendarAccessSql } from "../delen/toegang.js";

const DAG = 864e5;
/** Middernacht in Nederland van een kalenderdag. */
export function begin(dag: string): number {
  const utc = Date.parse(`${dag}T00:00:00Z`);
  for (const uur of [1, 2]) if (new Date(utc - uur * 36e5).toLocaleString("sv-SE", { timeZone: "Europe/Amsterdam" }) === `${dag} 00:00:00`) return utc - uur * 36e5;
  return utc;
}
const klein = (s: string) => s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "");
/**
 * Voor wie een afspraak is. Staat er een voornaam in de titel ("Zwemles Noor"), dan is hij voor die mensen; anders voor wie de
 * agenda is. Een lege lijst betekent iedereen: de afspraak staat in de agenda van het gezin. null = heeft niets met het gezin te maken.
 */
export function voorWie(titel: string, eigenaar: number, groep: number, leden: Lid[]): number[] | null {
  const woorden = new Set(klein(titel).split(/[^\p{L}\p{N}]+/u)), genoemd = leden.filter((l) => woorden.has(klein(l.naam.trim().split(/\s+/)[0]))).map((l) => l.id);
  if (genoemd.length) return genoemd;
  return eigenaar === groep ? [] : leden.some((l) => l.id === eigenaar) ? [eigenaar] : null;
}
interface Punt { id: number; titel: string; begin: number; eind: number; heleDag: boolean; plek: string; wie: number[] }
/** Alleen afspraken die de kijker ook in de eigen agenda ziet: dit scherm laat nooit meer zien dan er gedeeld is. Met `agendas` alleen uit die agenda's. */
export function weekVan(t: Thuis, van: string, n = 7, agendas?: number[]) {
  const tot = plus(van, n), a = begin(van), b = begin(tot), ruim = Math.min(a, Date.parse(`${van}T00:00:00Z`)), ver = Math.max(b, Date.parse(`${tot}T00:00:00Z`));
  const rijen = db.prepare(`SELECT e.* FROM events e WHERE ${agendas ? `e.calendar_id IN (${agendas.map(Number).join()})` : calendarAccessSql("e")} AND e.calendar_id NOT IN (SELECT calendar_id FROM agenda_volgen WHERE soort='verjaardagen')
    AND ((rrule IS NULL AND start < ? AND MAX(end, start + 1) > ?) OR (rrule IS NOT NULL AND start < ?))`).all(...(agendas ? [] : [t.ik, t.ik]), ver, ruim, ver) as EventRow[];
  const punten = rijen.flatMap((e) => { const wie = voorWie(e.title, (e as EventRow & { user_id: number }).user_id, t.id, t.leden); return wie ? expand(e, ruim, ver).map((o): Punt => ({ id: e.id, titel: e.title, begin: o.occurrence_start, eind: o.occurrence_end, heleDag: !!e.all_day, plek: e.location ?? "", wie })) : []; });
  const eten = menu(t.id, van, n);
  return Array.from({ length: n }, (_, i) => {
    const dag = plus(van, i), hier = begin(dag), daarna = begin(plus(dag, 1)), utc = Date.parse(`${dag}T00:00:00Z`);
    const items = punten.filter((p) => (p.heleDag ? p.begin < utc + DAG && Math.max(p.eind, p.begin + 1) > utc : p.begin < daarna && Math.max(p.eind, p.begin + 1) > hier));
    return { dag, eten: eten[i].naam, recept: eten[i].recept, items: items.sort((x, y) => Number(y.heleDag) - Number(x.heleDag) || x.begin - y.begin) };
  });
}
/** Wie er de komende tijd jarig is, uit de contacten die je ziet; dezelfde persoon in twee adresboeken telt één keer. */
export function feesten(ik: number, van: string, dagen = 30) {
  const a = Date.parse(`${van}T00:00:00Z`), jaar = Number(van.slice(0, 4)), gezien = new Set<string>();
  return jarigen(ik).flatMap((j: Jarige) => [jaar, jaar + 1].map((y) => ({ d: feest(j, y), y, j }))).filter((x) => x.d >= a && x.d < a + dagen * DAG).sort((x, y) => x.d - y.d)
    .flatMap(({ d, y, j }) => { const dag = new Date(d).toISOString().slice(0, 10), k = `${dag}:${klein(j.naam)}`; if (gezien.has(k)) return []; gezien.add(k); return [{ dag, naam: j.naam, contact: j.id, wordt: j.jaar && y > j.jaar ? y - j.jaar : null }]; });
}
