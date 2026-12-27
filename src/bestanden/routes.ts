import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { getUser } from "../users.js";
import { plekRoutes } from "../opslag/plek.js";
import { sendFileRange } from "../bereik.js";
import { spoolUpload } from "../work.js";
import { access, isShared, sharedWith } from "./delen.js";
import { uitGroep } from "../groepen/delen.js";
import { deeltNamens } from "../groepen/index.js";
import { bewaarDagen } from "../prullenbak.js";
import { inEenKeer } from "../momentopname.js";
import { addFile, blocked, change, childByName, cleanName, cleanUploads, createFolder, destroy, fail, freeName, getFile, liveFolder, pathOf, restore, trash, uploadDir, viewType, type FileRow } from "./store.js";
import { bestandErbij } from "../delen/erbij.js";
import { stuurMap } from "./zip.js";
import { inOmgevingSql, metOmgeving, openOmgeving, plaatsNieuw, plekVan } from "../omgevingen/index.js";

const SORT = { naam: "is_folder DESC, name COLLATE NOCASE, id", nieuw: "is_folder DESC, updated DESC, id DESC", groot: "is_folder DESC, size DESC, id" };
type Sort = keyof typeof SORT;

export const view = (f: FileRow) => ({ id: f.id, map: f.parent_id, isMap: !!f.is_folder, naam: f.name, grootte: f.size, gewijzigd: f.updated, weg: f.deleted_at, soort: f.is_folder ? null : viewType(f.name) });

/** Een bestand sturen: tonen als dat veilig kan, anders altijd als download. */
/** Het nummer van de bovenste map waar een rij van `files` in zit, of van de rij zelf. */
const BOVENSTE = "(WITH RECURSIVE op(id, ouder) AS (SELECT files.id, files.parent_id UNION ALL SELECT f.id, f.parent_id FROM files f JOIN op ON f.id = op.ouder) SELECT id FROM op WHERE ouder IS NULL)";
export async function sendContent(req: FastifyRequest, reply: FastifyReply, f: FileRow, download: boolean) {
  const local = f.path ? await ensureLocal(f.path) : null;
  if (!local) return reply.code(404).send({ error: "De inhoud van dit bestand is nu niet beschikbaar" });
  const type = viewType(f.name);
  // Ook een bestand dat we wel tonen, mag nooit iets uitvoeren of ophalen. De pdf-lezer van de browser werkt niet in een sandbox;
  // een pdf kan daar niet bij je cloud.
  reply.header("Content-Security-Policy", type === "application/pdf" ? "script-src 'none'; frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; img-src 'self'; frame-ancestors 'self'; sandbox");
  if (download || !type) reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(f.name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`);
  return sendFileRange(req, reply, local, type === "text/plain" ? "text/plain; charset=utf-8" : type ?? "application/octet-stream");
}

export function bestandenRoutes(app: FastifyInstance) {
  cleanUploads();
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = ["GET", "HEAD"].includes(req.method) ? null : blocked();
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  /** Alleen van jezelf, ook als het in de prullenbak ligt. */
  const own = (req: FastifyRequest, id: unknown) => {
    const f = getFile(Number(id));
    if (!f || f.user_id !== uid(req)) throw fail(404, "Dit bestand of deze map bestaat niet meer");
    return f;
  };

  /** Van jezelf, of via een gedeelde map. need = wat je ermee wilt doen. */
  const allowed = (req: FastifyRequest, id: unknown, need: "lezen" | "write" | "beheer" = "lezen") => {
    const a = access(id, uid(req));
    if (!a || a.file.deleted_at) throw fail(404, "Dit bestand of deze map bestaat niet meer");
    if (need !== "lezen" && !a[need]) throw fail(403, need === "beheer" && a.write ? "Dit kan alleen de eigenaar" : "Je mag hier alleen kijken");
    return a;
  };
  /** In welke map komt iets, en van wie is het daarna? null = je eigen bovenste niveau. */
  const target = (req: FastifyRequest, map: number | null) => (map === null ? uid(req) : allowed(req, map, "write").file.user_id);
  /** Een ander ziet niet in welke map van de eigenaar iets staat. */
  const show = (req: FastifyRequest, f: FileRow, root: number | null = null) => (f.user_id === uid(req) ? { ...view(f), gedeeld: isShared(f.id) } : { ...view(f), map: f.id === root ? null : f.parent_id });

  /** Wat anderen met je delen, en de uitnodigingen die nog openstaan (aannemen gaat via /api/sharing/:id/respond). */
  app.get<{ Querystring: { omgeving?: number } }>("/api/bestanden/gedeeld", { schema: { querystring: object({ omgeving: integer(0) }) } }, async (req) => ({
    items: sharedWith(uid(req), "accepted").map((f) => ({ ...f, plek: plekVan(uid(req), "bestand", f.id, f.user_id)?.id })).filter((f) => !req.query.omgeving || !f.plek || f.plek === req.query.omgeving).map((f) => ({ ...(f.plek ? { omgeving: f.plek } : {}), ...show(req, f, f.id), eigenaar: getUser(f.user_id)!.name, schrijven: f.role === "write", beheer: deeltNamens(f.user_id, uid(req)), delen: uitGroep(f.share) ? null : f.share })),
    uitnodigingen: sharedWith(uid(req), "invited").map((f) => ({ id: f.share, naam: f.name, isMap: !!f.is_folder, eigenaar: getUser(f.user_id)!.name, schrijven: f.role === "write" })),
  }));

  /** Eén bladzijde van een map, van de zoekresultaten of van de prullenbak. */
  app.get<{ Querystring: { map?: number; q?: string; prullenbak?: string; mappen?: string; sorteer?: Sort; vanaf?: number; aantal?: number; omgeving?: number } }>("/api/bestanden", {
    schema: { querystring: object({ map: integer(1), q: string(200), prullenbak: string(5), mappen: string(5), sorteer: { enum: Object.keys(SORT) }, vanaf: integer(0), aantal: integer(1, 200), omgeving: integer(0) }) },
  }, async (req) => {
    const q = req.query, parent = q.map ?? null, there = parent !== null && !q.q && !q.prullenbak ? allowed(req, parent) : null, me = there?.file.user_id ?? uid(req), term = q.q?.normalize("NFC").trim();
    const where = ["user_id = ?"], params: unknown[] = [me];
    if (q.prullenbak) where.push("trash_root = id");
    else {
      where.push("deleted_at IS NULL");
      if (term) { where.push("(name LIKE ? ESCAPE '\\' OR id IN (SELECT file_id FROM file_text t WHERE t.user_id = files.user_id AND t.sha256 = files.sha256 AND instr(plat(t.text), plat(?))))"); params.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`, term); }
      else { liveFolder(me, parent); where.push("COALESCE(parent_id, 0) = ?"); params.push(parent ?? 0); }
    }
    if (q.mappen) where.push("is_folder = 1");
    // Wat in een map zit, hoort waar de map hoort.
    if (parent === null || term) where.push(inOmgevingSql(uid(req), q.omgeving, "bestand", term || q.prullenbak ? BOVENSTE : "files.id", "files.user_id"));
    const sql = `FROM files WHERE ${where.join(" AND ")}`;
    const rows = db.prepare(`SELECT *${parent === null && !term ? metOmgeving(uid(req), "bestand", "files.id", "files.user_id") : ""} ${sql} ORDER BY ${q.prullenbak ? "deleted_at DESC, id DESC" : SORT[q.sorteer ?? "naam"]} LIMIT ? OFFSET ?`).all(...params, q.aantal ?? 100, q.vanaf ?? 0) as (FileRow & { omgeving?: number })[];
    const paden = new Map<number | null, string>(), pad = (id: number | null) => { let p = paden.get(id); if (p === undefined) paden.set(id, (p = pathOf(db, id).map((x) => x.name).join(" / "))); return p; };
    const trail = term || q.prullenbak ? [] : pathOf(db, parent);
    return {
      pad: there?.root ? trail.slice(trail.findIndex((p) => p.id === there.root)) : trail,
      ...(there && !there.owner ? { van: { naam: getUser(me)!.name, schrijven: there.write, beheer: deeltNamens(me, uid(req)) } } : {}),
      gedeeld: sharedWith(uid(req), "accepted").length + sharedWith(uid(req), "invited").length,
      totaal: db.prepare(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, bewaarDagen: bewaarDagen(me),
      items: inEenKeer(() => rows.map((f) => ({ ...show(req, f), ...(f.omgeving ? { omgeving: f.omgeving } : {}), ...(term ? { in: pad(f.parent_id) } : {}) }))),
    };
  });

  plekRoutes(app);
  app.get<{ Params: { id: string } }>("/api/bestanden/:id", async (req) => { const a = allowed(req, req.params.id); return show(req, a.file, a.root); });

  /** De naam achteraan is alleen voor de browser en de telefoon: daaraan geven die een download zijn naam. */
  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/api/bestanden/:id/inhoud/*", async (req, reply) => {
    const f = allowed(req, req.params.id).file;
    if (f.is_folder) throw fail(400, "Een map kun je niet openen als bestand");
    return sendContent(req, reply, f, !!req.query.download);
  });

  /** Een hele map als zipbestand. */
  app.get<{ Params: { id: string } }>("/api/bestanden/:id/zip", async (req, reply) => {
    const f = allowed(req, req.params.id).file;
    if (!f.is_folder) throw fail(400, "Dit is geen map");
    return stuurMap(reply, f, "zip");
  });

  app.post<{ Body: { naam: string; map?: number | null; hergebruik?: boolean; hier?: boolean } }>("/api/bestanden/map", {
    schema: { body: object({ naam: string(240), map: { anyOf: [integer(1), { type: "null" }] }, hergebruik: { type: "boolean" }, hier: { type: "boolean" } }, ["naam"]) },
  }, async (req) => {
    // Een hele map uploaden: bestaat hij al, dan gaan de bestanden daarbij.
    const parent = req.body.map ?? null, owner = target(req, parent), me = uid(req), hier = parent === null && req.body.hier ? openOmgeving(req, me) : undefined;
    let naam = cleanName(req.body.naam);
    if (hier && childByName(owner, null, naam)) {
      // Een map met deze naam uit een andere omgeving is een andere map: dan een volgnummer, en de volgende keer die weer.
      const mijn = db.prepare(`SELECT name FROM files WHERE user_id = ? AND parent_id IS NULL AND is_folder = 1 AND deleted_at IS NULL AND ${inOmgevingSql(me, hier, "bestand", "files.id", "files.user_id")}`).pluck().all(me) as string[];
      naam = mijn.find((n) => n === naam) ?? mijn.find((n) => n.startsWith(`${naam} (`) && /^\d+\)$/.test(n.slice(naam.length + 2))) ?? freeName(owner, null, naam, true);
    }
    const there = req.body.hergebruik ? childByName(owner, parent, naam) : undefined;
    if (there?.is_folder) return view(there);
    const nieuw = createFolder(owner, parent, naam);
    if (parent === null) plaatsNieuw(req, me, "bestand", nieuw.id);
    return view(nieuw);
  });

  /** Uploaden (multipart, meerdere bestanden). Optioneel per bestand een veld lastModified ervoor. */
  app.post<{ Querystring: { map?: number } }>("/api/bestanden/upload", { schema: { querystring: object({ map: integer(1) }) } }, async (req) => {
    const parent = req.query.map ?? null, owner = target(req, parent);
    liveFolder(owner, parent);
    const results: { naam: string; id?: number; dubbel?: boolean; fout?: string }[] = [], dir = uploadDir();
    try {
      for await (const part of req.files()) {
        const naam = path.basename(part.filename || "bestand");
        try { cleanName(naam); } catch (e) { results.push({ naam, fout: (e as Error).message }); part.file.resume(); continue; }
        const tmp = path.join(dir, String(results.length));
        const { size, sha256, release } = await spoolUpload(part.file, tmp, owner);
        try {
          const field = part.fields.lastModified as { value?: string } | { value?: string }[] | undefined;
          target(req, parent); // een groot bestand duurt lang: mag het nog steeds?
          const r = addFile(tmp, { owner, parent, name: naam, size, sha256, updated: Number((Array.isArray(field) ? field.at(-1) : field)?.value) });
          if (!r.duplicate) { if (parent === null) plaatsNieuw(req, uid(req), "bestand", r.file.id); bestandErbij(r.file.id, uid(req)); }
          results.push({ naam: r.file.name, id: r.file.id, dubbel: r.duplicate });
        } finally { release(); }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    return results;
  });

  app.patch<{ Params: { id: string }; Body: { naam?: string; map?: number | null } }>("/api/bestanden/:id", {
    schema: { body: object({ naam: string(240), map: { anyOf: [integer(1), { type: "null" }] } }) },
  }, async (req) => {
    const a = allowed(req, req.params.id, "beheer"), to = req.body.map;
    // Een ander verplaatst alleen binnen wat met hem gedeeld is, van dezelfde eigenaar.
    if (to !== undefined && !a.owner && (to === null || target(req, to) !== a.file.user_id || access(to, uid(req))?.root !== a.root)) throw fail(403, "Verplaatsen kan alleen binnen de gedeelde map");
    const nu = change(a.file, { name: req.body.naam, parent: to });
    if (nu.parent_id !== a.file.parent_id) bestandErbij(nu.id, uid(req), a.file.parent_id);
    return show(req, nu, a.root);
  });

  /** Naar de prullenbak; wat daar al ligt gaat definitief weg. */
  app.delete<{ Params: { id: string } }>("/api/bestanden/:id", async (req) => {
    const shared = access(req.params.id, uid(req));
    if (shared && !shared.owner) { trash(allowed(req, req.params.id, "beheer").file); return { ok: true, prullenbak: true }; }
    const f = own(req, req.params.id);
    if (!f.deleted_at) { trash(f); return { ok: true, prullenbak: true }; }
    if (f.trash_root !== f.id) throw fail(404, "Dit zit in een map in de prullenbak");
    destroy([f.id]);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/bestanden/:id/terugzetten", async (req) => view(restore(own(req, req.params.id))));
  app.delete("/api/bestanden/prullenbak", async (req) => {
    destroy((db.prepare("SELECT id FROM files WHERE user_id = ? AND trash_root = id").all(uid(req)) as { id: number }[]).map((r) => r.id));
    return { ok: true };
  });
}
