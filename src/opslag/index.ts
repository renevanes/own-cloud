/**
 * Opslag: waar gaat de ruimte aan op, en wat kan er weg?
 *
 *   van jou        uit de database: wat je bewaart, ongeveer zoals het voor je limiet telt
 *   de server      wat er echt op de schijf staat (schijf.ts), alleen voor de eigenaar
 *   opruimen       prullenbakken, spam, dubbele bestanden en resten; niets gaat vanzelf weg
 *
 * Een deel van de bestanden kan ergens anders staan dan op de schijf; per persoon telt daarom altijd de database.
 */
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { object, string } from "../apiContract.js";
import { isShared } from "../bestanden/delen.js";
import { destroy, pathOf, trash } from "../bestanden/store.js";
import { wisVersies } from "../bestanden/versies.js";
import { runtime } from "../cluster/runtime.js";
import { db, setSetting } from "../db.js";
import { ernaast } from "../leesdraad.js";
import { wisBerichten } from "../mail/store.js";
import { alleGroepen } from "../groepen/index.js";
import { allePostvakken, mijnPostvakken } from "../postvakken/toegang.js";
import { listUsers, OWNER_ID, removeUnreferencedFiles, storageLimit, storageUsage } from "../users.js";
import { vastTot } from "../bestanden/bewaard.js";
import { slotOp } from "../bewaartermijn/vast.js";
import { VEEG, VEEG_OUD, wisOud } from "./inpakken.js";
import { oudeDatabases, vergeet, wisResten } from "./schijf.js";
import { schijfNu, schijfstand } from "./stand.js";
import { wachtRuimte } from "./wachtruimte.js";
import { blocked, fail, getFile } from "../bestanden/basis.js";

const vraag = (n: number) => Array(n).fill("?").join(",");
const BERICHT = "(COALESCE(m.size, 0) + COALESCE((SELECT SUM(a.size) FROM attachments a WHERE a.message_id = m.id), 0))";
/** Kleiner dan dit weggooien levert niets op. */
const KLEIN = 100_000;
/** Vanaf deze grootte is iets de moeite waard om even na te lopen. */
const GROTE_MAIL = 5e6, GROOT = 100e6;
interface Som { bytes: number; aantal: number }
/** Naast de cloud (leesdraad.ts): optellen gaat over alles wat iemand heeft. */
const som = async (sql: string, ...p: unknown[]): Promise<Som> => { const r = (await ernaast<{ bytes: number | null; aantal: number }>(sql).get(...p))!; return { bytes: r.bytes ?? 0, aantal: r.aantal }; };

/** Alles wat iemand bewaart, elk ding één keer. Extra postvakken staan apart: die tellen niet mee voor je eigen limiet. */
export async function vanPersoon(me: number) {
  const extra = mijnPostvakken(me).filter((id) => id !== me);
  const mail = (ids: number[], map?: "trash" | "spam"): Promise<Som> => (ids.length ? som(`SELECT SUM(${BERICHT}) AS bytes, COUNT(*) AS aantal FROM messages m WHERE m.user_id IN (${vraag(ids.length)}) AND ${map ? "m.folder = ?" : "m.folder NOT IN ('trash','spam')"}`, ...ids, ...(map ? [map] : [])) : Promise.resolve({ bytes: 0, aantal: 0 }));
  const foto = (waar: string) => som(`SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM photos WHERE user_id = ? AND ${waar}`, me);
  const los = await som("SELECT SUM(n) AS bytes, COUNT(*) AS aantal FROM (SELECT length(CAST(mail AS BLOB)) AS n FROM mail_drafts WHERE user_id = ? UNION ALL SELECT size FROM mail_outbox WHERE user_id = ?)", me, me);
  const post = await mail([me]), mailWeg = await mail([me], "trash"), spam = await mail([me], "spam");
  const fotoWeg = await foto("deleted_at IS NOT NULL"), bestandWeg = await som("SELECT SUM(size) AS bytes, SUM(trash_root = id) AS aantal FROM files WHERE user_id = ? AND deleted_at IS NOT NULL", me);
  bestandWeg.aantal ??= 0;
  const kluis = await som("SELECT SUM(n) AS bytes, (SELECT COUNT(*) FROM kluis_items WHERE user_id = ?) AS aantal FROM (SELECT size AS n FROM kluis_delen WHERE user_id = ? UNION ALL SELECT length(kop) FROM kluis_items WHERE user_id = ?)", me, me, me);
  const delen = [
    { id: "mail", bytes: post.bytes + los.bytes, aantal: post.aantal },
    { id: "postvakken", ...await mail(extra) },
    { id: "fotos", ...await foto("deleted_at IS NULL AND is_video = 0") }, { id: "videos", ...await foto("deleted_at IS NULL AND is_video = 1") },
    { id: "bestanden", ...await som("SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0", me) },
    { id: "kluis", ...kluis },
    { id: "appbackups", ...await som("SELECT (SELECT SUM(size) FROM appbackup_delen WHERE user_id = ?) AS bytes, COUNT(*) AS aantal FROM appbackups WHERE user_id = ?", me, me) },
    { id: "import", ...await som("SELECT SUM(received) AS bytes, COUNT(*) AS aantal FROM import_uploads WHERE user_id = ?", me) },
  ];
  const extraWeg = await mail(extra, "trash"), extraSpam = await mail(extra, "spam");
  const plus = (a: Som, b: Som) => ({ bytes: a.bytes + b.bytes, aantal: a.aantal + b.aantal });
  const opruimen = [
    { id: "mailprullenbak", ...plus(mailWeg, extraWeg) }, { id: "spam", ...plus(spam, extraSpam) }, { id: "fotoprullenbak", ...fotoWeg }, { id: "bestandenprullenbak", ...bestandWeg },
  ];
  const versies = await som("SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM file_versions WHERE user_id = ?", me);
  delen.push({ id: "versies", ...versies }, { id: "weg", bytes: opruimen.reduce((n, o) => n + o.bytes, 0), aantal: opruimen.reduce((n, o) => n + o.aantal, 0) });
  opruimen.push({ id: "bestandsversies", ...versies });
  return { delen, opruimen };
}

/** Grote dingen die iemand zelf kan nalopen: samen zoveel, en wat er te openen is staat bij /api/opslag/groot. */
async function groteDingen(me: number) {
  const ids = mijnPostvakken(me);
  return [
    { id: "mail", ...await som(`SELECT SUM(bytes) AS bytes, COUNT(*) AS aantal FROM (SELECT ${BERICHT} AS bytes FROM messages m INDEXED BY messages_tellen WHERE m.user_id IN (${vraag(ids.length)}) AND m.folder NOT IN ('trash','spam')) WHERE bytes >= ${GROTE_MAIL}`, ...ids) },
    { id: "videos", ...await som(`SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM photos WHERE user_id = ? AND deleted_at IS NULL AND is_video = 1 AND size >= ${GROOT}`, me) },
    { id: "bestanden", ...await som(`SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0 AND size >= ${GROOT}`, me) },
  ];
}
/** Wat er bij anderen in een prullenbak of bij spam ligt, als één getal: wat het is en van wie gaat de eigenaar niet aan. */
async function wegBijAnderen(me: number): Promise<number> {
  const eigen = mijnPostvakken(me), niet = `NOT IN (${vraag(eigen.length)})`;
  const mail = await som(`SELECT SUM(${BERICHT}) AS bytes, COUNT(*) AS aantal FROM messages m INDEXED BY messages_tellen WHERE m.folder IN ('trash','spam') AND m.user_id ${niet}`, ...eigen);
  const foto = await som("SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM photos WHERE deleted_at IS NOT NULL AND user_id <> ?", me), bestand = await som("SELECT SUM(size) AS bytes, COUNT(*) AS aantal FROM files WHERE deleted_at IS NOT NULL AND user_id <> ?", me);
  return mail.bytes + foto.bytes + bestand.bytes;
}

/** Bestanden met precies dezelfde inhoud. Het exemplaar dat gedeeld is, of anders het oudste, blijft staan. */
const DUBBEL = `SELECT id, name, size, sha256, parent_id FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0 AND size > 0
    AND sha256 IN (SELECT sha256 FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0 GROUP BY sha256 HAVING COUNT(*) > 1) ORDER BY size DESC, sha256, created, id`;
interface DubbelRij { id: number; name: string; size: number; sha256: string; parent_id: number | null }
const dubbel = async (me: number) => groepeer(await ernaast<DubbelRij>(DUBBEL).all(me, me), me);
function groepeer(rijen: DubbelRij[], me: number) {
  const groepen = new Map<string, DubbelRij[]>();
  for (const r of rijen) { const g = groepen.get(r.sha256); if (g) g.push(r); else groepen.set(r.sha256, [r]); }
  return [...groepen.values()].map((g) => {
    const gedeeld = new Set(g.filter((r) => isShared(r.id)).map((r) => r.id)), houd = g.find((r) => gedeeld.has(r.id)) ?? g[0]; // wat vastligt in de bewaarmap (bestanden/bewaard.ts) blijft altijd staan
    return { sha256: g[0].sha256, size: g[0].size, houd, weg: g.filter((r) => r !== houd && !gedeeld.has(r.id) && !vastTot(r.id) && !slotOp({ id: r.id, user_id: me })) };
  }).filter((g) => g.weg.length).sort((a, b) => b.size * b.weg.length - a.size * a.weg.length);
}

export function opslagRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  const eigenaar = (req: FastifyRequest) => uid(req) === OWNER_ID;

  app.get<{ Querystring: { vers?: string } }>("/api/opslag", { schema: { querystring: object({ vers: string(5) }) } }, async (req) => {
    const me = uid(req), { delen, opruimen } = await vanPersoon(me), d = await dubbel(me), gebruik = storageUsage();
    const uit = { delen: delen.filter((x) => x.bytes > 0), opruimen, limiet: storageLimit(me), telt: gebruik.get(me)?.total ?? 0, dubbel: { bytes: d.reduce((n, g) => n + g.size * g.weg.length, 0), aantal: d.reduce((n, g) => n + g.weg.length, 0) }, groot: (await groteDingen(me)).filter((x) => x.aantal) };
    if (!eigenaar(req)) return uit;
    const s = await schijfNu(!!req.query.vers), oud = oudeDatabases();
    opruimen.push({ id: "resten", bytes: s.delen.find((x) => x.id === "resten")?.bytes ?? 0, aantal: s.delen.find((x) => x.id === "resten")?.aantal ?? 0 }, { id: "oud", bytes: oud.reduce((n, o) => n + o.bytes, 0), aantal: oud.length });
    const mensen = [...listUsers().filter((u) => u.status !== "removed").map((u) => ({ naam: u.name || u.address, postvak: false, bytes: gebruik.get(u.id)?.total ?? 0 })), ...allePostvakken().map((p) => ({ naam: p.name, postvak: true, bytes: gebruik.get(p.id)?.total ?? 0 })), ...alleGroepen().filter((g) => !g.adres).map((g) => ({ naam: g.naam, postvak: false, bytes: gebruik.get(g.id)?.total ?? 0 }))];
    return { ...uit, schijf: s, cluster: runtime.enabled, anderen: await wegBijAnderen(me), mensen: mensen.length > 1 ? mensen.sort((a, b) => b.bytes - a.bytes) : [] };
  });

  /** De schijf van elke server en wat er in je opslag staat. Los van het scherm zelf: een server die niet antwoordt houdt de rest dan niet op. */
  app.get<{ Querystring: { vers?: string } }>("/api/opslag/servers", { schema: { querystring: object({ vers: string(5) }) } }, async (req) => {
    if (!eigenaar(req)) throw fail(403, "Dit kan alleen de eigenaar");
    const stand = await runtime.schijven(!!req.query.vers);
    if (stand) return { ...stand, wacht: wachtRuimte(stand.servers) };
    const eigen = schijfstand(!!req.query.vers);
    const servers = [{ id: "", naam: "", hier: true, stil: false, ruimte: eigen.ruimte, stand: eigen }];
    return { servers, opslag: [], wacht: wachtRuimte(servers) };
  });

  /** De grootste dingen, van alle soorten door elkaar of van één soort. Openen gaat zoals bij zoeken, weggooien via het onderdeel zelf. */
  app.get<{ Querystring: { soort?: string } }>("/api/opslag/groot", { schema: { querystring: object({ soort: { enum: ["mail", "videos", "bestanden"] } }) } }, async (req) => {
    const me = uid(req), ids = mijnPostvakken(me), top = 30, { soort } = req.query, wil = (s: string) => !soort || soort === s;
    const mail = !wil("mail") ? [] : await ernaast<{ bytes: number }>(`SELECT m.id, COALESCE(m.subject, '') AS naam, m.date AS datum, m.folder, COALESCE(m.from_name, m.from_addr, '') AS van, g.bytes
      FROM (SELECT m.id, ${BERICHT} AS bytes FROM messages m INDEXED BY messages_tellen WHERE m.user_id IN (${vraag(ids.length)}) AND m.folder NOT IN ('trash','spam') ORDER BY bytes DESC LIMIT ${top}) g JOIN messages m ON m.id = g.id ORDER BY g.bytes DESC`).all(...ids);
    const fotos = !wil("videos") ? [] : db.prepare(`SELECT id, filename AS naam, filename, mime, taken_at AS datum, taken_at, camera, description, is_video, is_favorite, (thumb_path IS NOT NULL) AS has_thumb, COALESCE(size, 0) AS bytes FROM photos WHERE user_id = ? AND deleted_at IS NULL${soort ? " AND is_video = 1" : ""} ORDER BY size DESC LIMIT ${top}`).all(me) as { bytes: number }[];
    const bestanden = !wil("bestanden") ? [] : (db.prepare(`SELECT id, name AS naam, updated AS datum, parent_id AS map, size AS bytes FROM files WHERE user_id = ? AND deleted_at IS NULL AND is_folder = 0 ORDER BY size DESC LIMIT ${top}`).all(me) as { bytes: number; map: number | null }[])
      .map((f) => ({ ...f, in: pathOf(db, f.map).map((p) => p.name).join(" / ") }));
    return { items: [...mail.map((x) => ({ soort: "mail", ...x })), ...fotos.map((x) => ({ soort: "fotos", ...x })), ...bestanden.map((x) => ({ soort: "bestanden", ...x }))].filter((x) => x.bytes > KLEIN).sort((a, b) => b.bytes - a.bytes).slice(0, top) };
  });

  app.get("/api/opslag/dubbel", async (req) => {
    const plek = (map: number | null) => pathOf(db, map).map((p) => p.name).join(" / "), alle = await dubbel(uid(req));
    return { groepen: alle.slice(0, 50).map((g) => ({ sha256: g.sha256, bytes: g.size * g.weg.length, houd: { naam: g.houd.name, in: plek(g.houd.parent_id) }, weg: g.weg.slice(0, 20).map((w) => ({ naam: w.name, in: plek(w.parent_id) })), aantal: g.weg.length })) };
  });
  /** Overtollige exemplaren naar de prullenbak: van één groep, of van allemaal. */
  app.post<{ Body: { sha256?: string } }>("/api/opslag/dubbel", { schema: { body: object({ sha256: { type: "string", pattern: "^[0-9a-f]{64}$" } }) } }, async (req) => {
    let aantal = 0, bytes = 0;
    db.transaction(() => { for (const g of groepeer(db.prepare(DUBBEL).all(uid(req), uid(req)) as DubbelRij[], uid(req))) if (!req.body.sha256 || g.sha256 === req.body.sha256) for (const w of g.weg) { trash(getFile(w.id)!); aantal++; bytes += g.size; } })();
    return { ok: true, aantal, bytes };
  });

  const ALLEEN_EIGENAAR = ["resten", "oud"];
  /** Definitief weg. Het scherm vraagt eerst of je het zeker weet. */
  app.post<{ Body: { wat: string } }>("/api/opslag/opruimen", {
    schema: { body: object({ wat: { enum: ["mailprullenbak", "spam", "fotoprullenbak", "bestandenprullenbak", "bestandsversies", ...ALLEEN_EIGENAAR] } }, ["wat"]) },
  }, async (req) => {
    const me = uid(req), { wat } = req.body;
    if (ALLEEN_EIGENAAR.includes(wat) && !eigenaar(req)) throw fail(403, "Dit kan alleen de eigenaar");
    if (wat === "resten") { const bytes = await wisResten(); setSetting(VEEG, String(Date.now())); return { ok: true, bytes }; } // de andere servers vegen daarna hun eigen schijf
    if (wat === "oud") { const nu = Date.now(), bytes = wisOud(nu); setSetting(VEEG_OUD, String(nu)); return { ok: true, bytes }; }
    const bytes = (await vanPersoon(me)).opruimen.find((o) => o.id === wat)!.bytes;
    if (wat === "bestandenprullenbak") destroy(db.prepare("SELECT id FROM files WHERE user_id = ? AND trash_root = id").pluck().all(me) as number[]);
    else if (wat === "bestandsversies") wisVersies(me);
    else if (wat === "fotoprullenbak") wisFotos(db.prepare("SELECT id FROM photos WHERE user_id = ? AND deleted_at IS NOT NULL").pluck().all(me) as number[]);
    else {
      const ids = mijnPostvakken(me), map = wat === "spam" ? "spam" : "trash", rij = db.prepare(`SELECT id FROM messages WHERE folder = ? AND user_id IN (${vraag(ids.length)}) LIMIT 200`).pluck();
      // In stukken, zodat de cloud ondertussen gewoon blijft werken.
      for (let l = rij.all(map, ...ids) as number[]; l.length; l = rij.all(map, ...ids) as number[]) { wisBerichten(l); await new Promise((r) => setImmediate(r)); }
    }
    vergeet();
    return { ok: true, bytes };
  });
}

function wisFotos(ids: number[]) {
  const weg: string[] = [];
  db.transaction(() => {
    const get = db.prepare("SELECT path, thumb_path FROM photos WHERE id = ?"), del = db.prepare("DELETE FROM photos WHERE id = ?"), plek = db.prepare("DELETE FROM omgeving_plek WHERE soort = 'foto' AND ding = ?");
    for (const id of ids) { const p = get.get(id) as { path: string; thumb_path: string | null }; weg.push(p.path, p.thumb_path ?? ""); del.run(id); plek.run(String(id)); }
  })();
  removeUnreferencedFiles(weg);
}
