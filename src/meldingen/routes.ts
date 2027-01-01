import type { FastifyInstance } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object, string } from "../apiContract.js";
import { OWNER_ID } from "../users.js";
import { vapidPublicKey } from "../push.js";
import { checkZone } from "../taken/store.js";
import { telefoonGezien } from "./bereik.js";
import { blocked, meld, OPEN_SQL, type Rij } from "./index.js";
import { bewaar, keuze, lees, STANDAARD, stilOp, stilVast, type Instellingen } from "./instellingen.js";
import { herinneringen, herinneringFotos } from "../photos/herinneringen.js";
import { onderdeelAan } from "../gebruik/index.js";
import { BELANG, ONDERDELEN, OPTIES, soort, soorten, standaard, voorWie, type Keuze, type Soort } from "./soorten.js";
import { vertaalBericht } from "../taal/berichten.js";
import { taalVoor } from "../taal/gebruiker.js";
import { detail, rechteLink } from "./details.js";
import { agendaWekkers, takenWekkers } from "./wekkers.js";

const DAY = 864e5, boolean = { type: "boolean" }, uur = { type: "string", pattern: "^([01]\\d|2[0-3]):[0-5]\\d$" };
const afzenders = list({ type: "string", maxLength: 320, pattern: "^[^@\\s]*@[^@\\s]+$" }, 100);
const keuzes = { telefoon: boolean, computer: boolean, lijst: boolean, altijd: boolean, belang: { enum: BELANG }, tijd: uur, van: { enum: ["iedereen", "contacten", "gekozen"] },
  belangrijk: afzenders, nooit: afzenders, vooraf: { ...integer(0, 40_320), type: ["integer", "null"] }, agendasUit: list(integer(1), 200) };
const fout = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });

type Wijziging = Partial<Pick<Instellingen, "aan" | "pauze" | "tonen" | "tz">> & { stil?: Partial<Instellingen["stil"]>; soort?: { id: string } & Partial<Keuze> };

export function meldingRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  const van = (userId: number, id: string): Soort => {
    const s = soort(id);
    if (!s || !voorWie(s, userId)) throw fout(404, "Deze soort melding bestaat niet");
    return s;
  };

  // ───────── De lijst ─────────

  const nieuw = (me: number) => db.prepare(`SELECT COUNT(*) FROM meldingen m WHERE m.user_id = ? AND m.lijst = 1 AND ${OPEN_SQL}`).pluck().get(me) as number;
  app.get<{ Querystring: { vanaf?: number; aantal?: number } }>("/api/meldingen", { schema: { querystring: object({ vanaf: integer(0), aantal: integer(1, 100) }) } }, async (req) => {
    const me = uid(req);
    const rijen = db.prepare(`SELECT m.*, (${OPEN_SQL}) AS open FROM meldingen m WHERE m.user_id = ? AND m.lijst = 1 ORDER BY m.id DESC LIMIT ? OFFSET ?`).all(me, req.query.aantal ?? 50, req.query.vanaf ?? 0) as (Rij & { open: number })[];
    return { nieuw: nieuw(me), totaal: db.prepare("SELECT COUNT(*) FROM meldingen WHERE user_id = ? AND lijst = 1").pluck().get(me) as number,
      items: rijen.map((r) => ({ id: r.id, soort: r.soort, onderdeel: soort(r.soort)?.onderdeel ?? "cloud", titel: r.titel, tekst: r.tekst, link: r.link, gemaakt: r.gemaakt, nieuw: !!r.open })) };
  });
  app.get("/api/meldingen/aantal", async (req) => ({ nieuw: nieuw(uid(req)) }));
  /** Je opent een melding: hij is gezien, en je krijgt terug waar hij heen gaat, met uitleg als hij niet over één ding gaat. */
  app.post<{ Params: { id: string } }>("/api/meldingen/:id/open", async (req) => {
    const r = db.prepare("SELECT * FROM meldingen WHERE id = ? AND user_id = ?").get(Number(req.params.id) || 0, uid(req)) as Rij | undefined;
    if (!r) throw fout(404, "Deze melding is er niet meer");
    if (!r.gelezen) db.prepare("UPDATE meldingen SET gelezen = ? WHERE id = ?").run(Date.now(), r.id);
    const uitleg = detail(r);
    return { link: rechteLink(r.link), soort: r.soort, ...(uitleg ? { detail: uitleg } : {}) };
  });
  app.post("/api/meldingen/gelezen", async (req) => {
    db.prepare("UPDATE meldingen SET gelezen = ? WHERE user_id = ? AND lijst = 1 AND gelezen IS NULL").run(Date.now(), uid(req));
    return { nieuw: 0 };
  });
  app.delete("/api/meldingen", async (req) => { db.prepare("DELETE FROM meldingen WHERE user_id = ? AND wacht = 0").run(uid(req)); return { nieuw: nieuw(uid(req)) }; });

  // ───────── Instellen ─────────

  const overzicht = (me: number) => {
    const { soorten: _, ...i } = lees(me), alles = lees(me);
    return { ...i, stilNu: stilOp(alles, Date.now()), stilVast: stilVast(me), blocked: blocked(), vapid: vapidPublicKey(), onderdelen: ONDERDELEN,
      soorten: soorten().filter((s) => voorWie(s, me) && (!s.deel || onderdeelAan(s.deel, me))).map((s) => ({ id: s.id, onderdeel: s.onderdeel, naam: s.naam, uitleg: s.uitleg, opties: s.opties ?? [], anders: !!alles.soorten[s.id], keuze: keuze(alles, s) })) };
  };
  app.get("/api/meldingen/instellingen", async (req) => overzicht(uid(req)));
  app.put<{ Body: Wijziging }>("/api/meldingen/instellingen", {
    schema: { body: object({ aan: boolean, pauze: integer(0), tonen: { enum: ["alles", "ontgrendeld", "niets"] }, tz: string(100),
      stil: object({ aan: boolean, van: uur, tot: uur, dagen: list(integer(0, 6), 7) }), soort: object({ id: string(60), ...keuzes }, ["id"]) }) },
  }, async (req) => {
    const me = uid(req), { soort: s, stil, ...rest } = req.body, i = lees(me);
    if (rest.tz !== undefined) checkZone(rest.tz);
    if (stil && stilVast(me)) throw fout(403, "De stille uren zijn voor je vastgezet. Vraag het aan wie je cloud beheert.");
    Object.assign(i, rest); if (stil) Object.assign(i.stil, stil, { eigen: true });
    if (s) {
      const { id, ...k } = s, d = van(me, id);
      for (const o of OPTIES) if (o in k && !d.opties?.includes(o)) throw fout(400, "Dat kan bij deze soort melding niet");
      for (const o of ["belangrijk", "nooit"] as const) if (k[o]) k[o] = [...new Set(k[o]!.map((x) => x.toLowerCase()))];
      const nu = { ...keuze(i, d), ...k }, basis = standaard(d);
      // Alleen bewaren wat afwijkt: zo krijgt ook wie niets koos later een betere standaard.
      const anders = Object.fromEntries((Object.keys(nu) as (keyof Keuze)[]).filter((x) => JSON.stringify(nu[x]) !== JSON.stringify(basis[x])).map((x) => [x, nu[x]]));
      if (Object.keys(anders).length) i.soorten[id] = anders; else delete i.soorten[id];
    }
    bewaar(me, i);
    return overzicht(me);
  });
  app.post<{ Body: { id?: string } }>("/api/meldingen/standaard", { schema: { body: object({ id: string(60) }) } }, async (req) => {
    const me = uid(req), i = lees(me);
    if (req.body?.id) delete i.soorten[van(me, req.body.id).id];
    bewaar(me, req.body?.id ? i : { ...structuredClone(STANDAARD), tz: i.tz }, { leeg: !req.body?.id });
    return overzicht(me);
  });
  app.post<{ Body: { id: string } }>("/api/meldingen/proef", { schema: { body: object({ id: string(60) }, ["id"]) } }, async (req) => {
    const me = uid(req), s = van(me, req.body.id), k = keuze(lees(me), s);
    if (!k.telefoon && !k.computer) throw fout(400, "Zet eerst Telefoon of Computer aan");
    db.prepare("DELETE FROM meldingen WHERE user_id = ? AND sleutel LIKE 'proef:%'").run(me);
    const now = Date.now();
    if (!meld(me, s.id, { vertaald: true, titel: vertaalBericht(taalVoor(me), `Proef: ${vertaalBericht(taalVoor(me), s.naam, { los: true })}`, { los: true }), tekst: vertaalBericht(taalVoor(me), "Zo ziet deze melding eruit."), link: "instellingen/meldingen", sleutel: `proef:${now}`, proef: true }, now)) throw fout(500, "De proef lukte niet");
    return { ok: true, computers: db.prepare("SELECT COUNT(*) FROM melding_apparaten WHERE user_id = ?").pluck().get(me) as number, telefoon: k.telefoon, computer: k.computer };
  });

  // ───────── Voor de toestellen ─────────

  /** Wat dit toestel nog niet liet zien. Zonder `na` (een nieuw toestel) alleen vanaf waar het begint. `open` = wat nog mag blijven staan. */
  const voor = (doel: "telefoon" | "computer") => async (req: { query: unknown }) => {
    const me = uid(req as never), i = lees(me), { na } = req.query as { na?: number };
    if (doel === "telefoon" && na !== undefined) telefoonGezien(me); // zonder `na` staan ze op die telefoon uit
    const waar = `m.user_id = ? AND m.${doel} = 1 AND ${OPEN_SQL}${doel === "telefoon" ? " AND m.wekker = 0" : ""}`;
    const rijen = na === undefined ? [] : db.prepare(`SELECT m.* FROM meldingen m WHERE ${waar} AND m.id > ? AND m.gemaakt > ? ORDER BY m.id DESC LIMIT 20`).all(me, na, Date.now() - DAY) as Rij[];
    const storing = soort("cloud.storing")!, s = keuze(i, storing);
    return {
      // Is de cloud weg, dan kan hij niets sturen: de telefoon onthoudt dit en let zelf op (Bereikbaar.java).
      // Ieder lid krijgt dezelfde waarschuwing; alleen de eigenaar opent daarna Bewaking.
      ...(doel === "telefoon" && voorWie(storing, me) ? { bewaak: { aan: i.aan && s.telefoon, belang: s.belang, naam: vertaalBericht(taalVoor(me), storing.naam), eigenaar: me === OWNER_ID } } : {}),
      laatste: (db.prepare("SELECT MAX(id) FROM meldingen WHERE user_id = ?").pluck().get(me) as number | null) ?? 0,
      open: db.prepare(`SELECT m.id FROM meldingen m WHERE ${waar} ORDER BY m.id DESC LIMIT 200`).pluck().all(me) as number[],
      nieuw: rijen.reverse().flatMap((r) => { const s = soort(r.soort); return s ? [{ id: r.id, soort: s.id, naam: vertaalBericht(taalVoor(me), s.naam, { los: true }), belang: keuze(i, s).belang, gemaakt: r.gemaakt, link: `meldingen/${r.id}`, ...tekst(i, s, r, taalVoor(me)) }] : []; }),
    };
  };
  const toestel = { schema: { querystring: object({ na: integer(0) }) } };
  app.get("/api/meldingen/telefoon", toestel, voor("telefoon"));
  app.get("/api/meldingen/computer", toestel, voor("computer"));

  /** Herinneringen van de komende maand, met je keuzes al toegepast. De telefoon zet zelf de wekker. */
  app.get("/api/meldingen/wekkers", async (req) => {
    const me = uid(req), i = lees(me), now = Date.now();
    if (!i.aan) return [];
    const alles = [...takenWekkers(me, now - DAY, now + 31 * DAY), ...agendaWekkers(me, i, now - DAY, now + 31 * DAY).filter((w) => w.begin > now - 15 * 60_000)];
    return alles.sort((a, b) => a.om - b.om).flatMap((w) => {
      const s = soort(w.soort)!, k = keuze(i, s);
      return !k.telefoon || (!k.altijd && stilOp(i, w.om)) ? [] : [{ ...w, naam: vertaalBericht(taalVoor(me), s.naam, { los: true }), belang: k.belang, ...tekst(i, s, w, taalVoor(me)) }];
    }).slice(0, 200);
  });

  /** Foto's van deze dag in eerdere jaren, voor de melding "Op deze dag". */
  app.get<{ Querystring: { dag: string } }>("/api/meldingen/toen", { schema: { querystring: object({ dag: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" } }, ["dag"]) } }, async (req) => {
    return herinneringFotos(uid(req), herinneringen(uid(req), req.query.dag));
  });
}

/** Wat er op het toestel komt te staan. verborgen = wat er op het vergrendelscherm mag staan. */
function tekst(i: Instellingen, s: Soort, r: { titel: string; tekst: string }, taal: string) {
  const kort = vertaalBericht(taal, s.kort ?? s.naam, { los: true });
  return i.tonen === "niets" ? { titel: kort, tekst: "" } : { titel: r.titel, tekst: r.tekst, ...(i.tonen === "ontgrendeld" ? { verborgen: kort } : {}) };
}
