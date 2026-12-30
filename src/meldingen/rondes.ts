/** Meldingen die bij de klok horen: afspraken, het overzicht van je dag, foto's van toen, je opslag en wat er stil bleef. */
import { db } from "../db.js";
import { meldingenGrens } from "../bewaren.js";
import { runtime } from "../cluster/runtime.js";
import { logGezondheid } from "../centraallog/gezondheid.js";
import { expand, utcToWall, wallToUtc, type EventRow } from "../calendar/recurrence.js";
import { listUsers, OWNER_ID, storageLimit, storageUsage } from "../users.js";
import type { Check, Status } from "../health.js";
import { afgehandeld, blocked, KEEP_MS, MAX_ROWS, meld, OPEN_SQL } from "./index.js";
import { keuze, lees, minuten, stilOp, type Instellingen } from "./instellingen.js";
import { vrijVanWerk } from "./werktijd.js";
import { soort, techniek } from "./soorten.js";
import { agendaWekkers, type Wekker } from "./wekkers.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { herinneringen } from "../photos/herinneringen.js";
import { streek } from "../taal/index.js";
import { calendarAccessSql, takenAccessSql } from "../delen/toegang.js";
import { kindStil } from "../gezin/stil.js";

const DAY = 864e5, HOUR = 36e5;
const actief = () => listUsers().filter((u) => u.status === "active").map((u) => u.id);
const aantal = (n: number, een: string, meer: string) => `${n} ${n === 1 ? een : meer}`;

// ───────── Afspraken ─────────

/** Wat er de komende uren afgaat. Opnieuw uitrekenen hoeft alleen als er iets veranderde, of na een uur. */
const straks = new Map<number, { stand: string; tot: number; lijst: Wekker[] }>();
const stand = () => JSON.stringify([
  db.prepare("SELECT COUNT(*) AS n, MAX(updated) AS u, MAX(id) AS i FROM events").get(),
  db.prepare("SELECT group_concat(id || status) AS s FROM resource_shares WHERE kind = 'calendar'").get(),
  db.prepare("SELECT COUNT(*) AS n, MAX(bijgewerkt) AS u FROM melding_instellingen").get(),
]);

function agendaRonde(now: number) {
  const nu = stand();
  for (const id of actief()) {
    let s = straks.get(id);
    if (!s || s.stand !== nu || s.tot < now || s.tot > now + 2 * HOUR) straks.set(id, (s = { stand: nu, tot: now + HOUR, lijst: agendaWekkers(id, lees(id), now - 10 * 60_000, now + 2 * HOUR) }));
    // Tien minuten terug: na een herstart of een wissel van server gaat er zo niets verloren. De sleutel voorkomt dubbele.
    for (const w of s.lijst) if (w.om <= now && w.om > now - 10 * 60_000) meld(id, w.soort, { titel: w.titel, tekst: w.tekst, link: w.link, sleutel: w.sleutel, wekker: true, vertaald: true }, now);
  }
}

// ───────── Eén keer per dag ─────────

/** Middernacht van vandaag bij de gebruiker, als wandkloktijd. */
export const wandDag = (now: number, tz: string) => Math.floor(utcToWall(now, tz) / DAY) * DAY;
/** Is het gekozen tijdstip net geweest (hooguit drie uur geleden)? */
export const isTijd = (i: Instellingen, tijd: string, now: number) => {
  const na = now - wallToUtc(wandDag(now, i.tz) + minuten(tijd) * 60_000, i.tz);
  return na >= 0 && na < 3 * HOUR;
};

export function dagOverzicht(userId: number, i: Instellingen, now: number, taal = taalVoor(userId)): { titel: string; tekst: string } | null {
  const wand = wandDag(now, i.tz), van = wallToUtc(wand, i.tz), tot = wallToUtc(wand + DAY, i.tz), dag = new Date(wand).toISOString().slice(0, 10);
  const rijen = db.prepare(`SELECT e.* FROM events e WHERE ${calendarAccessSql("e")} AND e.start < ? AND (e.rrule IS NOT NULL OR e.end > ?)`).all(userId, userId, tot + DAY, van - DAY) as EventRow[];
  const items = rijen.flatMap((e) => (e.all_day ? expand(e, wand, wand + DAY) : expand(e, Math.max(van, now), tot))).sort((a, b) => b.all_day - a.all_day || a.occurrence_start - b.occurrence_start);
  const taken = db.prepare(`SELECT title FROM tasks t WHERE ${takenAccessSql("t", true)} AND due <= ? AND done_at IS NULL AND deleted_at IS NULL ORDER BY due, id`).pluck().all(userId, userId, dag) as string[];
  if (!items.length && !taken.length) return null;
  const klok = (ms: number) => new Date(ms).toLocaleTimeString(streek(taal), { hour: "numeric", minute: "2-digit", timeZone: i.tz });
  const regels = [...items.map((e) => (e.all_day ? e.title : `${klok(e.occurrence_start)} ${e.title}`)), ...taken];
  return {
    titel: vertaalBericht(taal, items.length && taken.length ? `Vandaag: ${aantal(items.length, "afspraak", "afspraken")} en ${aantal(taken.length, "taak", "taken")}`
      : `Vandaag: ${items.length ? aantal(items.length, "afspraak", "afspraken") : aantal(taken.length, "taak", "taken")}`, { los: true }),
    tekst: regels.slice(0, 5).join("\n") + (regels.length > 5 ? `\n${vertaalBericht(taal, `En nog ${regels.length - 5}`, { los: true })}` : ""),
  };
}

function dagRonde(now: number) {
  for (const id of actief()) {
    const i = lees(id), dag = new Date(wandDag(now, i.tz)).toISOString().slice(0, 10);
    const nodig = (soortId: string) => {
      const k = keuze(i, soort(soortId)!), sleutel = `${soortId}:${dag}`;
      return (k.telefoon || k.computer || k.lijst) && isTijd(i, k.tijd, now) && !db.prepare("SELECT 1 FROM meldingen WHERE user_id = ? AND sleutel = ?").get(id, sleutel) ? sleutel : null;
    };
    let sleutel = nodig("agenda.dag");
    if (sleutel) { const o = dagOverzicht(id, i, now); if (o) meld(id, "agenda.dag", { ...o, link: "vandaag", sleutel, vertaald: true }, now); }
    if ((sleutel = nodig("fotos.toen"))) {
      const jaren = herinneringen(id, dag), n = jaren.reduce((som, j) => som + j.aantal, 0);
      if (n) meld(id, "fotos.toen", { titel: "Op deze dag", tekst: `${aantal(n, "foto", "foto's")} van ${n > 1 ? "tot " : ""}${jaren.at(-1)!.geleden} jaar geleden`, link: `fotos/toen/${dag}`, sleutel }, now);
    }
  }
}

// ───────── Opslag, stille uren, opruimen ─────────

function opslagRonde(now: number) {
  const gebruik = storageUsage(), maand = new Date(now).toISOString().slice(0, 7);
  for (const id of actief()) {
    const max = storageLimit(id), n = gebruik.get(id)?.total ?? 0;
    if (max && n >= max * 0.9) meld(id, "cloud.opslag", { titel: "Je opslag raakt vol", tekst: `Je gebruikt ${Math.min(100, Math.floor((n / max) * 100))} procent van je ruimte.`, link: "instellingen/opslag", sleutel: `opslag:${maand}` }, now);
  }
}

function naStilte(now: number) {
  for (const id of db.prepare("SELECT DISTINCT user_id FROM meldingen WHERE wacht = 1").pluck().all() as number[]) {
    const i = lees(id); if (stilOp(i, now) || kindStil(id, now)) continue;
    // Van je werk wacht het tot je weer aan het werk bent; de rest komt nu.
    const alles = db.prepare("SELECT m.id, m.soort, m.bericht, (SELECT b.user_id FROM messages b WHERE b.id = m.bericht) AS postvak FROM meldingen m WHERE m.user_id = ? AND m.wacht = 1").all(id) as { id: number; soort: string; bericht: number | null; postvak: number | null }[];
    const nu = JSON.stringify(alles.filter((m) => !vrijVanWerk(id, m.soort, m.postvak, now, i.tz, m.bericht)).map((m) => m.id)); if (nu === "[]") continue;
    const rijen = db.prepare(`SELECT m.id, m.soort, m.titel, m.tekst, m.link FROM meldingen m WHERE m.id IN (SELECT value FROM json_each(?)) AND ${OPEN_SQL} ORDER BY m.id`).all(nu) as { id: number; soort: string; titel: string; tekst: string; link: string }[];
    db.prepare("UPDATE meldingen SET wacht = 0 WHERE id IN (SELECT value FROM json_each(?))").run(nu);
    if (!rijen.length) continue;
    const per = new Map<string, number>(), taal = taalVoor(id);
    for (const r of rijen) per.set(r.soort, (per.get(r.soort) ?? 0) + 1);
    meld(id, "cloud.samenvatting", rijen.length === 1 ? { titel: rijen[0].titel, tekst: rijen[0].tekst, link: `meldingen/${rijen[0].id}`, vertaald: true }
      : { titel: `${rijen.length} meldingen terwijl het stil was`, tekst: [...per].map(([s, n]) => vertaalBericht(taal, `${n} keer ${(soort(s)?.naam ?? "iets anders")}`, { los: true }).toLowerCase()).join(", "), link: "meldingen" }, now);
  }
}

export function ruimOp(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  for (const id of db.prepare("SELECT DISTINCT user_id FROM meldingen WHERE gemaakt < ?").pluck().all(now - KEEP_MS) as number[])
    db.prepare("DELETE FROM meldingen WHERE user_id = ? AND gemaakt < ?").run(id, meldingenGrens(id, now));
  for (const id of db.prepare("SELECT user_id FROM meldingen GROUP BY user_id HAVING COUNT(*) > ?").pluck().all(MAX_ROWS) as number[])
    db.prepare("DELETE FROM meldingen WHERE user_id = ? AND id NOT IN (SELECT id FROM meldingen WHERE user_id = ? ORDER BY id DESC LIMIT ?)").run(id, id, MAX_ROWS);
}

let uur = 0;
export function meldRonde(now = Date.now()) {
  if (!runtime.isLeader() || blocked()) return;
  agendaRonde(now); dagRonde(now); naStilte(now);
  if (now - uur >= HOUR || now < uur) { uur = now; opslagRonde(now); ruimOp(now); }
}

/** Wie ook iets met de uitkomst doet, zet zijn functie hierin (src/tickets/vanzelf.ts). */
export const bijGezondheid: ((eerder: Record<string, Status>, checks: Check[]) => void)[] = [];
/** Na elke gezondheidscontrole. `eerder` = de uitkomst van de vorige keer. */
export function meldGezondheid(eerder: Record<string, Status>, checks: Check[]) {
  logGezondheid(eerder, checks); for (const f of bijGezondheid) f(eerder, checks);
  const mis = checks.filter((c) => c.status === "fail");
  if (!mis.length) return afgehandeld("cloud.gezondheid");
  const nieuw = mis.filter((c) => eerder[c.id] !== "fail");
  if (!nieuw.length || !Object.keys(eerder).length) return;
  // De namen van de controles zeggen wat er goed hoort te zijn ("Genoeg servers actief"); los in een melding leest dat verkeerd om.
  const zeg = (s: string) => vertaalBericht(taalVoor(OWNER_ID), s, { los: true }), titel = "Er is iets mis met je cloud";
  for (const id of actief()) meld(id, "cloud.gezondheid", id === OWNER_ID ? { vertaald: true, titel: zeg(titel), tekst: nieuw.length > 1 ? nieuw.map((c) => zeg(c.title)).join("\n") : `${zeg(nieuw[0].title)}: ${zeg(nieuw[0].detail)}`, link: "instellingen/gezondheid" }
    : techniek.wie().includes(id) ? { titel, tekst: "Bij Technisch beheer zie je wat er is.", link: "instellingen/techniek" } : { titel, tekst: "De eigenaar van de cloud kan zien wat er is." });
}
