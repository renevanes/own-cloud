/**
 * Herinneringen: je foto's van deze dag in eerdere jaren, bij Foto's, op Vandaag en in de melding "Op deze dag". Is er van de dag zelf
 * niets, dan tonen de schermen de dagen eromheen. Wat iemand niet wil terugzien (een dag, een persoon) komt nergens meer langs.
 */
import type { FastifyInstance } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { integer, list, object } from "../apiContract.js";
import { utcToWall, wallToUtc } from "../calendar/recurrence.js";
import { db, getSetting, setSetting } from "../db.js";
import { lees } from "../meldingen/instellingen.js";
import { taalVan } from "../taal/index.js";
import { plekVan } from "./plaatsen.js";
import { LIST_COLS } from "./store.js";
import { inOmgevingSql } from "../omgevingen/index.js";

const DAY = 864e5, ROND = 3;
interface Keuzes { uit: boolean; dagen: string[]; personen: number[] }
const sleutel = (me: number) => `herinneringen:${me}`;
export function keuzesVan(me: number): Keuzes {
  let k: Partial<Keuzes> = {}; try { k = JSON.parse(getSetting(sleutel(me)) || "{}"); } catch { /* zoals standaard */ }
  return { uit: !!k.uit, dagen: k.dagen ?? [], personen: k.personen ?? [] };
}

/** De dag (JJJJ-MM-DD) in elk eerder jaar, met `rond` dagen ervoor en erna, als tijdstippen. */
function jaren(dag: string, tz: string, rond: number) {
  const [jaar, maand, d] = dag.split("-").map(Number), uit: { jaar: number; van: number; tot: number }[] = [];
  for (let j = jaar - 1; j >= Math.max(1990, jaar - 40); j--) {
    const wand = Date.UTC(j, maand - 1, d);
    if (new Date(wand).getUTCDate() === d) uit.push({ jaar: j, van: wallToUtc(wand - rond * DAY, tz), tot: wallToUtc(wand + (rond + 1) * DAY, tz) }); // 29 februari
  }
  return uit;
}
/** Voorwaarde op photos: wat iemand wil terugzien. Een schermafbeelding is geen herinnering. */
function zichtbaar(me: number, tz: string, omgeving?: number) {
  const k = keuzesVan(me), params: unknown[] = [me];
  let sql = "user_id = ? AND deleted_at IS NULL AND filename NOT LIKE 'Screenshot%' AND filename NOT LIKE 'Schermafbeelding%'";
  sql += ` AND ${inOmgevingSql(me, omgeving, "foto", "photos.id")}`;
  for (const dag of k.dagen) { const wand = Date.parse(dag); sql += " AND NOT (taken_at >= ? AND taken_at < ?)"; params.push(wallToUtc(wand, tz), wallToUtc(wand + DAY, tz)); }
  if (k.personen.length) { sql += " AND id NOT IN (SELECT photo_id FROM faces WHERE user_id = ? AND person_id IN (SELECT value FROM json_each(?)))"; params.push(me, JSON.stringify(k.personen)); }
  return { sql, params };
}

export interface Herinnering { jaar: number; geleden: number; van: number; tot: number; aantal: number; eerste: number }
/** Per eerder jaar hoeveel foto's er zijn, het laatste jaar eerst. */
export function herinneringen(me: number, dag: string, rond = 0, omgeving?: number): Herinnering[] {
  const { tz } = lees(me), z = zichtbaar(me, tz, omgeving), tel = db.prepare(`SELECT COUNT(*) AS aantal, MIN(taken_at) AS eerste FROM photos WHERE ${z.sql} AND taken_at >= ? AND taken_at < ?`);
  return jaren(dag, tz, rond).map((j) => ({ ...j, geleden: Number(dag.slice(0, 4)) - j.jaar, ...(tel.get(...z.params, j.van, j.tot) as { aantal: number; eerste: number }) })).filter((j) => j.aantal);
}
/** De dag zelf, of anders de dagen eromheen. */
function gekozen(me: number, dag: string, omgeving?: number) { const zelf = herinneringen(me, dag, 0, omgeving); return zelf.length ? { rond: false, items: zelf } : { rond: true, items: herinneringen(me, dag, ROND, omgeving) }; }

/** De foto's zelf, op volgorde van de dag; van één jaar of van alle jaren. */
export function herinneringFotos(me: number, items: Herinnering[], omgeving?: number) {
  const z = zichtbaar(me, lees(me).tz, omgeving), haal = db.prepare(`SELECT ${LIST_COLS} FROM photos WHERE ${z.sql} AND taken_at >= ? AND taken_at < ? ORDER BY taken_at, id LIMIT 200`);
  return items.flatMap((j) => haal.all(...z.params, j.van, j.tot)).slice(0, 500);
}

export function herinneringRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  const DAG = { type: "string", pattern: "^\\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\\d|3[01])$" };
  app.get<{ Querystring: { dag: string; omgeving?: number } }>("/api/photos/herinneringen", { schema: { querystring: object({ dag: DAG, omgeving: integer(0) }, ["dag"]) } }, async (req) => {
    const me = uid(req), k = keuzesVan(me), { tz } = lees(me), taal = taalVan(req); if (k.uit) return { rond: false, items: [], keuzes: k };
    const { rond, items } = gekozen(me, req.query.dag, req.query.omgeving), z = zichtbaar(me, tz, req.query.omgeving);
    // Op de voorkant een favoriet, anders een gewone foto uit het midden van de dag.
    const voor = db.prepare(`SELECT id, lat, lon, taken_at, (SELECT b.gewijzigd FROM foto_bewerkingen b WHERE b.photo_id = photos.id) AS bewerkt FROM photos WHERE ${z.sql} AND taken_at >= ? AND taken_at < ? AND thumb_path IS NOT NULL ORDER BY is_favorite DESC, is_video, ABS(taken_at - ?) LIMIT 1`);
    const plek = db.prepare(`SELECT lat, lon FROM photos WHERE ${z.sql} AND taken_at >= ? AND taken_at < ? AND lat IS NOT NULL AND lon IS NOT NULL AND (lat <> 0 OR lon <> 0) ORDER BY ABS(taken_at - ?) LIMIT 1`);
    return { rond, keuzes: k, items: items.map((j) => {
      const midden = (j.van + j.tot) / 2, f = voor.get(...z.params, j.van, j.tot, midden) as { id: number; taken_at: number; bewerkt: number | null } | undefined;
      const p = plek.get(...z.params, j.van, j.tot, f?.taken_at ?? midden) as { lat: number; lon: number } | undefined;
      return { jaar: j.jaar, geleden: j.geleden, aantal: j.aantal, dag: new Date(utcToWall(f?.taken_at ?? j.eerste, tz)).toISOString().slice(0, 10), beeld: f?.id ?? null, bewerkt: f?.bewerkt ?? null, plek: p ? plekVan(p.lat, p.lon, taal, true) : null };
    }) };
  });
  app.get<{ Querystring: { dag: string; jaar?: number; omgeving?: number } }>("/api/photos/herinneringen/fotos", { schema: { querystring: object({ dag: DAG, jaar: integer(1900, 3000), omgeving: integer(0) }, ["dag"]) } }, async (req) => {
    const me = uid(req), { items } = gekozen(me, req.query.dag, req.query.omgeving);
    return herinneringFotos(me, req.query.jaar ? items.filter((j) => j.jaar === req.query.jaar) : items, req.query.omgeving);
  });
  /** Alleen wat je meestuurt verandert. */
  app.put<{ Body: Partial<Keuzes> }>("/api/photos/herinneringen", { schema: { body: object({ uit: { type: "boolean" }, dagen: list(DAG, 300), personen: list(integer(1), 200) }) } }, async (req) => {
    const nieuw = { ...keuzesVan(uid(req)), ...req.body }; setSetting(sleutel(uid(req)), JSON.stringify(nieuw)); return { ok: true, keuzes: nieuw };
  });
}
