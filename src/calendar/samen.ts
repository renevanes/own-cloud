/**
 * Samen plannen: zien wanneer collega's bezet zijn, een moment zoeken dat iedereen past, en een ruimte of iets anders reserveren.
 *
 * Van een ander zie je nooit wát er in de agenda staat, alleen wanneer. En dat pas als diegene het zelf aanzet; tot die tijd staat er
 * dat we het niet weten. Een reservering hangt aan een afspraak: verschuift die, dan schuift de reservering mee, en past dat niet omdat de
 * ruimte dan al bezet is, dan gaat de wijziging niet door.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, requireOwner, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { geldt } from "../beleid/index.js";
import { registreerInstelling } from "../beleid/lijst.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { getUser, listUsers } from "../users.js";
import { wegBlokken } from "../team/afwezig.js";
import { blok, raakt, staatErIn, type Blok } from "./bezet.js";
import { expand, utcToWall, validateRecurrence, wallToUtc, type EventRow } from "./recurrence.js";
import { resourceAccess } from "../delen/toegang.js";

export const SAMEN_FEATURE = "samen-plannen-v1";
registreerSoort({ id: "agenda.vrijbezet", onderdeel: "agenda", naam: "Iemand wil een afspraak met je plannen", uitleg: "En vraagt of je laat zien wanneer je bezet bent.",
  doen: ["Kies of je laat zien wanneer je bezet bent. Waar je afspraken over gaan, blijft verborgen."], knop: "Kiezen" });
registreerInstelling({ id: "vrij-bezet", naam: "Laten zien wanneer je bezet bent", icoon: "agenda", uitleg: "Anderen in deze cloud zien dan de tijden, nooit wat er in je agenda staat.", soort: "aan", vak: "delen", standaard: false });

const MIN = 60_000, DAG = 864e5, MAX_RUIMTES = 200, PER_DAG = 3, HOOGUIT = 12, VOORUIT = 400 * DAG;
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
function eis() {
  const why = runtime.featuresBlocked() ?? (runtime.featureMissing(SAMEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
  if (why) throw fout(503, why);
}
const kan = () => !runtime.featureMissing(SAMEN_FEATURE);

// ───────── Vrij of bezet ─────────

export const laatZien = (userId: number) => geldt("vrij-bezet", userId).waarde === true;
interface Bezet { bezet: Blok[]; heledag: Blok[] }
function bezetVan(userId: number, van: number, tot: number, tz: string): Bezet {
  const uit: Bezet = { bezet: [], heledag: [] };
  for (const o of staatErIn(userId, van, tot)) { const b = blok(o, tz); if (b[0] < tot && b[1] > van) uit[o.all_day ? "heledag" : "bezet"].push(b); }
  return { bezet: smelt(uit.bezet), heledag: smelt(uit.heledag) };
}
/** Tot wanneer iemand nu bezet is, als diegene dat laat zien. */
export function bezetNu(userId: number, nu: number, tz: string): number | null {
  return laatZien(userId) ? bezetVan(userId, nu, nu + DAG, tz).bezet.find(([a, b]) => a <= nu && b > nu)?.[1] ?? null : null;
}
/** Aansluitende blokken worden er één: zo is ook niet te zien hoeveel afspraken iemand heeft. */
function smelt(rij: Blok[]): Blok[] {
  const uit: Blok[] = [];
  for (const [a, b] of [...rij].sort((x, y) => x[0] - y[0])) { const l = uit.at(-1); if (l && a <= l[1]) l[1] = Math.max(l[1], b); else uit.push([a, b]); }
  return uit;
}

// ───────── Ruimtes en spullen ─────────

interface Ruimte { id: number; soort: "ruimte" | "ding"; naam: string; plekken: number | null; uitleg: string }
const alleRuimtes = () => db.prepare("SELECT id, soort, naam, plekken, uitleg FROM ruimtes ORDER BY soort DESC, naam COLLATE NOCASE, id").all() as Ruimte[];
const ruimtesBij = (eventId: number) => db.prepare("SELECT ruimte_id FROM event_ruimtes WHERE event_id = ? ORDER BY ruimte_id").pluck().all(eventId) as number[];
interface Reservering { eventId: number; door: number; van: number; tot: number }
function reserveringen(ruimte: number, van: number, tot: number, tz = "Europe/Amsterdam", behalve = 0): Reservering[] {
  const rijen = db.prepare(`SELECT e.*, r.door FROM event_ruimtes r JOIN events e ON e.id = r.event_id WHERE r.ruimte_id = ? AND e.id <> ? AND e.start < ? AND (e.rrule IS NOT NULL OR e.end > ?)`).all(ruimte, behalve, tot + 2 * DAG, van - 2 * DAG) as (EventRow & { door: number })[];
  return rijen.flatMap((e) => expand(e, van - 2 * DAG, tot + 2 * DAG).map((o) => { const [a, b] = blok(o, tz); return { eventId: e.id, door: e.door, van: a, tot: b }; }))
    .filter((r) => r.van < tot && r.tot > van).sort((a, b) => a.van - b.van);
}

/** Gooit een fout als een ruimte bij deze afspraak dan al bezet is. Draait binnen de transactie die de afspraak wijzigt, dus daarna is alles weer zoals het was. */
export function eisRuimteVrij(eventId: number) {
  if (!kan()) return;
  const ids = ruimtesBij(eventId), e = ids.length ? db.prepare("SELECT * FROM events WHERE id = ?").get(eventId) as EventRow : undefined;
  if (!e) return;
  const nu = Date.now(), tz = e.tz ?? "Europe/Amsterdam", keren = expand(e, nu, nu + VOORUIT).map((o) => blok(o, tz)).filter(([, b]) => b > nu);
  if (!keren.length) return;
  for (const id of ids) for (const r of reserveringen(id, keren[0][0], keren.at(-1)![1], tz, eventId)) if (raakt(keren, r.van, r.tot)) {
    const naam = db.prepare("SELECT naam FROM ruimtes WHERE id = ?").pluck().get(id) as string, wie = getUser(r.door)?.name ?? "iemand anders";
    const w = new Date(utcToWall(r.van, tz)).toISOString();
    throw fout(409, `${naam} is op ${w.slice(8, 10)}-${w.slice(5, 7)}-${w.slice(0, 4)} om ${w.slice(11, 16)} al bezet door ${wie}.`);
  }
}
/** Een deel van een reeks werd een eigen afspraak: de reservering gaat mee. */
export function ruimteMee(van: number, naar: number) {
  if (!kan()) return;
  if (van !== naar) db.prepare("INSERT OR IGNORE INTO event_ruimtes SELECT ?, ruimte_id, door, created FROM event_ruimtes WHERE event_id = ?").run(naar, van);
  eisRuimteVrij(naar); if (van !== naar) eisRuimteVrij(van);
}
/** Bij het terugzetten van een verwijderde afspraak: is de ruimte intussen weg, dan komt alleen de afspraak terug. */
export const metRuimtes = <T extends { id: number }>(e: T) => { const ruimtes = kan() ? ruimtesBij(e.id) : []; return ruimtes.length ? { ...e, ruimtes } : e; };
export function ruimtesTerug(eventId: number, ids: unknown, door: number) {
  if (!kan() || !Array.isArray(ids)) return;
  for (const id of ids.slice(0, 20)) if (Number.isInteger(id)) try { db.transaction(() => { zet(eventId, [...ruimtesBij(eventId), id as number], door); })(); } catch { /* intussen bezet */ }
}
function zet(eventId: number, ids: number[], door: number) {
  const wil = [...new Set(ids)], had = ruimtesBij(eventId);
  for (const id of had) if (!wil.includes(id)) db.prepare("DELETE FROM event_ruimtes WHERE event_id = ? AND ruimte_id = ?").run(eventId, id);
  for (const id of wil) if (!had.includes(id)) {
    if (!db.prepare("SELECT 1 FROM ruimtes WHERE id = ?").get(id)) throw fout(400, "Deze ruimte bestaat niet meer");
    db.prepare("INSERT INTO event_ruimtes VALUES (?,?,?,?)").run(eventId, id, door, Date.now());
  }
  eisRuimteVrij(eventId);
}

// ───────── Wegen ─────────

const nummers = (s: string | undefined, max: number) => [...new Set((s ?? "").split(",").filter(Boolean).map(Number))].filter((n) => Number.isSafeInteger(n) && n > 0).slice(0, max);
interface Vraag { mensen?: string; ruimtes?: string; van: number; tot: number; tz?: string }
const vraag = { mensen: string(400), ruimtes: string(400), van: integer(0, 8.64e15), tot: integer(0, 8.64e15), tz: string(60) };
interface Deelnemer extends Bezet { id: number; naam: string; adres: string; ik: boolean; deelt: boolean }

/** Jijzelf staat er altijd bij. Wie niet laat zien wanneer hij bezet is, staat er ook, zonder tijden. */
function deelnemers(ik: number, q: Vraag, tz: string): Deelnemer[] {
  const ids = nummers(q.mensen, 30).filter((id) => id !== ik), mag = new Map(listUsers().filter((u) => u.status === "active").map((u) => [u.id, u]));
  return [ik, ...ids].flatMap((id) => {
    const u = mag.get(id); if (!u) return [];
    const deelt = id === ik || laatZien(id);
    // Dat iemand vrij heeft, ziet het team toch al; dan plan je er niemand in.
    const weg = wegBlokken(id, q.van, q.tot, tz), b = deelt ? bezetVan(id, q.van, q.tot, tz) : { bezet: [], heledag: [] };
    return [{ id, naam: u.name, adres: u.address, ik: id === ik, deelt, heledag: b.heledag, bezet: smelt([...b.bezet, ...weg]) }];
  });
}
function lees(q: Vraag) {
  const tz = q.tz || "Europe/Amsterdam"; validateRecurrence(null, tz);
  if (q.tot <= q.van || q.tot - q.van > 62 * DAG) throw fout(400, "Kies een periode van hooguit twee maanden");
  return tz;
}

export async function samenRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);

  /** Vraagt iemand om te laten zien wanneer hij bezet is. Hooguit één keer per dag bij dezelfde persoon. */
  app.post<{ Body: { wie: number } }>("/api/agenda/samen/vraag", { schema: { body: object({ wie: integer(1) }, ["wie"]) } }, async (req) => {
    eis(); const me = uid(req), wie = req.body.wie;
    if (wie === me || !listUsers().some((u) => u.id === wie && u.status === "active")) throw fout(404, "Niet gevonden");
    checkRateLimit(`vrijbezet:${me}`, 30);
    if (!laatZien(wie)) meld(wie, "agenda.vrijbezet", { titel: `${getUser(me)?.name ?? "Iemand"} wil een afspraak met je plannen`, tekst: "Laat je zien wanneer je bezet bent? Wat er in je agenda staat, ziet niemand.", link: "instellingen/samenplannen", sleutel: `vrijbezet:${me}:${new Date().toISOString().slice(0, 10)}` });
    return { ok: true };
  });

  /** Wie en wat wanneer bezet is. */
  app.get<{ Querystring: Vraag }>("/api/agenda/samen", { schema: { querystring: object(vraag, ["van", "tot"]) } }, async (req) => {
    const q = req.query, tz = lees(q), ids = nummers(q.ruimtes, 20);
    return { mensen: deelnemers(uid(req), q, tz), ruimtes: alleRuimtes().filter((r) => ids.includes(r.id)).map((r) => ({ ...r, bezet: smelt(reserveringen(r.id, q.van, q.tot, tz).map((x): Blok => [x.van, x.tot])) })) };
  });

  /** De eerste momenten waarop iedereen kan en de gekozen ruimtes vrij zijn. Ook zonder gekozen ruimte staat erbij welke dan vrij zijn. */
  app.get<{ Querystring: Vraag & { duur: number; begin?: number; eind?: number; weekend?: boolean } }>("/api/agenda/samen/momenten", {
    schema: { querystring: object({ ...vraag, duur: integer(5, 600), begin: integer(0, 1439), eind: integer(1, 1440), weekend: { type: "boolean" } }, ["van", "tot", "duur"]) },
  }, async (req) => {
    const q = req.query, tz = lees(q), begin = q.begin ?? 540, eind = q.eind ?? 1020, duur = q.duur * MIN, ids = nummers(q.ruimtes, 20);
    const mensen = deelnemers(uid(req), q, tz), vol = mensen.flatMap((m) => m.bezet), ruimtes = alleRuimtes().map((r) => ({ id: r.id, naam: r.naam, bezet: reserveringen(r.id, q.van, q.tot, tz).map((x): Blok => [x.van, x.tot]) }));
    const vast = ruimtes.filter((r) => ids.includes(r.id)).flatMap((r) => r.bezet), momenten: { start: number; eind: number; heledag: string[]; ruimtes: number[] }[] = [];
    if (eind - begin < q.duur) throw fout(400, "Tussen begin en eind past geen afspraak");
    for (let dag = Math.floor(utcToWall(q.van, tz) / DAG) * DAG; dag < utcToWall(q.tot, tz) && momenten.length < HOOGUIT; dag += DAG) {
      if (!q.weekend && [0, 6].includes(new Date(dag).getUTCDay())) continue;
      let hier = 0;
      for (let m = Math.ceil(begin / 30) * 30; m + q.duur <= eind && hier < PER_DAG && momenten.length < HOOGUIT; m += 30) {
        const start = wallToUtc(dag + m * MIN, tz), stop = start + duur;
        if (start < q.van || stop > q.tot || utcToWall(start, tz) !== dag + m * MIN || raakt(vol, start, stop) || raakt(vast, start, stop)) continue;
        momenten.push({ start, eind: stop, heledag: mensen.filter((x) => raakt(x.heledag, start, stop)).map((x) => x.naam), ruimtes: ruimtes.filter((r) => !raakt(r.bezet, start, stop)).map((r) => r.id) });
        hier++; m += Math.max(0, Math.ceil(q.duur / 30) * 30 - 30); // niet drie keer bijna hetzelfde moment
      }
    }
    return { momenten, onbekend: mensen.filter((m) => !m.deelt).map((m) => ({ id: m.id, naam: m.naam })) };
  });

  // ───────── Ruimtes ─────────

  app.get("/api/ruimtes", async () => {
    const nu = Date.now();
    return { ruimtes: alleRuimtes().map((r) => { const rij = reserveringen(r.id, nu, nu + 7 * DAG), n = rij[0]; return { ...r, bezetTot: n && n.van <= nu ? smelt(rij.map((x): Blok => [x.van, x.tot]))[0][1] : null, straks: n && n.van > nu ? n.van : null }; }) };
  });
  /** Wie een ruimte wanneer heeft. Waarvoor blijft van diegene zelf. */
  app.get<{ Params: { id: string }; Querystring: Vraag }>("/api/ruimtes/:id", { schema: { querystring: object(vraag, ["van", "tot"]) } }, async (req) => {
    const r = alleRuimtes().find((x) => x.id === Number(req.params.id)), tz = lees(req.query); if (!r) throw fout(404, "Deze ruimte bestaat niet meer");
    return { ...r, reserveringen: reserveringen(r.id, req.query.van, req.query.tot, tz).map((x) => ({ van: x.van, tot: x.tot, door: getUser(x.door)?.name ?? "Onbekend", ik: x.door === uid(req) })) };
  });
  const velden = { soort: { enum: ["ruimte", "ding"] }, naam: { type: "string", minLength: 1, maxLength: 80 }, plekken: { anyOf: [integer(1, 10_000), { type: "null" }] }, uitleg: string(300) };
  const naamVan = (s: string) => { const n = s.trim(); if (!n) throw fout(400, "Geef een naam"); return n; };
  app.post<{ Body: Partial<Ruimte> & { naam: string } }>("/api/ruimtes", { preHandler: requireOwner, schema: { body: object(velden, ["naam"]) } }, async (req) => {
    eis(); const b = req.body;
    if ((db.prepare("SELECT COUNT(*) FROM ruimtes").pluck().get() as number) >= MAX_RUIMTES) throw fout(400, `Je kunt er hooguit ${MAX_RUIMTES} maken`);
    return { id: Number(db.prepare("INSERT INTO ruimtes (soort,naam,plekken,uitleg,created) VALUES (?,?,?,?,?)").run(b.soort ?? "ruimte", naamVan(b.naam), b.plekken ?? null, b.uitleg?.trim() ?? "", Date.now()).lastInsertRowid) };
  });
  app.patch<{ Params: { id: string }; Body: Partial<Ruimte> }>("/api/ruimtes/:id", { preHandler: requireOwner, schema: { body: object(velden) } }, async (req) => {
    eis(); const r = alleRuimtes().find((x) => x.id === Number(req.params.id)); if (!r) throw fout(404, "Deze ruimte bestaat niet meer");
    const n = { ...r, ...req.body }; db.prepare("UPDATE ruimtes SET soort=?, naam=?, plekken=?, uitleg=? WHERE id=?").run(n.soort, naamVan(n.naam), n.plekken, n.uitleg.trim(), r.id); return { ok: true };
  });
  /** De afspraken zelf blijven staan. */
  app.delete<{ Params: { id: string } }>("/api/ruimtes/:id", { preHandler: requireOwner }, async (req) => {
    eis(); db.transaction(() => { db.prepare("DELETE FROM event_ruimtes WHERE ruimte_id = ?").run(req.params.id); db.prepare("DELETE FROM ruimtes WHERE id = ?").run(req.params.id); })(); return { ok: true };
  });

  const afspraak = (req: { params: unknown }, me: number, wijzigen: boolean) => {
    const e = db.prepare("SELECT id, calendar_id FROM events WHERE id = ?").get((req.params as { id: string }).id) as { id: number; calendar_id: number } | undefined;
    if (!e || !resourceAccess("calendar", e.calendar_id, me, wijzigen)) throw fout(404, "Niet gevonden");
    return e.id;
  };
  app.get<{ Params: { id: string } }>("/api/events/:id/ruimtes", async (req) => ({ ruimtes: ruimtesBij(afspraak(req, uid(req), false)) }));
  app.put<{ Params: { id: string }; Body: { ruimtes: number[] } }>("/api/events/:id/ruimtes", { schema: { body: object({ ruimtes: list(integer(1), 20) }, ["ruimtes"]) } }, async (req) => {
    eis(); const me = uid(req), id = afspraak(req, me, true);
    db.transaction(() => zet(id, req.body.ruimtes, me))();
    return { ruimtes: ruimtesBij(id) };
  });
}
