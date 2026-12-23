import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { integer, object, string } from "../apiContract.js";
import { ensureLocal } from "../blobs.js";
import { sendFileRange } from "../photos/routes.js";
import { spoolUpload } from "../work.js";
import { addFile, blocked, change, childByName, cleanName, cleanUploads, createFolder, destroy, fail, getFile, liveFolder, pathOf, restore, trash, TRASH_DAYS, uploadDir, viewType, type FileRow } from "./store.js";

const SORT = { naam: "is_folder DESC, name COLLATE NOCASE, id", nieuw: "is_folder DESC, updated DESC, id DESC", groot: "is_folder DESC, size DESC, id" };
type Sort = keyof typeof SORT;

export const view = (f: FileRow) => ({ id: f.id, map: f.parent_id, isMap: !!f.is_folder, naam: f.name, grootte: f.size, gewijzigd: f.updated, weg: f.deleted_at, soort: f.is_folder ? null : viewType(f.name) });

/** Een bestand sturen: tonen als dat veilig kan, anders altijd als download. */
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
  const own = (req: FastifyRequest, id: unknown, live = true) => {
    const f = getFile(Number(id));
    if (!f || f.user_id !== uid(req) || (live && f.deleted_at)) throw fail(404, "Dit bestand of deze map bestaat niet meer");
    return f;
  };

  /** Eén bladzijde van een map, van de zoekresultaten of van de prullenbak. */
  app.get<{ Querystring: { map?: number; q?: string; prullenbak?: string; mappen?: string; sorteer?: Sort; vanaf?: number; aantal?: number } }>("/api/bestanden", {
    schema: { querystring: object({ map: integer(1), q: string(200), prullenbak: string(5), mappen: string(5), sorteer: { enum: Object.keys(SORT) }, vanaf: integer(0), aantal: integer(1, 200) }) },
  }, async (req) => {
    const q = req.query, me = uid(req), parent = q.map ?? null, term = q.q?.normalize("NFC").trim();
    const where = ["user_id = ?"], params: unknown[] = [me];
    if (q.prullenbak) where.push("trash_root = id");
    else {
      where.push("deleted_at IS NULL");
      if (term) { where.push("name LIKE ? ESCAPE '\\'"); params.push(`%${term.replace(/[\\%_]/g, "\\$&")}%`); }
      else { liveFolder(me, parent); where.push("COALESCE(parent_id, 0) = ?"); params.push(parent ?? 0); }
    }
    if (q.mappen) where.push("is_folder = 1");
    const sql = `FROM files WHERE ${where.join(" AND ")}`;
    const rows = db.prepare(`SELECT * ${sql} ORDER BY ${q.prullenbak ? "deleted_at DESC, id DESC" : SORT[q.sorteer ?? "naam"]} LIMIT ? OFFSET ?`).all(...params, q.aantal ?? 100, q.vanaf ?? 0) as FileRow[];
    return {
      pad: term || q.prullenbak ? [] : pathOf(db, parent), totaal: db.prepare(`SELECT COUNT(*) ${sql}`).pluck().get(...params) as number, bewaarDagen: TRASH_DAYS,
      items: rows.map((f) => ({ ...view(f), ...(term ? { in: pathOf(db, f.parent_id).map((p) => p.name).join(" / ") } : {}) })),
    };
  });

  app.get<{ Params: { id: string } }>("/api/bestanden/:id", async (req) => view(own(req, req.params.id)));

  /** De naam achteraan is alleen voor de browser en de telefoon: daaraan geven die een download zijn naam. */
  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/api/bestanden/:id/inhoud/*", async (req, reply) => {
    const f = own(req, req.params.id);
    if (f.is_folder) throw fail(400, "Een map kun je niet openen als bestand");
    return sendContent(req, reply, f, !!req.query.download);
  });

  app.post<{ Body: { naam: string; map?: number | null; hergebruik?: boolean } }>("/api/bestanden/map", {
    schema: { body: object({ naam: string(240), map: { anyOf: [integer(1), { type: "null" }] }, hergebruik: { type: "boolean" } }, ["naam"]) },
  }, async (req) => {
    // Een hele map uploaden: bestaat hij al, dan gaan de bestanden daarbij.
    const there = req.body.hergebruik ? childByName(uid(req), req.body.map ?? null, cleanName(req.body.naam)) : undefined;
    return view(there?.is_folder ? there : createFolder(uid(req), req.body.map ?? null, req.body.naam));
  });

  /** Uploaden (multipart, meerdere bestanden). Optioneel per bestand een veld lastModified ervoor. */
  app.post<{ Querystring: { map?: number } }>("/api/bestanden/upload", { schema: { querystring: object({ map: integer(1) }) } }, async (req) => {
    const me = uid(req), parent = req.query.map ?? null;
    liveFolder(me, parent);
    const results: { naam: string; id?: number; dubbel?: boolean; fout?: string }[] = [], dir = uploadDir();
    try {
      for await (const part of req.files()) {
        const naam = path.basename(part.filename || "bestand");
        try { cleanName(naam); } catch (e) { results.push({ naam, fout: (e as Error).message }); part.file.resume(); continue; }
        const tmp = path.join(dir, String(results.length));
        const { size, sha256, release } = await spoolUpload(part.file, tmp, me);
        try {
          const field = part.fields.lastModified as { value?: string } | { value?: string }[] | undefined;
          const r = addFile(tmp, { owner: me, parent, name: naam, size, sha256, updated: Number((Array.isArray(field) ? field.at(-1) : field)?.value) });
          results.push({ naam: r.file.name, id: r.file.id, dubbel: r.duplicate });
        } finally { release(); }
      }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    return results;
  });

  app.patch<{ Params: { id: string }; Body: { naam?: string; map?: number | null } }>("/api/bestanden/:id", {
    schema: { body: object({ naam: string(240), map: { anyOf: [integer(1), { type: "null" }] } }) },
  }, async (req) => view(change(own(req, req.params.id), { name: req.body.naam, parent: req.body.map })));

  /** Naar de prullenbak; wat daar al ligt gaat definitief weg. */
  app.delete<{ Params: { id: string } }>("/api/bestanden/:id", async (req) => {
    const f = own(req, req.params.id, false);
    if (!f.deleted_at) { trash(f); return { ok: true, prullenbak: true }; }
    if (f.trash_root !== f.id) throw fail(404, "Dit zit in een map in de prullenbak");
    destroy([f.id]);
    return { ok: true };
  });
  app.post<{ Params: { id: string } }>("/api/bestanden/:id/terugzetten", async (req) => view(restore(own(req, req.params.id, false))));
  app.delete("/api/bestanden/prullenbak", async (req) => {
    destroy((db.prepare("SELECT id FROM files WHERE user_id = ? AND trash_root = id").all(uid(req)) as { id: number }[]).map((r) => r.id));
    return { ok: true };
  });
}
