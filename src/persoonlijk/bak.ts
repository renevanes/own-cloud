/**
 * De persoonlijke onderdelen uit René Tools. Ze staan los van elkaar en staan uit tot iemand ze aanzet (src/gebruik), maar hebben
 * allemaal hetzelfde nodig: een lijst met dingen van één persoon. Daarvoor is er één tabel in plaats van tien.
 *
 *   deel     het id uit registreerOnderdeel          soort    wat het is binnen dat deel ("zending", "bron", "instellingen")
 *   sleutel  uniek per persoon en soort, of leeg     moment   waarop de lijst gesorteerd is, nieuwste eerst
 *   kort     wat de lijst laat zien (JSON)           data     de rest, alleen opgehaald als je het opent
 *
 * Gezondheid (Check-in, CPAP, Slaappraat) staat hier bewust niet in: die staat in de Kluis, waar ook de server hem niet kan lezen.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import { onderdeelAan, requireOnderdeel } from "../gebruik/index.js";
import { listUsers } from "../users.js";
import { registreerVertrek } from "../vertrek/index.js";

export const PERSOONLIJK_FEATURE = "persoonlijk-v1";
export const MIN = 60_000, UUR = 36e5, DAG = 864e5;
export const mis = (tekst: string, statusCode = 400) => Object.assign(new Error(tekst), { statusCode });
export const blocked = () => runtime.featuresBlocked()
  ?? (runtime.featureMissing(PERSOONLIJK_FEATURE) ? "Je servers worden nog bijgewerkt. Dit kan zodra alle dataservers de nieuwste versie draaien." : null);

registreerVertrek({ id: "persoonlijk", naam: "Persoonlijke onderdelen", tabellen: ["persoonlijk"], eigen: true });

export interface Ding<T = Record<string, unknown>> { id: string; user: number; sleutel: string; moment: number; gemaakt: number; bijgewerkt: number; kort: T }
interface Rij { id: string; user_id: number; sleutel: string; moment: number; kort: string; data: string; gemaakt: number; bijgewerkt: number }
const uit = <T>(r: Rij): Ding<T> => ({ id: r.id, user: r.user_id, sleutel: r.sleutel, moment: r.moment, gemaakt: r.gemaakt, bijgewerkt: r.bijgewerkt, kort: JSON.parse(r.kort) as T });
const ZONDER_DATA = "id, user_id, sleutel, moment, kort, gemaakt, bijgewerkt";

/** Alle dingen van één soort, van één persoon. */
export function bak<T extends object>(deel: string, soort: string) {
  const waar = "user_id = ? AND deel = ? AND soort = ?";
  return {
    lijst: (userId: number, aantal = 1000) => (db.prepare(`SELECT ${ZONDER_DATA} FROM persoonlijk WHERE ${waar} ORDER BY moment DESC, id LIMIT ?`).all(userId, deel, soort, aantal) as Rij[]).map((r) => uit<T>(r)),
    /** Van iedereen, voor een ronde op de server. */
    alles: () => (db.prepare(`SELECT ${ZONDER_DATA} FROM persoonlijk WHERE deel = ? AND soort = ? ORDER BY user_id, moment`).all(deel, soort) as Rij[]).map((r) => uit<T>(r)),
    aantal: (userId: number) => db.prepare(`SELECT COUNT(*) FROM persoonlijk WHERE ${waar}`).pluck().get(userId, deel, soort) as number,
    haal(userId: number, id: string) { const r = db.prepare(`SELECT ${ZONDER_DATA} FROM persoonlijk WHERE id = ? AND ${waar}`).get(id, userId, deel, soort) as Rij | undefined; return r && uit<T>(r); },
    opSleutel(userId: number, sleutel: string) { const r = db.prepare(`SELECT ${ZONDER_DATA} FROM persoonlijk WHERE ${waar} AND sleutel = ?`).get(userId, deel, soort, sleutel) as Rij | undefined; return r && uit<T>(r); },
    data: (userId: number, id: string) => db.prepare(`SELECT data FROM persoonlijk WHERE id = ? AND ${waar}`).pluck().get(id, userId, deel, soort) as string | undefined,
    maak(userId: number, kort: T, o: { sleutel?: string; moment?: number; data?: string; id?: string } = {}): string {
      const id = o.id ?? crypto.randomBytes(9).toString("base64url"), nu = Date.now();
      db.prepare("INSERT INTO persoonlijk (id, user_id, deel, soort, sleutel, moment, kort, data, gemaakt, bijgewerkt) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
        .run(id, userId, deel, soort, o.sleutel ?? "", o.moment ?? nu, JSON.stringify(kort), o.data ?? "", nu, nu);
      return id;
    },
    /** false = het ding is intussen weg. */
    zet: (userId: number, id: string, kort: T, o: { moment?: number; data?: string; sleutel?: string } = {}) =>
      db.prepare(`UPDATE persoonlijk SET kort = ?, moment = COALESCE(?, moment), data = COALESCE(?, data), sleutel = COALESCE(?, sleutel), bijgewerkt = ? WHERE id = ? AND ${waar}`)
        .run(JSON.stringify(kort), o.moment ?? null, o.data ?? null, o.sleutel ?? null, Date.now(), id, userId, deel, soort).changes > 0,
    wis: (userId: number, id: string) => db.prepare(`DELETE FROM persoonlijk WHERE id = ? AND ${waar}`).run(id, userId, deel, soort).changes > 0,
    /** Alles van voor dit moment weg, van iedereen of van één persoon. */
    ruim: (voor: number, userId?: number) => db.prepare(`DELETE FROM persoonlijk WHERE deel = ? AND soort = ? AND moment < ?${userId === undefined ? "" : " AND user_id = ?"}`).run(deel, soort, voor, ...(userId === undefined ? [] : [userId])).changes,
  };
}

/** De instellingen van één persoon voor één deel: wat ontbreekt komt uit de standaard. */
export function instellingen<T extends object>(deel: string, standaard: T) {
  const b = bak<Partial<T>>(deel, "instellingen");
  return {
    lees: (userId: number): T => ({ ...standaard, ...b.opSleutel(userId, "1")?.kort }),
    zet(userId: number, deelVan: Partial<T>): T {
      const nu = b.opSleutel(userId, "1"), nieuw = { ...nu?.kort, ...deelVan };
      if (nu) b.zet(userId, nu.id, nieuw); else b.maak(userId, nieuw, { sleutel: "1" });
      return { ...standaard, ...nieuw };
    },
  };
}

/** Alle routes van een deel: ingelogd, het deel staat aan, en schrijven kan pas als alle servers het kennen. */
export function beschermd(app: FastifyInstance, deel: string) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", requireOnderdeel(deel));
  app.addHook("preHandler", async (req) => { const why = blocked(); if (why && req.method !== "GET") throw mis(why, 409); });
}
export const idUit = (req: FastifyRequest) => (req.params as { id: string }).id;
export const nietGevonden = () => mis("Dit staat er niet meer", 404);

/** Voor wie een ronde op de server draait: actieve mensen die dit deel aan hebben staan. */
export const gebruikersMet = (deel: string) => new Set(listUsers().filter((u) => u.status === "active" && onderdeelAan(deel, u.id)).map((u) => u.id));

/**
 * Lijst, maken, wijzigen en weghalen van een soort die geen eigen regels heeft, op /api/<deel>/<pad>. `velden` is de controle
 * (JSON-schema); `kort` maakt er de regel voor de lijst van, en `data` wat alleen bij het openen mee hoeft.
 */
export function lijstRoutes<I extends object, K extends object>(app: FastifyInstance, o: {
  deel: string; pad: string; soort: string; max: number; velden: Record<string, unknown>; verplicht?: string[]; bodyLimit?: number;
  kort: (body: I) => K; moment?: (k: K) => number; data?: (body: I) => string; vol: string; naWissel?: (userId: number) => void;
}) {
  const b = bak<K>(o.deel, o.soort), adres = `/api/${o.deel}/${o.pad}`, schema = { body: object({ id: { ...string(40), pattern: "^[A-Za-z0-9_-]{8,40}$" }, ...o.velden }, o.verplicht ?? []) };
  const toon = (d: Ding<K>) => ({ id: d.id, gemaakt: d.gemaakt, moment: d.moment, ...d.kort });
  app.get(adres, async (req) => ({ items: b.lijst(uid(req)).map(toon) }));
  // Met een id erbij komt iets terug dat je net weghaalde (Ongedaan maken).
  app.post(adres, { schema, bodyLimit: o.bodyLimit }, async (req) => {
    const ik = uid(req), { id, ...over } = req.body as { id?: string }, rest = over as I;
    if (b.aantal(ik) >= o.max) throw mis(o.vol);
    if (id && db.prepare("SELECT 1 FROM persoonlijk WHERE id = ?").get(id)) throw mis("Dit staat er al", 409);
    const kort = o.kort(rest), nieuw = b.maak(ik, kort, { id, moment: o.moment?.(kort), data: o.data?.(rest) });
    o.naWissel?.(ik);
    return toon(b.haal(ik, nieuw)!);
  });
  app.put<{ Params: { id: string } }>(`${adres}/:id`, { schema, bodyLimit: o.bodyLimit }, async (req) => {
    const ik = uid(req), body = req.body as I, kort = o.kort(body);
    if (!b.zet(ik, req.params.id, kort, { moment: o.moment?.(kort), data: o.data?.(body) })) throw nietGevonden();
    o.naWissel?.(ik);
    return toon(b.haal(ik, req.params.id)!);
  });
  app.delete<{ Params: { id: string } }>(`${adres}/:id`, async (req) => { if (!b.wis(uid(req), req.params.id)) throw nietGevonden(); o.naWissel?.(uid(req)); return { ok: true }; });
}
