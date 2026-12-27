import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { db } from "../../db.js";
import { requireAuth, uid } from "../../auth.js";
import { ensureLocal } from "../../blobs.js";
import { runtime } from "../../cluster/runtime.js";
import { getUser } from "../../users.js";
import { boundedWork } from "../../work.js";
import { inOmgevingSql } from "../../omgevingen/index.js";
import { object, string, integer } from "../../apiContract.js";
import { cosine, FacesUnavailable, onnxEngine, type Face, type FaceEngine } from "./engine.js";
import { accessiblePhoto } from "../../delen/toegang.js";

/**
 * Gezichtsherkenning voor foto's: alleen als de gebruiker het zelf aanzet (gezichten zijn biometrische gegevens, AVG
 * artikel 9), helemaal op de eigen server. Uitzetten wist alle gezichten, groepen en namen van die gebruiker.
 *
 * Elk gevonden gezicht krijgt 128 getallen (een "vingerafdruk" van het gezicht). Lijkt een nieuw gezicht genoeg op een
 * bekend gezicht, dan komt het in dezelfde groep en krijgt het dezelfde naam. De gebruiker geeft groepen een naam,
 * voegt groepen samen door dezelfde naam te geven, en haalt verkeerde gezichten eruit.
 */
export const FACES_FEATURE = "faces-v1";
/** Vanaf deze overeenkomst (cosinus) zien we twee gezichten als dezelfde persoon. SFace geeft 0,363 als grens; wij zijn wat strenger. */
export const MATCH = 0.45;

let engine: FaceEngine = onnxEngine;
/** Voor tests: een nagebootste herkenner. */
export function setFaceEngine(e: FaceEngine) { engine = e; engineState = "unknown"; }
let engineState: "unknown" | "ok" | "unavailable" = "unknown";
let engineCheckedAt = 0;

const enc = (v: Float32Array) => Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("base64");
const dec = (s: string) => { const b = Buffer.from(s, "base64"); return new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4); };

export const facesEnabled = (userId: number) => !!(db.prepare("SELECT enabled FROM face_users WHERE user_id=?").get(userId) as { enabled: number } | undefined)?.enabled;
const writable = () => runtime.isLeader() && !runtime.featuresBlocked() && !runtime.featureMissing(FACES_FEATURE);

/** Bekende gezichten per gebruiker in het geheugen (vingerafdrukken uit de database lezen is te traag per foto). */
type Known = { id: number; vec: Float32Array; cluster: number; person: number | null };
const known = new Map<number, Known[]>();
function knownFaces(userId: number): Known[] {
  let k = known.get(userId);
  if (!k) {
    k = (db.prepare("SELECT id, embedding, cluster, person_id FROM faces WHERE user_id=? AND cluster IS NOT NULL").all(userId) as { id: number; embedding: string; cluster: number; person_id: number | null }[])
      .map((r) => ({ id: r.id, vec: dec(r.embedding), cluster: r.cluster, person: r.person_id }));
    known.set(userId, k);
  }
  return k;
}
const forget = (userId: number) => known.delete(userId);

/** Beste bekende match: een gezicht met een naam gaat voor, anders het meest gelijkende gezicht. */
export function bestMatch(list: Known[], vec: Float32Array): Known | undefined {
  let best: Known | undefined, bestSim = MATCH, named: Known | undefined, namedSim = MATCH;
  for (const k of list) {
    const s = cosine(k.vec, vec);
    if (s >= bestSim) { best = k; bestSim = s; }
    if (k.person !== null && s >= namedSim) { named = k; namedSim = s; }
  }
  return named ?? best;
}

function storeFaces(photoId: number, userId: number, faces: Face[]) {
  const list = knownFaces(userId);
  db.transaction(() => {
    db.prepare("DELETE FROM faces WHERE photo_id=? AND user_id=?").run(photoId, userId);
    const ins = db.prepare("INSERT INTO faces (photo_id, user_id, x, y, w, h, score, embedding, cluster, person_id, manual, created) VALUES (?,?,?,?,?,?,?,?,?,?,0,?)");
    const setCluster = db.prepare("UPDATE faces SET cluster=? WHERE id=?");
    for (const f of faces) {
      const m = bestMatch(list, f.embedding);
      const id = Number(ins.run(photoId, userId, ...f.box, f.score, enc(f.embedding), m?.cluster ?? null, m?.person ?? null, Date.now()).lastInsertRowid);
      const cluster = m?.cluster ?? id;
      if (!m) setCluster.run(cluster, id);
      list.push({ id, vec: f.embedding, cluster, person: m?.person ?? null });
    }
    db.prepare("INSERT INTO face_scans (photo_id, user_id, status, faces, error, updated) VALUES (?,?,?,?,NULL,?) ON CONFLICT(photo_id) DO UPDATE SET status=excluded.status, faces=excluded.faces, error=NULL, updated=excluded.updated")
      .run(photoId, userId, "done", faces.length, Date.now());
  })();
}

let draining = false;
/** Verwerkt een paar foto's van gebruikers die gezichtsherkenning aan hebben. Draait op de leider, elke 10 seconden. */
export async function drainFaces(limit = 15) {
  if (!runtime.isLeader()) known.clear(); // na een wissel van leider kan de lijst in het geheugen verouderd zijn
  if (draining || !writable()) return 0;
  if (engineState === "unavailable" && Date.now() - engineCheckedAt < 10 * 60_000) return 0;
  draining = true;
  let done = 0;
  try {
    const todo = db.prepare(`SELECT p.id, p.user_id, p.path, p.thumb_path, p.width, p.height, p.size FROM photos p JOIN face_users u ON u.user_id = p.user_id AND u.enabled = 1
      LEFT JOIN face_scans s ON s.photo_id = p.id WHERE s.photo_id IS NULL AND p.deleted_at IS NULL AND p.is_video = 0 ORDER BY p.taken_at DESC LIMIT ?`).all(limit) as
      { id: number; user_id: number; path: string; thumb_path: string | null; width: number | null; height: number | null; size: number }[];
    for (const p of todo) {
      if (!writable()) break;
      let faces: Face[] | undefined, error: string | undefined;
      try {
        faces = await boundedWork("faces", 1, async () => {
          const original = (p.width ?? 0) * (p.height ?? 0) <= 100_000_000 && p.size <= 200 * 1024 ** 2 ? await ensureLocal(p.path, { stil: true }) : null;
          try { if (original) return await engine.analyze(original); } catch (e) { if (e instanceof FacesUnavailable) throw e; }
          // HEIC, RAW en dergelijke: dan het voorbeeldplaatje (kleiner, maar vaak goed genoeg).
          const thumb = p.thumb_path ? await ensureLocal(p.thumb_path, { stil: true }) : null;
          if (!thumb) throw new Error("Foto nog niet beschikbaar");
          return engine.analyze(thumb);
        });
        engineState = "ok";
      } catch (e) {
        if (e instanceof FacesUnavailable) { engineState = "unavailable"; engineCheckedAt = Date.now(); break; }
        error = "Deze foto kon niet worden bekeken";
      }
      if (runtime.enabled && !(await runtime.waitDurable())) break;
      // Pas na het wachten kijken of het nog mag: zet iemand het intussen uit, dan mag er niets meer bij komen.
      if (!writable() || getUser(p.user_id)?.status !== "active" || !facesEnabled(p.user_id) || !db.prepare("SELECT 1 FROM photos WHERE id=? AND deleted_at IS NULL").get(p.id)) continue;
      if (faces) storeFaces(p.id, p.user_id, faces);
      else db.prepare("INSERT OR REPLACE INTO face_scans (photo_id, user_id, status, faces, error, updated) VALUES (?,?,'failed',0,?,?)").run(p.id, p.user_id, error ?? null, Date.now());
      done++;
    }
  } finally { draining = false; }
  return done;
}

/** Alles van één gebruiker wissen (uitzetten, of het account verdwijnt). */
export function eraseFaces(userId: number) {
  db.transaction(() => {
    for (const t of ["faces", "face_scans", "face_people"]) db.prepare(`DELETE FROM ${t} WHERE user_id=?`).run(userId);
  })();
  forget(userId);
}

function personByName(userId: number, name: string): number {
  db.prepare("INSERT OR IGNORE INTO face_people (user_id, name, created) VALUES (?,?,?)").run(userId, name, Date.now());
  return (db.prepare("SELECT id FROM face_people WHERE user_id=? AND name=?").get(userId, name) as { id: number }).id;
}

/** Een losgehaald gezicht begint een eigen groep met een nummer onder nul (zie remove). */
const clusterId = integer(Number.MIN_SAFE_INTEGER);
const cleanName = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

export function faceRoutes(app: FastifyInstance) {
  app.addHook("preHandler", requireAuth);
  app.addHook("preHandler", async (req, reply) => {
    if (req.method !== "GET" && !writable()) return reply.code(503).header("Retry-After", "30").send({ error: runtime.featureMissing(FACES_FEATURE) ? "Gezichtsherkenning werkt na de update van alle servers" : "Even geduld, de cloud is bezig" });
  });

  app.get<{ Querystring: { omgeving?: string } }>("/api/faces", async (req) => {
    const me = uid(req), hier = (p: string) => inOmgevingSql(me, Number(req.query.omgeving) || undefined, "foto", `${p}.id`), open = hier("p") !== "1";
    const enabled = facesEnabled(me);
    if (!enabled) return { enabled, available: engineState !== "unavailable", people: [], groups: [], progress: { done: 0, total: 0 } };
    const total = (db.prepare("SELECT COUNT(*) AS n FROM photos WHERE user_id=? AND deleted_at IS NULL AND is_video=0").get(me) as { n: number }).n;
    const doneCount = (db.prepare("SELECT COUNT(*) AS n FROM face_scans s JOIN photos p ON p.id=s.photo_id WHERE s.user_id=? AND p.deleted_at IS NULL").get(me) as { n: number }).n;
    const people = db.prepare(`SELECT pe.id, pe.name, COUNT(DISTINCT f.photo_id) AS count,
        (SELECT f2.id FROM faces f2 JOIN photos p2 ON p2.id=f2.photo_id WHERE f2.person_id=pe.id AND p2.deleted_at IS NULL AND ${hier("p2")} ORDER BY f2.score*f2.w DESC LIMIT 1) AS cover
      FROM face_people pe LEFT JOIN faces f ON f.person_id=pe.id AND f.photo_id IN (SELECT p.id FROM photos p WHERE p.user_id=? AND p.deleted_at IS NULL AND ${hier("p")})
      WHERE pe.user_id=? GROUP BY pe.id HAVING count >= ${open ? 1 : 0} ORDER BY count DESC, pe.name`).all(me, me);
    const groups = db.prepare(`SELECT f.cluster, COUNT(DISTINCT f.photo_id) AS count, (SELECT f2.id FROM faces f2 WHERE f2.user_id=f.user_id AND f2.cluster=f.cluster ${open ? `AND f2.photo_id IN (SELECT p2.id FROM photos p2 WHERE p2.deleted_at IS NULL AND ${hier("p2")})` : ""} ORDER BY f2.score*f2.w DESC LIMIT 1) AS cover
      FROM faces f JOIN photos p ON p.id=f.photo_id AND p.deleted_at IS NULL WHERE f.user_id=? AND f.person_id IS NULL AND f.cluster IS NOT NULL AND ${hier("p")}
      GROUP BY f.cluster HAVING COUNT(DISTINCT f.photo_id) >= 2 ORDER BY count DESC LIMIT 60`).all(me);
    return { enabled, available: engineState !== "unavailable", progress: { done: doneCount, total }, people, groups };
  });

  app.put<{ Body: { enabled: boolean } }>("/api/faces/settings", { schema: { body: object({ enabled: { type: "boolean" } }, ["enabled"]) } }, async (req) => {
    const me = uid(req);
    if (!req.body.enabled) eraseFaces(me);
    db.prepare("INSERT INTO face_users (user_id, enabled, updated) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET enabled=excluded.enabled, updated=excluded.updated").run(me, req.body.enabled ? 1 : 0, Date.now());
    if (req.body.enabled) engineState = "unknown";
    return { ok: true, enabled: req.body.enabled };
  });

  /** Gezichten in een groep (om te controleren voor je een naam geeft). */
  app.get<{ Querystring: { cluster?: number; person?: number } }>("/api/faces/list", { schema: { querystring: object({ cluster: clusterId, person: integer(1) }) } }, async (req, reply) => {
    const me = uid(req);
    if (!req.query.cluster === !req.query.person) return reply.code(400).send({ error: "Kies een groep of een persoon" });
    return db.prepare(`SELECT f.id, f.photo_id AS photoId FROM faces f JOIN photos p ON p.id=f.photo_id AND p.deleted_at IS NULL WHERE f.user_id=? AND ${req.query.cluster ? "f.cluster=? AND f.person_id IS NULL" : "f.person_id=?"} ORDER BY p.taken_at DESC LIMIT 200`)
      .all(me, req.query.cluster ?? req.query.person);
  });

  /** Uitsnede van één gezicht, voor de lijst met personen. */
  app.get<{ Params: { id: string } }>("/api/faces/:id/image", async (req, reply) => {
    const f = db.prepare("SELECT f.x, f.y, f.w, f.h, p.path, p.thumb_path FROM faces f JOIN photos p ON p.id=f.photo_id WHERE f.id=? AND f.user_id=?").get(Number(req.params.id) || 0, uid(req)) as
      { x: number; y: number; w: number; h: number; path: string; thumb_path: string | null } | undefined;
    if (!f) return reply.code(404).send({ error: "Niet gevonden" });
    const crop = async (file: string) => {
      const img = sharp(file, { failOn: "none", limitInputPixels: 100_000_000 }).rotate();
      const { data, info } = await img.toBuffer({ resolveWithObject: true });
      const W = info.width, H = info.height, m = 0.35;
      const left = Math.max(0, Math.floor((f.x - f.w * m) * W)), top = Math.max(0, Math.floor((f.y - f.h * m) * H));
      const width = Math.max(1, Math.min(W - left, Math.ceil(f.w * (1 + 2 * m) * W))), height = Math.max(1, Math.min(H - top, Math.ceil(f.h * (1 + 2 * m) * H)));
      return sharp(data).extract({ left, top, width, height }).resize(160, 160, { fit: "cover" }).webp({ quality: 80 }).toBuffer();
    };
    const out = await boundedWork("thumbnails", 2, async () => {
      const original = await ensureLocal(f.path, { stil: true });
      try { if (original) return await crop(original); } catch { /* bijv. HEIC: dan het voorbeeldplaatje */ }
      const thumb = f.thumb_path ? await ensureLocal(f.thumb_path, { stil: true }) : null;
      return thumb ? crop(thumb).catch(() => null) : null;
    });
    if (!out) return reply.code(404).send();
    return reply.type("image/webp").header("Cache-Control", "private, max-age=86400").send(out);
  });

  /** Naam geven aan een groep of één gezicht. Dezelfde naam als een bestaande persoon voegt ze samen. */
  app.post<{ Body: { name: string; cluster?: number; face?: number } }>("/api/faces/name", {
    schema: { body: object({ name: { ...string(80), minLength: 1 }, cluster: clusterId, face: integer(1) }, ["name"]) },
  }, async (req, reply) => {
    const me = uid(req), name = cleanName(req.body.name);
    if (!name || !req.body.cluster === !req.body.face) return reply.code(400).send({ error: "Geef een naam en kies een groep of gezicht" });
    const person = db.transaction(() => {
      const id = personByName(me, name);
      const r = req.body.cluster
        ? db.prepare("UPDATE faces SET person_id=?, manual=1 WHERE user_id=? AND cluster=? AND person_id IS NULL").run(id, me, req.body.cluster)
        : db.prepare("UPDATE faces SET person_id=?, manual=1 WHERE user_id=? AND id=?").run(id, me, req.body.face);
      if (!r.changes) throw Object.assign(new Error("Niet gevonden"), { statusCode: 404 });
      return id;
    })();
    forget(me);
    return { ok: true, person };
  });

  /** "Dit is iemand anders": het gezicht los van zijn groep en naam. */
  app.post<{ Params: { id: string } }>("/api/faces/:id/remove", async (req, reply) => {
    const me = uid(req), id = Number(req.params.id) || 0;
    const r = db.prepare("UPDATE faces SET person_id=NULL, cluster=-id, manual=1 WHERE id=? AND user_id=?").run(id, me);
    if (!r.changes) return reply.code(404).send({ error: "Niet gevonden" });
    forget(me);
    return { ok: true };
  });

  app.patch<{ Params: { id: string }; Body: { name: string } }>("/api/faces/people/:id", { schema: { body: object({ name: { ...string(80), minLength: 1 } }, ["name"]) } }, async (req, reply) => {
    const me = uid(req), id = Number(req.params.id) || 0, name = cleanName(req.body.name);
    if (!name) return reply.code(400).send({ error: "Geef een naam" });
    const other = db.prepare("SELECT id FROM face_people WHERE user_id=? AND name=? AND id<>?").get(me, name, id) as { id: number } | undefined;
    const ok = db.transaction(() => {
      if (!db.prepare("SELECT 1 FROM face_people WHERE id=? AND user_id=?").get(id, me)) return false;
      if (other) { // samenvoegen met de persoon die al zo heet
        db.prepare("UPDATE faces SET person_id=? WHERE person_id=? AND user_id=?").run(other.id, id, me);
        db.prepare("DELETE FROM face_people WHERE id=? AND user_id=?").run(id, me);
      } else db.prepare("UPDATE face_people SET name=? WHERE id=? AND user_id=?").run(name, id, me);
      return true;
    })();
    if (!ok) return reply.code(404).send({ error: "Niet gevonden" });
    forget(me);
    return { ok: true, person: other?.id ?? id };
  });

  /** Naam weghalen: de gezichten blijven, als groep zonder naam. */
  app.delete<{ Params: { id: string } }>("/api/faces/people/:id", async (req, reply) => {
    const me = uid(req), id = Number(req.params.id) || 0;
    const ok = db.transaction(() => {
      db.prepare("UPDATE faces SET person_id=NULL WHERE person_id=? AND user_id=?").run(id, me);
      return db.prepare("DELETE FROM face_people WHERE id=? AND user_id=?").run(id, me).changes > 0;
    })();
    if (!ok) return reply.code(404).send({ error: "Niet gevonden" });
    forget(me);
    return { ok: true };
  });

  /** Wie staat er op deze foto (voor de fotoweergave). */
  app.get<{ Params: { id: string } }>("/api/photos/:id/faces", async (req, reply) => {
    if (!accessiblePhoto(req.params.id, uid(req))) return reply.code(404).send({ error: "Niet gevonden" });
    return db.prepare("SELECT f.id, f.x, f.y, f.w, f.h, pe.id AS personId, pe.name FROM faces f LEFT JOIN face_people pe ON pe.id=f.person_id WHERE f.photo_id=? AND f.user_id=? ORDER BY f.x")
      .all(req.params.id, uid(req));
  });
}
