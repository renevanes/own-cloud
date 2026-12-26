import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { addPhotoFromFile, isMediaFile, LIST_COLS } from "./store.js";
import { ensureLocal } from "../blobs.js";
import { accessiblePhoto, resourceAccess, resourceOwner, stopDelen, withSharing } from "../sharing.js";
import { spoolUpload } from "../work.js";
import { erbij } from "../delen/erbij.js";
import { beeld, fotoRij, receptVan } from "./beeld.js";
import { bewerkRoutes } from "./bewerken.js";
import { herinneringRoutes } from "./herinneringen.js";
import { samenRoutes } from "./samen.js";
import { fotosVoor, gebiedVan, plaatsRoutes } from "./plaatsen.js";
import { inOmgevingSql, metOmgeving, omgevingenBlocked, plaatsNieuw, plekVan, zetPlek } from "../omgevingen/index.js";

/** De map op de telefoon waar een foto vandaan komt. In een kopregel, zodat een cloud die dit nog niet kent hem gewoon overslaat. */
const telefoonmap = (req: FastifyRequest) => { try { return decodeURIComponent(String(req.headers["x-telefoonmap"] ?? "")).trim().slice(0, 200); } catch { return ""; } };

interface PhotoRow { id: number; path: string; thumb_path: string | null; mime: string; filename: string; size: number }

/** Bestand serveren met Range-ondersteuning (nodig om video's te kunnen spoelen). */
export function sendFileRange(req: FastifyRequest, reply: FastifyReply, file: string, mime: string, cache = "private, max-age=31536000, immutable") {
  const size = fs.statSync(file).size;
  reply.header("Accept-Ranges", "bytes").header("Content-Type", mime).header("Cache-Control", cache);
  const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
  if (req.headers.range && !m) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
  if (m) {
    const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
    const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    if ((!m[1] && Number(m[2]) <= 0) || !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= size || start > end) return reply.code(416).header("Content-Range", `bytes */${size}`).send();
    reply.code(206).header("Content-Range", `bytes ${start}-${end}/${size}`).header("Content-Length", end - start + 1);
    return reply.send(fs.createReadStream(file, { start, end }));
  }
  reply.header("Content-Length", size);
  return reply.send(fs.createReadStream(file));
}


export function photoRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  bewerkRoutes(app); samenRoutes(app);
  void app.register(async (s) => plaatsRoutes(s)); void app.register(async (s) => herinneringRoutes(s));

  /** Tijdlijn, nieuwste eerst. Pagineren met ?before=<taken_at>&beforeId=<id>. */
  app.get<{ Querystring: { before?: string; beforeId?: string; limit?: string; album?: string; favorites?: string; videos?: string; q?: string; trash?: string; ids?: string; tag?: string; person?: string; gebied?: string; omgeving?: string } }>("/api/photos", async (req, reply) => {
    const q = req.query;
    const limit = Math.min(Number(q.limit ?? 120), 500);
    if (q.album && !resourceAccess("album", Number(q.album), uid(req))) return reply.code(404).send({ error: "Niet gevonden" });
    const where: string[] = q.album ? ["id IN (SELECT photo_id FROM album_photos WHERE album_id=?)"] : ["user_id = ?"];
    const params: unknown[] = [q.album ? Number(q.album) : uid(req)];
    where.push(q.trash ? "deleted_at IS NOT NULL" : "deleted_at IS NULL");
    if (q.album && q.trash) { where.push("user_id = ?"); params.push(uid(req)); }
    if (!q.album) where.push(inOmgevingSql(uid(req), Number(q.omgeving) || undefined, "foto", "photos.id"));
    if (q.before) { where.push("(taken_at < ? OR (taken_at = ? AND id < ?))"); params.push(Number(q.before), Number(q.before), Number(q.beforeId ?? 1e15)); }
    if (q.favorites) where.push("is_favorite = 1");
    if (q.videos) where.push("is_video = 1");
    if (q.q) { where.push("(filename LIKE ? OR description LIKE ? OR camera LIKE ? OR id IN (SELECT photo_id FROM photo_text WHERE text LIKE ?) OR id IN (SELECT value FROM json_each(?)))"); const like = `%${q.q}%`; params.push(like, like, like, like, JSON.stringify(await fotosVoor(uid(req), q.q))); }
    if (q.person) { where.push("id IN (SELECT photo_id FROM faces WHERE person_id=? AND user_id=?)"); params.push(Number(q.person), uid(req)); }
    if (q.gebied) { const g = gebiedVan(q.gebied); where.push("lat >= ? AND lat <= ? AND lon >= ? AND lon <= ?"); params.push(g.zuid, g.noord, g.west, g.oost); }
    if (q.tag) { where.push("id IN (SELECT photo_id FROM photo_tags WHERE tag=?)"); params.push(q.tag); }
    if (q.ids) return db.prepare(`SELECT id FROM photos WHERE ${where.join(" AND ")} ORDER BY taken_at DESC, id DESC LIMIT 50000`).pluck().all(...params); // alleen de nummers, voor "alles kiezen"
    return db.prepare(`SELECT ${LIST_COLS}${q.album ? "" : metOmgeving(uid(req), "foto", "photos.id")} FROM photos WHERE ${where.join(" AND ")} ORDER BY taken_at DESC, id DESC LIMIT ?`).all(...params, limit);
  });

  /** Aantallen per maand, voor een scrubber/jaaroverzicht. */
  app.get<{ Querystring: { omgeving?: string } }>("/api/photos/summary", async (req) =>
    db.prepare(`SELECT strftime('%Y-%m', taken_at / 1000, 'unixepoch') AS month, COUNT(*) AS count FROM photos WHERE deleted_at IS NULL AND user_id = ? AND ${inOmgevingSql(uid(req), Number(req.query.omgeving) || undefined, "foto", "photos.id")} GROUP BY month ORDER BY month DESC`).all(uid(req)));

  app.get<{ Params: { id: string } }>("/api/photos/:id", async (req, reply) => {
    const p = accessiblePhoto(req.params.id, uid(req)) ? db.prepare(`SELECT ${LIST_COLS}, size FROM photos WHERE id = ?`).get(req.params.id) : null;
    if (!p) return reply.code(404).send({ error: "Niet gevonden" });
    const albums = db.prepare("SELECT a.id, a.name FROM albums a JOIN album_photos ap ON ap.album_id = a.id WHERE ap.photo_id = ?").all(req.params.id) as { id: number; name: string }[];
    const own = !!db.prepare("SELECT 1 FROM photos WHERE id = ? AND user_id = ?").get(req.params.id, uid(req));
    return { ...p, own, ...(own ? { omgeving: plekVan(uid(req), "foto", req.params.id)?.id } : {}), bewerking: receptVan(req.params.id), albums: albums.filter((a) => resourceAccess("album", a.id, uid(req))) };
  });

  app.get<{ Params: { id: string } }>("/api/photos/:id/thumb", async (req, reply) => {
    const p = accessiblePhoto(req.params.id, uid(req)) ? db.prepare("SELECT thumb_path FROM photos WHERE id = ?").get(req.params.id) as PhotoRow | undefined : undefined;
    if (p?.thumb_path && receptVan(req.params.id)) {
      const eigen = await beeld(fotoRij(req.params.id)!, "mini").catch(() => null); // lukt het niet, dan toch de gewone, behalve als er iets zwart is gemaakt
      if (eigen) return sendFileRange(req, reply, eigen.file, eigen.mime);
      if (receptVan(req.params.id)?.zwart) return reply.code(404).send();
    }
    const file = p?.thumb_path ? await ensureLocal(p.thumb_path) : null;
    if (!file) return reply.code(404).send();
    return sendFileRange(req, reply, file, "image/webp");
  });

  app.get<{ Params: { id: string }; Querystring: { download?: string } }>("/api/photos/:id/original", async (req, reply) => {
    // Wat de eigenaar zwart maakte, ziet een ander ook niet via het origineel.
    if (receptVan(req.params.id)?.zwart && accessiblePhoto(req.params.id, uid(req)) && !db.prepare("SELECT 1 FROM photos WHERE id=? AND user_id=?").get(req.params.id, uid(req))) {
      const b = await beeld(fotoRij(req.params.id)!, "vol"); return b ? sendFileRange(req, reply, b.file, b.mime) : reply.code(404).send();
    }
    const p = accessiblePhoto(req.params.id, uid(req)) ? db.prepare("SELECT path, mime, filename FROM photos WHERE id = ?").get(req.params.id) as PhotoRow | undefined : undefined;
    const file = p ? await ensureLocal(p.path) : null;
    if (!p || !file) return reply.code(404).send();
    if (req.query.download) reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(p.filename)}`);
    return sendFileRange(req, reply, file, p.mime);
  });

  const addToAlbum = db.prepare("INSERT OR IGNORE INTO album_photos (album_id, photo_id) SELECT ?, id FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL");

  /** Upload (multipart, meerdere bestanden). Met ?album= komen ze ook meteen in dat album. */
  app.post<{ Querystring: { album?: number } }>("/api/photos/upload", async (req, reply) => {
    const userId = uid(req), album = req.query.album;
    if (album && !resourceAccess("album", album, userId, true)) return reply.code(404).send({ error: "In dit album kun je geen foto's zetten" });
    const results: { filename: string; id?: number; duplicate?: boolean; error?: string }[] = [];
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "upload-"));
    try {
      for await (const part of req.files()) {
        if (!isMediaFile(part.filename)) { results.push({ filename: part.filename, error: "Geen foto of video" }); part.file.resume(); continue; }
        const tmp = path.join(tmpDir, `${Date.now()}-${path.basename(part.filename)}`);
        const { release } = await spoolUpload(part.file, tmp, userId);
        try {
        // Optioneel veld 'lastModified' (ms) vóór het bestand: gebruikt als datum als er geen EXIF is.
        const lmField = part.fields.lastModified as { value?: string } | { value?: string }[] | undefined;
        const lastModified = Number((Array.isArray(lmField) ? lmField.at(-1) : lmField)?.value);
        if (lastModified > 0) fs.utimesSync(tmp, lastModified / 1000, lastModified / 1000);
        try {
          const r = await addPhotoFromFile(tmp, { filename: part.filename }, { move: true, userId, reserved: true });
          // Een album en een map op je telefoon hebben hun eigen omgeving; anders telt wat er open staat.
          const map = telefoonmap(req), blijft = omgevingenBlocked();
          // Een map die we nog niet kenden, staat daarna bij je omgevingen om ergens anders te zetten.
          if (map && !blijft) { const o = plekVan(userId, "telefoonmap", map); if (o) zetPlek(userId, "telefoonmap", map, o.id); }
          const plek = r.duplicate ? undefined : album ? plekVan(userId, "album", album, resourceOwner("album", album) ?? undefined) : map ? plekVan(userId, "telefoonmap", map) : undefined;
          if (plek) { if (!plek.vast && !blijft) zetPlek(userId, "foto", r.id, plek.id); } else if (!r.duplicate) plaatsNieuw(req, userId, "foto", r.id);
          // Opnieuw kijken: het delen kan tijdens een lange upload gestopt zijn.
          if (album && resourceAccess("album", album, userId, true) && addToAlbum.run(album, r.id, userId).changes) erbij("album", Number(album), [r.id], userId);
          results.push({ filename: part.filename, ...r });
        } catch (e) {
          results.push({ filename: part.filename, error: (e as Error).message });
        }
        } finally { release(); }
      }
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return results;
  });

  app.post<{ Params: { id: string } }>("/api/photos/:id/restore", async (req, reply) => {
    const r = db.prepare("UPDATE photos SET deleted_at = NULL WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    return { ok: true };
  });

  app.patch<{ Params: { id: string }; Body: { is_favorite?: boolean; description?: string; taken_at?: number } }>("/api/photos/:id", async (req, reply) => {
    const b = req.body ?? {};
    const r = db.prepare("UPDATE photos SET is_favorite = COALESCE(?, is_favorite), description = COALESCE(?, description), taken_at = COALESCE(?, taken_at) WHERE id = ? AND user_id = ?")
      .run(b.is_favorite === undefined ? null : Number(b.is_favorite), b.description ?? null, b.taken_at ?? null, req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/photos/:id", async (req, reply) => {
    // Zacht verwijderen: na een tijd definitief (src/prullenbak.ts).
    const r = db.prepare("UPDATE photos SET deleted_at = ? WHERE id = ? AND user_id = ? AND deleted_at IS NULL").run(Date.now(), req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send();
    return { ok: true, trash: true };
  });

  // ── Albums ──
  app.get<{ Querystring: { omgeving?: string } }>("/api/albums", async (req) =>
    withSharing("album", db.prepare(`SELECT a.id, a.name, a.user_id AS ownerId, CASE WHEN a.user_id=? THEN 'owner' ELSE (SELECT role FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id=? AND s.status='accepted') END AS role, COUNT(p.id) AS count${metOmgeving(uid(req), "album", "a.id", "a.user_id")},
      (SELECT ap2.photo_id FROM album_photos ap2 JOIN photos p2 ON p2.id=ap2.photo_id WHERE ap2.album_id=a.id AND p2.deleted_at IS NULL ORDER BY p2.taken_at DESC LIMIT 1) AS cover_id
      FROM albums a LEFT JOIN album_photos ap ON ap.album_id=a.id LEFT JOIN photos p ON p.id=ap.photo_id AND p.deleted_at IS NULL
      WHERE (a.user_id=? OR EXISTS (SELECT 1 FROM resource_shares s WHERE s.kind='album' AND s.resource_id=a.id AND s.member_id=? AND s.status='accepted')) AND ${inOmgevingSql(uid(req), Number(req.query.omgeving) || undefined, "album", "a.id", "a.user_id")} GROUP BY a.id ORDER BY a.name COLLATE NOCASE, a.id`).all(uid(req), uid(req), uid(req), uid(req)) as { id: number; ownerId: number }[], uid(req)));

  app.post<{ Body: { name: string } }>("/api/albums", async (req, reply) => {
    const name = String(req.body?.name ?? "").trim();
    if (!name) return reply.code(400).send({ error: "Geef het album een naam" });
    const nieuw = db.prepare("INSERT OR IGNORE INTO albums (name, user_id) VALUES (?, ?)").run(name, uid(req));
    if (nieuw.changes) plaatsNieuw(req, uid(req), "album", Number(nieuw.lastInsertRowid));
    return db.prepare("SELECT id, name FROM albums WHERE name = ? AND user_id = ?").get(name, uid(req));
  });

  app.patch<{ Params: { id: string }; Body: { name: string } }>("/api/albums/:id", async (req, reply) => {
    const name = req.body.name.trim(), me = uid(req);
    if (!name) return reply.code(400).send({ error: "Geef het album een naam" });
    if (db.prepare("SELECT 1 FROM albums WHERE name = ? AND user_id = ? AND id != ?").get(name, me, req.params.id)) return reply.code(409).send({ error: "Je hebt al een album met deze naam" });
    const r = db.prepare("UPDATE albums SET name = ? WHERE id = ? AND user_id = ?").run(name, req.params.id, me);
    return r.changes ? { ok: true } : reply.code(404).send({ error: "Niet gevonden" });
  });

  app.post<{ Params: { id: string }; Body: { photo_ids: number[] } }>("/api/albums/:id/photos", async (req, reply) => {
    const me = uid(req);
    if (!resourceAccess("album", req.params.id, me, true)) return reply.code(404).send({ error: "Niet gevonden" });
    const nieuw = db.transaction(() => {
      const er = (req.body?.photo_ids ?? []).filter((pid) => addToAlbum.run(req.params.id, pid, me).changes);
      erbij("album", Number(req.params.id), er, me); return er;
    })();
    return { ok: true, nieuw };
  });

  app.delete<{ Params: { id: string; photoId: string } }>("/api/albums/:id/photos/:photoId", async (req, reply) => {
    if (!resourceAccess("album", req.params.id, uid(req), true)) return reply.code(404).send({ error: "Niet gevonden" });
    db.prepare("DELETE FROM album_photos WHERE album_id = ? AND photo_id = ?").run(req.params.id, req.params.photoId);
    return { ok: true };
  });

  app.delete<{ Params: { id: string } }>("/api/albums/:id", async (req, reply) => {
    const r = db.prepare("DELETE FROM albums WHERE id = ? AND user_id = ?").run(req.params.id, uid(req));
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    stopDelen("album", Number(req.params.id));
    return { ok: true };
  });
}
