/** De adressen voor eerdere versies van een bestand. */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAuth, uid } from "../auth.js";
import { uploadDir, addFile } from "./store.js";
import { access } from "./delen.js";
import { db } from "../db.js";
import { versieDagen } from "../bewaren.js";
import { removeUnreferencedFiles } from "../users.js";
import { spoolUpload } from "../work.js";
import { kan, type VersieRow, vervang, wis } from "./versies.js";
import { sendContent, view } from "./stuur.js";
import { blocked, fail, type FileRow, getFile } from "./basis.js";

export function versieRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    const why = req.method === "GET" ? null : blocked() ?? (kan() ? null : "Je servers worden nog bijgewerkt. Oude versies kunnen zodra alle dataservers de nieuwste versie draaien.");
    if (why) return reply.code(503).header("Retry-After", "30").send({ error: why });
  });
  /** Wie het bestand mag wijzigen, mag ook bij wat er eerder in stond. Wie alleen kijkt, ziet alleen wat er nu in staat. */
  const mag = (req: FastifyRequest, id: unknown) => {
    const a = access(id, uid(req));
    if (!a || a.file.deleted_at || a.file.is_folder) throw fail(404, "Dit bestand of deze map bestaat niet meer");
    if (!a.write) throw fail(403, "Je mag hier alleen kijken");
    return a;
  };
  const versie = (file: FileRow, id: unknown) => {
    const v = db.prepare("SELECT * FROM file_versions WHERE id = ? AND file_id = ?").get(Number(id), file.id) as VersieRow | undefined;
    if (!v) throw fail(404, "Deze versie is er niet meer");
    return v;
  };

  app.get<{ Params: { id: string } }>("/api/bestanden/:id/versies", async (req) => {
    const a = mag(req, req.params.id);
    const rijen = db.prepare("SELECT * FROM file_versions WHERE file_id = ? ORDER BY vervangen DESC, id DESC").all(a.file.id) as VersieRow[];
    return { dagen: versieDagen(a.file.user_id), eigenaar: a.owner, items: rijen.map((v) => ({ id: v.id, grootte: v.size, gewijzigd: v.updated, vervangen: v.vervangen })) };
  });
  app.get<{ Params: { id: string; versie: string }; Querystring: { download?: string } }>("/api/bestanden/:id/versies/:versie/inhoud/*", async (req, reply) => {
    const { file } = mag(req, req.params.id), v = versie(file, req.params.versie);
    return sendContent(req, reply, { ...file, size: v.size, sha256: v.sha256, path: v.path, updated: v.updated }, !!req.query.download);
  });
  /** De oude inhoud komt terug; wat er nu in staat wordt zelf een oude versie. */
  app.post<{ Params: { id: string; versie: string } }>("/api/bestanden/:id/versies/:versie/terugzetten", async (req) => {
    const { file } = mag(req, req.params.id), v = versie(file, req.params.versie);
    removeUnreferencedFiles(vervang(file, () => {
      wis([v]);
      db.prepare("UPDATE files SET size=?, sha256=?, path=?, updated=? WHERE id=?").run(v.size, v.sha256, v.path, Date.now(), file.id);
    }));
    return view(getFile(file.id)!);
  });
  /** Nieuwe inhoud voor dit bestand (multipart, één bestand). De naam, het delen en de links blijven. */
  app.post<{ Params: { id: string } }>("/api/bestanden/:id/versies", async (req) => {
    const { file } = mag(req, req.params.id), dir = uploadDir();
    try {
      const part = await req.file();
      if (!part) throw fail(400, "Kies een bestand");
      const soort = path.extname(file.name).toLowerCase();
      if (path.extname(part.filename ?? "").toLowerCase() !== soort) { part.file.resume(); throw fail(400, soort ? `Kies een bestand dat eindigt op ${soort}` : "Kies hetzelfde soort bestand"); }
      const tmp = path.join(dir, "0"), { size, sha256, release } = await spoolUpload(part.file, tmp, file.user_id);
      try {
        const nu = mag(req, file.id).file; // een groot bestand duurt lang: is het er nog, en mag het nog steeds?
        const r = addFile(tmp, { owner: nu.user_id, parent: nu.parent_id, name: nu.name, size, sha256 }, true);
        return { ...view(r.file), dubbel: r.duplicate };
      } finally { release(); }
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  });
  app.delete<{ Params: { id: string } }>("/api/bestanden/:id/versies", async (req) => {
    const a = mag(req, req.params.id);
    if (!a.owner) throw fail(403, "Dit kan alleen de eigenaar");
    removeUnreferencedFiles(db.transaction(() => wis(db.prepare("SELECT id, path FROM file_versions WHERE file_id = ?").all(a.file.id) as VersieRow[]))());
    return { ok: true };
  });
}
