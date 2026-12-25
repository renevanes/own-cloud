/**
 * Een boekingspagina: wie de link heeft, kiest zelf een vrij moment in je agenda. Van je agenda is alleen te zien wanneer je kunt.
 *
 * Er gaat nooit een mail uit, ook niet als mail naar buiten openstaat: anders zou iedereen met de link jouw cloud naar een adres
 * naar keuze kunnen laten mailen. Jij krijgt een melding, en de bezoeker een eigen link om de afspraak te bekijken of af te zeggen.
 * De pagina werkt zonder scripts en alleen als delen met een link aanstaat (bestanden/linkslot.ts).
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { esc, html, linkPaginas, linksMag, linksVan, sha, zegIn } from "../bestanden/linkslot.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { meld, registreerSoort } from "../meldingen/index.js";
import { visitorKey } from "../net.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { publicBase } from "../settingsRoutes.js";
import { resourceAccess } from "../sharing.js";
import { taalVoor } from "../taal/gebruiker.js";
import { streek, taalVan } from "../taal/index.js";
import { defaultCalendar, getUser } from "../users.js";
import { exportIcs } from "./ics.js";
import { expand, utcToWall, validateRecurrence, wallToUtc, type EventRow } from "./recurrence.js";
import { magDelen } from "../gezin/kinderen.js";

export const BOEKEN_FEATURE = "boeken-v1";
registreerSoort({ id: "agenda.boeking", onderdeel: "agenda", naam: "Iemand kiest of zegt een afspraak af", uitleg: "Via je boekingspagina." });

const MIN = 60_000, DAG = 864e5, MAX_PAGINAS = 10, MAX_OPEN = 100, PER_KEER = 10;
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
function eis() {
  const why = runtime.featuresBlocked() ?? (runtime.featureMissing(BOEKEN_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);
  if (why) throw fout(503, why);
}

/** Tijden in minuten na middernacht; dagen 0 (zondag) tot en met 6. */
export interface Keuzes { duur: number; dagen: number[]; van: number; tot: number; pauze: number; vooraf: number; weken: number; plaats: string; agenda: number | null; heledag: boolean; volgt: boolean; tz: string }
export const STANDAARD: Keuzes = { duur: 30, dagen: [1, 2, 3, 4, 5], van: 9 * 60, tot: 17 * 60, pauze: 0, vooraf: 24, weken: 4, plaats: "", agenda: null, heledag: true, volgt: false, tz: "Europe/Amsterdam" };
interface Rij { id: string; user_id: number; token: string; titel: string; keuzes: string; aan: number; gemaakt: number }
const keuzesVan = (r: Rij): Keuzes => ({ ...STANDAARD, ...(JSON.parse(r.keuzes) as Partial<Keuzes>) });

/** Wanneer deze persoon bezet is, met de pauze eromheen. Eigen agenda's en de feestdagen die je volgt; wat een ander deelt, telt niet mee. */
function bezet(userId: number, k: Keuzes, van: number, tot: number): [number, number][] {
  const rijen = db.prepare(`SELECT e.* FROM events e JOIN calendars c ON c.id = e.calendar_id LEFT JOIN agenda_volgen v ON v.calendar_id = c.id
    WHERE c.user_id = ? AND (v.calendar_id IS NULL OR v.soort = 'feestdagen' OR (? AND v.soort = 'adres')) AND e.start < ? AND (e.rrule IS NOT NULL OR e.end > ?)`).all(userId, Number(k.volgt), tot + 2 * DAG, van - 2 * DAG) as EventRow[];
  return rijen.filter((e) => k.heledag || !e.all_day).flatMap((e) => expand(e, van - 2 * DAG, tot + 2 * DAG).map((o): [number, number] =>
    e.all_day ? [wallToUtc(o.occurrence_start, k.tz), wallToUtc(o.occurrence_end, k.tz)] : [o.occurrence_start - k.pauze * MIN, o.occurrence_end + k.pauze * MIN])).sort((a, b) => a[0] - b[0]);
}
/** De vrije momenten per dag (de dag als middernacht op de wandklok). */
export function vrij(userId: number, k: Keuzes, now = Date.now()): Map<number, number[]> {
  const eerste = now + k.vooraf * 60 * MIN, eind = now + k.weken * 7 * DAG, vol = bezet(userId, k, now, eind), uit = new Map<number, number[]>();
  for (let dag = Math.floor(utcToWall(eerste, k.tz) / DAG) * DAG; dag < utcToWall(eind, k.tz); dag += DAG) {
    if (!k.dagen.includes(new Date(dag).getUTCDay())) continue;
    const tijden: number[] = [];
    for (let m = k.van; m + k.duur <= k.tot; m += k.duur) {
      const start = wallToUtc(dag + m * MIN, k.tz), stop = start + k.duur * MIN;
      // Bij het ingaan van de zomertijd bestaat een uur niet.
      if (start < eerste || stop > eind || utcToWall(start, k.tz) !== dag + m * MIN) continue;
      if (!vol.some(([a, b]) => a < stop && b > start)) tijden.push(start);
    }
    if (tijden.length) uit.set(dag, tijden);
  }
  return uit;
}

export async function boekenRoutes(app: FastifyInstance) {
  await app.register(async (s) => beheer(s));
  await app.register(async (s) => paginas(s));
}

// ───────── Voor jezelf ─────────

const bool = { type: "boolean" };
const schema = { body: object({
  titel: string(100), aan: bool, duur: { enum: [10, 15, 20, 30, 45, 60, 90, 120] }, dagen: list(integer(0, 6), 7), van: integer(0, 1439), tot: integer(1, 1440), pauze: { enum: [0, 5, 10, 15, 30, 60] },
  vooraf: integer(0, 336), weken: integer(1, 12), plaats: string(200), agenda: { anyOf: [integer(1), { type: "null" }] }, heledag: bool, volgt: bool, tz: string(60),
}) };
type Body = Partial<Keuzes> & { titel?: string; aan?: boolean };
function lees(me: number, b: Body, nu: { titel: string; aan: number; keuzes: Keuzes }) {
  const { titel = nu.titel, aan = !!nu.aan, ...rest } = b, k = { ...nu.keuzes, ...rest };
  k.dagen = [...new Set(k.dagen)].sort();
  if (!titel.trim()) throw fout(400, "Geef de pagina een naam");
  if (!k.dagen.length) throw fout(400, "Kies minstens één dag");
  if (k.tot - k.van < k.duur) throw fout(400, "Tussen begin en eind past geen afspraak");
  if (k.agenda !== null && (!resourceAccess("calendar", k.agenda, me, true) || !db.prepare("SELECT 1 FROM calendars WHERE id=? AND user_id=?").get(k.agenda, me))) throw fout(400, "Kies een agenda van jezelf");
  validateRecurrence(null, k.tz);
  return { titel: titel.trim(), aan: Number(aan), keuzes: JSON.stringify(k) };
}
function beheer(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const mijn = (req: FastifyRequest, id: string) => {
    const r = db.prepare("SELECT * FROM boekingspaginas WHERE id=? AND user_id=?").get(id, uid(req)) as Rij | undefined;
    if (!r) throw fout(404, "Deze pagina bestaat niet meer");
    return r;
  };
  const toon = (req: FastifyRequest, r: Rij) => ({
    id: r.id, titel: r.titel, aan: !!r.aan, ...keuzesVan(r), url: `${publicBase(req)}/d/afspraak/${r.token}`,
    open: db.prepare("SELECT COUNT(*) FROM boekingen WHERE pagina_id=? AND afgezegd IS NULL AND eind>?").pluck().get(r.id, Date.now()) as number,
  });
  app.get("/api/boeken", async (req) => ({ linksAan: linksVan(uid(req)), linksRegel: !linksMag(uid(req)), standaard: STANDAARD, paginas: (db.prepare("SELECT * FROM boekingspaginas WHERE user_id=? ORDER BY gemaakt, id").all(uid(req)) as Rij[]).map((r) => toon(req, r)) }));
  app.post<{ Body: Body }>("/api/boeken", { schema }, async (req) => {
    eis(); magDelen(uid(req), "boeken:0", "");
    const me = uid(req), v = lees(me, req.body, { titel: "", aan: 1, keuzes: STANDAARD });
    if (!linksVan(me)) throw fout(403, "Delen met een link staat uit.");
    if ((db.prepare("SELECT COUNT(*) FROM boekingspaginas WHERE user_id=?").pluck().get(me) as number) >= MAX_PAGINAS) throw fout(400, `Je kunt hooguit ${MAX_PAGINAS} pagina's maken`);
    const id = crypto.randomUUID();
    db.prepare("INSERT INTO boekingspaginas (id,user_id,token,titel,keuzes,aan,gemaakt) VALUES (?,?,?,?,?,?,?)").run(id, me, crypto.randomBytes(16).toString("base64url"), v.titel, v.keuzes, v.aan, Date.now());
    return toon(req, mijn(req, id));
  });
  app.patch<{ Params: { id: string }; Body: Body }>("/api/boeken/:id", { schema }, async (req) => {
    eis();
    const r = mijn(req, req.params.id), v = lees(uid(req), req.body, { titel: r.titel, aan: r.aan, keuzes: keuzesVan(r) });
    db.prepare("UPDATE boekingspaginas SET titel=?, keuzes=?, aan=? WHERE id=?").run(v.titel, v.keuzes, v.aan, r.id);
    return toon(req, mijn(req, r.id));
  });
  /** De afspraken die al gemaakt zijn, blijven in je agenda staan. */
  app.delete<{ Params: { id: string } }>("/api/boeken/:id", async (req) => { eis(); db.prepare("DELETE FROM boekingspaginas WHERE id=?").run(mijn(req, req.params.id).id); return { ok: true }; });
}

// ───────── Voor wie de link heeft ─────────

const schoon = (s: unknown, max: number) => String(s ?? "").replace(/[\0-\x09\x0b-\x1f\x7f]/g, " ").trim().slice(0, max);
function paginas(app: FastifyInstance) {
  linkPaginas(app);
  type Vraag = { Params: { token: string }; Querystring: { dag?: string; tijd?: string; vanaf?: string }; Body: { tijd?: string; naam?: string; contact?: string; opmerking?: string; website?: string } };
  const quiet = { logLevel: "silent" as const };
  const WEG = "Deze link werkt niet (meer). Vraag een nieuwe aan degene die hem stuurde.";
  const actief = (userId: number) => linksVan(userId) && getUser(userId)?.status === "active";
  const vind = (req: FastifyRequest<Vraag>) => {
    checkRateLimit(`boeken:${visitorKey(req.ip)}`, 300);
    const r = /^[\w-]{22}$/.test(req.params.token) ? db.prepare("SELECT * FROM boekingspaginas WHERE token=?").get(req.params.token) as Rij | undefined : undefined;
    if (!r || !r.aan || !actief(r.user_id)) throw fout(404, WEG);
    return { r, k: keuzesVan(r), pad: `/d/afspraak/${r.token}` };
  };
  const opmaak = (reply: FastifyReply, tz: string) => {
    const taal = streek(taalVan(reply.request));
    return {
      dag: (wand: number) => new Date(wand).toLocaleDateString(taal, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }),
      tijd: (ms: number) => new Date(ms).toLocaleTimeString(taal, { hour: "2-digit", minute: "2-digit", timeZone: tz }),
    };
  };
  const kop = (reply: FastifyReply, r: Rij, k: Keuzes) => { const z = zegIn(reply); return `<h1>${esc(r.titel)}</h1><p>${z("Met")} ${esc(getUser(r.user_id)?.name ?? "")}, ${z(`${k.duur} minuten`)}${k.plaats ? `<br>${esc(k.plaats)}` : ""}</p>`; };
  const zone = (reply: FastifyReply, k: Keuzes) => `<p class="klein">${zegIn(reply)(`Tijden in de tijdzone van ${k.tz.split("/").pop()!.replaceAll("_", " ")}.`)}</p>`;

  app.get<Vraag>("/d/afspraak/:token", quiet, async (req, reply) => {
    const { r, k, pad } = vind(req), z = zegIn(reply), f = opmaak(reply, k.tz), momenten = vrij(r.user_id, k), terug = (naar: string, tekst: string) => `<p class="terug"><a href="${naar}">${z(tekst)}</a></p>`;
    const tijd = Number(req.query.tijd), dag = Number(req.query.dag);
    if (tijd) {
      const op = [...momenten].find(([, t]) => t.includes(tijd));
      if (!op) return html(reply, r.titel, `${kop(reply, r, k)}<p class="fout">${z("Dit moment is net bezet. Kies een ander moment.")}</p>${terug(pad, "Alle dagen")}`);
      return html(reply, r.titel, `${kop(reply, r, k)}<p><b>${esc(f.dag(op[0]))}, ${esc(f.tijd(tijd))}</b></p><form method="post" action="${pad}"><input type="hidden" name="tijd" value="${tijd}">
        <label>${z("Je naam")}<input name="naam" required maxlength="100" autocomplete="name"></label><label>${z("Je mailadres of telefoonnummer")}<input name="contact" required maxlength="200" autocomplete="email"></label>
        <label>${z("Waar gaat het over? (mag leeg blijven)")}<textarea name="opmerking" maxlength="1000" rows="3"></textarea></label><label class="vang" aria-hidden="true">Website<input name="website" tabindex="-1" autocomplete="off"></label>
        <button>${z("Afspraak maken")}</button></form>${terug(`${pad}?dag=${op[0]}`, "Andere tijd")}`);
    }
    if (dag && momenten.has(dag)) return html(reply, r.titel, `${kop(reply, r, k)}<p><b>${esc(f.dag(dag))}</b></p><div class="tijden">${momenten.get(dag)!.map((t) => `<a class="knop licht" href="${pad}?tijd=${t}">${esc(f.tijd(t))}</a>`).join("")}</div>${zone(reply, k)}${terug(pad, "Alle dagen")}`);
    const vanaf = Math.max(0, Math.floor(Number(req.query.vanaf)) || 0), dagen = [...momenten.keys()], blad = dagen.slice(vanaf, vanaf + PER_KEER);
    return html(reply, r.titel, `${kop(reply, r, k)}${blad.length ? `<ul class="dagen">${blad.map((d) => `<li><a href="${pad}?dag=${d}">${esc(f.dag(d))}</a></li>`).join("")}</ul>` : `<p>${z("Er is op dit moment geen vrij moment. Probeer het later nog eens.")}</p>`}
      <p class="knoppen">${vanaf ? `<a class="knop licht" href="${pad}?vanaf=${Math.max(0, vanaf - PER_KEER)}">${z("Eerder")}</a>` : ""}${vanaf + PER_KEER < dagen.length ? `<a class="knop licht" href="${pad}?vanaf=${vanaf + PER_KEER}">${z("Later")}</a>` : ""}</p>`);
  });

  app.post<Vraag>("/d/afspraak/:token", { ...quiet, bodyLimit: 8192 }, async (req, reply) => {
    const { r, k, pad } = vind(req), z = zegIn(reply), b = req.body ?? {}, naam = schoon(b.naam, 100).replace(/\s+/g, " "), contact = schoon(b.contact, 200).replace(/\s+/g, " "), tijd = Number(b.tijd);
    eis();
    if (b.website) throw fout(400, "Dit is niet gelukt. Probeer het opnieuw.");
    if (!naam || !contact) throw fout(400, "Vul je naam in, en een mailadres of telefoonnummer.");
    checkRateLimit(`boeking:${visitorKey(req.ip)}`, 5, 3600_000); checkRateLimit(`boeking:${r.id}`, 30, DAG);
    const token = crypto.randomBytes(24).toString("base64url"), now = Date.now();
    // Kijken of het nog vrij is en opslaan gaan in één keer: twee mensen krijgen nooit hetzelfde moment.
    const gelukt = db.transaction(() => {
      if (![...vrij(r.user_id, k, now).values()].some((t) => t.includes(tijd))) return false;
      if ((db.prepare("SELECT COUNT(*) FROM boekingen WHERE pagina_id=? AND afgezegd IS NULL AND eind>?").pluck().get(r.id, now) as number) >= MAX_OPEN) throw fout(429, "Er zijn al te veel afspraken gemaakt. Probeer het later nog eens.");
      const eigen = k.agenda !== null && db.prepare("SELECT 1 FROM calendars WHERE id=? AND user_id=?").get(k.agenda, r.user_id) ? k.agenda : defaultCalendar(r.user_id), nr = crypto.randomUUID(), eind = tijd + k.duur * MIN;
      db.prepare("INSERT INTO events (uid,calendar_id,title,description,location,start,end,all_day,tz,rrule,reminder_min,updated,user_id) VALUES (?,?,?,?,?,?,?,0,?,NULL,30,?,?)")
        .run(nr, eigen, `${naam}: ${r.titel}`, [contact, schoon(b.opmerking, 1000)].filter(Boolean).join("\n\n"), k.plaats || null, tijd, eind, k.tz, now, r.user_id);
      db.prepare("INSERT INTO boekingen (id,pagina_id,user_id,token_hash,uid,naam,gemaakt,eind) VALUES (?,?,?,?,?,?,?,?)").run(crypto.randomUUID(), r.id, r.user_id, sha(token), nr, naam, now, eind);
      return true;
    })();
    if (!gelukt) return html(reply.code(409), r.titel, `${kop(reply, r, k)}<p class="fout">${z("Dit moment is net bezet. Kies een ander moment.")}</p><p class="terug"><a href="${pad}">${z("Alle dagen")}</a></p>`);
    const wanneer = new Date(tijd).toLocaleString(streek(taalVoor(r.user_id)), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: k.tz });
    meld(r.user_id, "agenda.boeking", { titel: `${naam} heeft een afspraak gemaakt`, tekst: wanneer, link: "agenda", sleutel: `boeking:${sha(token).slice(0, 20)}` });
    // Pas 'gelukt' zeggen als er een tweede kopie van is.
    if (runtime.enabled && !(await runtime.waitDurable())) throw fout(503, "We konden dit nog niet zeker opslaan. Kijk over een minuut of het moment nog vrij is.");
    return reply.redirect(`/d/boeking/${token}`, 303);
  });

  const boeking = (req: FastifyRequest<{ Params: { token: string } }>) => {
    checkRateLimit(`boeken:${visitorKey(req.ip)}`, 300);
    const b = /^[\w-]{32}$/.test(req.params.token) ? db.prepare("SELECT * FROM boekingen WHERE token_hash=?").get(sha(req.params.token)) as { id: string; user_id: number; uid: string; naam: string; eind: number; afgezegd: number | null } | undefined : undefined;
    if (!b || !actief(b.user_id) || b.eind < Date.now() - 30 * DAG) throw fout(404, WEG);
    // Verzet de eigenaar de afspraak, dan staat hier de nieuwe tijd; is hij weg, dan gaat het niet door.
    return { b, e: b.afgezegd ? undefined : db.prepare("SELECT * FROM events WHERE uid=? AND user_id=?").get(b.uid, b.user_id) as EventRow | undefined };
  };
  app.get<{ Params: { token: string } }>("/d/boeking/:token", quiet, async (req, reply) => {
    const { b, e } = boeking(req), z = zegIn(reply), wie = esc(getUser(b.user_id)?.name ?? "");
    if (!e) return html(reply, z("Afspraak"), `<h1>${z(b.afgezegd ? "Je afspraak is afgezegd" : "Deze afspraak gaat niet door")}</h1><p>${z("Met")} ${wie}</p>`);
    const f = opmaak(reply, e.tz ?? "Europe/Amsterdam"), wand = Math.floor(utcToWall(e.start, e.tz ?? "Europe/Amsterdam") / DAG) * DAG;
    return html(reply, z("Afspraak"), `<h1>${z("Je afspraak staat vast")}</h1><p>${z("Met")} ${wie}<br><b>${esc(f.dag(wand))}, ${esc(f.tijd(e.start))}</b>${e.location ? `<br>${esc(e.location)}` : ""}</p>
      <p>${z("Bewaar deze pagina. Je krijgt geen mail, en hier zie je het als de afspraak verandert.")}</p><div class="knoppen"><a class="knop" href="/d/boeking/${req.params.token}/afspraak.ics">${z("In mijn agenda zetten")}</a><form method="post" action="/d/boeking/${req.params.token}"><button class="licht">${z("Afzeggen")}</button></form></div>`);
  });
  app.get<{ Params: { token: string } }>("/d/boeking/:token/afspraak.ics", quiet, async (req, reply) => {
    const { b, e } = boeking(req); if (!e) throw fout(404, "Deze afspraak gaat niet door");
    // Alleen wat de bezoeker al weet: niet wat de eigenaar er zelf bij schreef.
    return reply.type("text/calendar; charset=utf-8").header("Content-Disposition", 'attachment; filename="afspraak.ics"').send(exportIcs([{ ...e, title: `Afspraak met ${getUser(b.user_id)?.name ?? ""}`, description: null }], "Afspraak"));
  });
  app.post<{ Params: { token: string } }>("/d/boeking/:token", { ...quiet, bodyLimit: 1024 }, async (req, reply) => {
    const { b, e } = boeking(req); eis();
    if (e) {
      db.transaction(() => { db.prepare("UPDATE boekingen SET afgezegd=? WHERE id=?").run(Date.now(), b.id); db.prepare("DELETE FROM events WHERE id=?").run(e.id); })();
      meld(b.user_id, "agenda.boeking", { titel: `${b.naam} heeft de afspraak afgezegd`, tekst: new Date(e.start).toLocaleString(streek(taalVoor(b.user_id)), { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: e.tz ?? "Europe/Amsterdam" }), link: "agenda", sleutel: `afgezegd:${b.id}` });
    }
    return reply.redirect(`/d/boeking/${req.params.token}`, 303);
  });
}
