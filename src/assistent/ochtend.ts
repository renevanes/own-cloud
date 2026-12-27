/**
 * Het ochtendoverzicht op Vandaag. De cloud verzamelt de feiten (afspraken, taken, mail die op je antwoord wacht) en maakt er gewone zinnen
 * van; het taalmodel mag daar daarna één verhaal van maken. Zonder model, of als dat iets schrijft wat niet klopt, zie je de feiten zelf.
 * Er wordt niets van bewaard en er gaat geen melding uit.
 */
import { db } from "../db.js";
import { expand, utcToWall, wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { calendarAccessSql, takenAccessSql } from "../delen/toegang.js";
import { inOmgevingSql } from "../omgevingen/index.js";
import { formatDay } from "../taken/store.js";
import { streek } from "../taal/index.js";
import { getUser } from "../users.js";
import { assistentgedrag } from "./gedrag.js";
import type { Soort } from "./gegevens.js";
import { ochtendTekst } from "./klaartekst.js";
import { fail } from "./motor.js";
import { wachtend, type Wachtend } from "./wachtend.js";
import { zegIn } from "./zin.js";

const DAG = 864e5;
export interface Vraagt { tz: string; taal: string; soorten: Soort[]; nu?: number; omgeving?: number; /** Agenda's die op dit toestel verborgen zijn. */ zonder?: number[] }
interface Afspraak { titel: string; start: number; eind: number; heel: boolean }
export interface Feiten { dag: string; zinnen: string[]; wacht: Wachtend[]; afspraken: Afspraak[] }

/** Wat er vandaag nog komt of nu bezig is. */
function agenda(me: number, o: Vraagt, nu: number, dag0: number): Afspraak[] {
  const eind = wallToUtc(dag0 + DAG, o.tz), zonder = new Set(o.zonder ?? []);
  const rijen = db.prepare(`SELECT e.* FROM events e JOIN calendars c ON c.id = e.calendar_id WHERE ${calendarAccessSql("e")} AND ${inOmgevingSql(me, o.omgeving, "agenda", "c.id", "c.user_id")} AND e.start < ? AND (e.end > ? OR e.rrule IS NOT NULL) ORDER BY e.start DESC LIMIT 1000`)
    .all(me, me, eind + DAG, nu - DAG) as (EventRow & { calendar_id: number })[];
  return rijen.filter((e) => !zonder.has(e.calendar_id)).flatMap((e) => {
    // Een hele dag staat in UTC en hoort dus bij de kalenderdag, niet bij het tijdstip.
    const [van, tot] = e.all_day ? [dag0, dag0 + DAG] : [nu, eind];
    // Een vakantie die al loopt en vandaag niet ophoudt, telt ook als hele dag: "tot 10:00" zou over een andere dag gaan.
    try { return expand(e, van, tot).map((k) => ({ titel: e.title, start: k.occurrence_start, eind: k.occurrence_end, heel: !!e.all_day || (k.occurrence_start <= nu && k.occurrence_end >= eind) })); } catch { return []; }
  }).sort((a, b) => a.start - b.start || a.eind - b.eind);
}

export async function feiten(me: number, o: Vraagt): Promise<Feiten> {
  const nu = o.nu ?? Date.now(), dag0 = Math.floor(utcToWall(nu, o.tz) / DAG) * DAG, dag = formatDay(dag0), zeg = zegIn(o.taal), mag = new Set(o.soorten), keuze = assistentgedrag.van(me), zinnen: string[] = [];
  const klok = (ms: number) => new Date(utcToWall(ms, o.tz)).toISOString().slice(11, 16), en = (l: string[]) => new Intl.ListFormat(streek(o.taal), { type: "conjunction" }).format(l);
  const wacht = mag.has("mail") && keuze.wacht === "ja" ? await wachtend(me, { nu, omgeving: o.omgeving }) : [];
  if (keuze.ochtend === "uit") return { dag, zinnen, wacht, afspraken: [] };

  const alles = mag.has("agenda") ? agenda(me, o, nu, dag0) : [], heel = alles.filter((a) => a.heel), los = alles.filter((a) => !a.heel), nuBezig = los.filter((a) => a.start <= nu), straks = los.filter((a) => a.start > nu);
  if (nuBezig.length) zinnen.push(zeg("Nu bezig: {0}, tot {1}.", en(nuBezig.map((a) => a.titel)), klok(Math.max(...nuBezig.map((a) => a.eind)))));
  const [a, b] = straks, z = straks.at(-1);
  if (straks.length === 1) zinnen.push(nuBezig.length ? zeg("Daarna heb je nog één afspraak: {0} om {1}.", a.titel, klok(a.start)) : zeg("Vandaag heb je één afspraak: {0} om {1}.", a.titel, klok(a.start)));
  else if (straks.length === 2) zinnen.push(zeg("Vandaag heb je nog twee afspraken: {0} om {1} en {2} om {3}.", a.titel, klok(a.start), b.titel, klok(b.start)));
  else if (z) zinnen.push(zeg("Vandaag heb je nog {0} afspraken. De eerste is {1} om {2}, de laatste {3} om {4}.", straks.length, a.titel, klok(a.start), z.titel, klok(z.start)));
  const botst = los.flatMap((x, i) => los.slice(i + 1).filter((y) => y.start < x.eind && y.eind > x.start).map((y) => [x, y]))[0];
  if (botst) zinnen.push(zeg("Let op: {0} en {1} vallen samen.", botst[0].titel, botst[1].titel));
  if (heel.length) zinnen.push(zeg("De hele dag: {0}.", en(heel.slice(0, 3).map((x) => x.titel))));

  if (mag.has("taken")) {
    const t = db.prepare(`SELECT title, due FROM tasks t WHERE ${takenAccessSql("t", true)} AND ${inOmgevingSql(me, o.omgeving, "takenlijst", "COALESCE(t.list_id, 0)", "t.user_id")} AND deleted_at IS NULL AND done_at IS NULL AND due <= ? ORDER BY due, id LIMIT 200`).all(me, me, dag) as { title: string; due: string }[], laat = t.filter((x) => x.due < dag).length;
    if (t.length === 1) zinnen.push(laat ? zeg("Eén taak is te laat: {0}.", t[0].title) : zeg("Eén taak voor vandaag: {0}.", t[0].title));
    else if (t.length) zinnen.push(laat === t.length ? zeg("Er zijn {0} taken te laat.", laat) : laat ? zeg("Er zijn {0} taken te doen, waarvan {1} te laat.", t.length, laat) : zeg("Er zijn {0} taken voor vandaag.", t.length));
  }
  const namen = [...new Set(wacht.map((w) => w.wie))];
  if (wacht.length === 1) zinnen.push(wacht[0].onderwerp ? zeg("{0} wacht op je antwoord over {1}.", namen[0], wacht[0].onderwerp) : zeg("{0} wacht op je antwoord.", namen[0]));
  else if (namen.length === 1) zinnen.push(zeg("{0} wacht op je antwoord op {1} mails.", namen[0], wacht.length));
  else if (namen.length) zinnen.push(namen.length <= 3 ? zeg("{0} wachten op je antwoord.", en(namen)) : zeg("{0}, {1} en nog {2} anderen wachten op je antwoord.", namen[0], namen[1], namen.length - 2));
  return { dag, zinnen, wacht, afspraken: straks };
}

/** Wat iemand vroeg, zonder adressen en lange nummers: die hoeven niet in een overzicht en kunnen van een oplichter zijn. */
const veilig = (t: string) => t.replace(/https?:\/\/\S+|www\.\S+|\S+@\S+/gi, "").replace(/(?:\+|\d)[\d ()-]{6,}\d/g, "").replace(/\s+/g, " ").trim().slice(0, 180);

export async function ochtend(me: number, o: Vraagt) {
  if (assistentgedrag.van(me).ochtend !== "schrijft") throw fail(409, "Het overzicht staat uit of toont alleen de feiten");
  const f = await feiten(me, o), zeg = zegIn(o.taal), nu = o.nu ?? Date.now(); if (!f.zinnen.length) throw fail(409, "Er is vandaag niets te vertellen");
  const klok = (ms: number) => new Date(utcToWall(ms, o.tz)).toISOString().slice(11, 16);
  const regels = [...f.zinnen, ...(f.afspraken.length > 2 ? f.afspraken.slice(1, 5).map((a) => `${klok(a.start)} ${a.titel}`) : []),
    // Wat een onbekende schrijft gaat niet mee; van wie je kent wel, want juist daar gaat het om.
    ...f.wacht.filter((w) => w.bekend).slice(0, 3).map((w) => zeg("{0} vraagt in een mail: {1}", w.wie, veilig(w.vraag))).filter((r) => r.length > 20)];
  const wanneer = `${new Date(nu).toLocaleDateString(streek(o.taal), { timeZone: o.tz, weekday: "long", day: "numeric", month: "long" })}, ${klok(nu)}`;
  const berichten = ochtendTekst(zeg, { naam: getUser(me)?.name.split(/\s+/)[0] || zeg("de gebruiker"), nu: wanneer, regels });
  return { berichten, max: 160, temp: 0.2, bron: `${getUser(me)?.name ?? ""}\n${wanneer}\n${regels.join("\n")}` };
}
