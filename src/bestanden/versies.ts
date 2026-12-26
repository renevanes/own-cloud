/**
 * Oude versies van een bestand. Komt er nieuwe inhoud in een bestaand bestand (vanaf je computer, door te bewerken of met "Nieuwe
 * versie uploaden"), dan blijft de vorige inhoud nog een tijd (src/bewaren.ts) bewaard. De inhoud staat op schijf onder haar eigen SHA-256, net als
 * de bestanden zelf, dus de back-up en het kopiëren naar andere servers gaan vanzelf goed.
 *
 * Versies tellen mee voor de ruimte van de eigenaar, maar mogen zijn cloud nooit vol maken: wordt de ruimte krap, dan gaan de oudste
 * vanzelf weg.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../db.js";
import { requireAuth, uid } from "../auth.js";
import { runtime } from "../cluster/runtime.js";
import { removeUnreferencedFiles, storageLimit, storageUsage } from "../users.js";
import { spoolUpload } from "../work.js";
import { versieAantal, versieDagen } from "../bewaren.js";
import { access } from "./delen.js";
import { magWeg } from "./bewaard.js";
import { sendContent, view } from "./routes.js";
import { addFile, blocked, fail, getFile, uploadDir, type FileRow } from "./store.js";

export const VERSIES_FEATURE = "versies-v1";
/** Zoveel als niemand iets anders kiest (src/bewaren.ts). */
export const MAX_VERSIES = 50;
/** Is er meer dan dit deel van iemands ruimte in gebruik, dan maken oude versies plaats. */
const KRAP = 0.9;

export interface VersieRow { id: number; file_id: number; user_id: number; size: number; sha256: string; path: string; updated: number; vervangen: number }

/** Een server van vóór deze versie kent de tabel niet: dan vervangen we zoals altijd, zonder oude versie. */
const kan = () => !runtime.featureMissing(VERSIES_FEATURE);

function wis(rijen: { id: number; path: string }[]): string[] {
  const weg = db.prepare("DELETE FROM file_versions WHERE id = ?");
  for (const r of rijen) weg.run(r.id);
  return rijen.map((r) => r.path);
}

/** Maakt plaats als iemands ruimte bijna op is, de oudste versies eerst. */
function maakPlaats(user: number): string[] {
  const limiet = storageLimit(user);
  let teveel = limiet > 0 ? (storageUsage().get(user)?.total ?? 0) - limiet * KRAP : 0;
  if (teveel <= 0) return [];
  const weg: VersieRow[] = [];
  for (const v of db.prepare("SELECT * FROM file_versions WHERE user_id = ? ORDER BY vervangen, id").all(user) as VersieRow[]) {
    if (teveel <= 0) break;
    weg.push(v); teveel -= v.size;
  }
  return wis(weg);
}

/**
 * Bewaart wat er nu in het bestand staat, vlak voordat er iets anders in komt; `werk` zet dat andere erin. Alles gaat in één keer.
 * Geeft wat er daarna misschien van de schijf kan (removeUnreferencedFiles kijkt zelf of iets nog in gebruik is).
 */
export function vervang(file: FileRow, werk: () => void, bewaar = true): string[] {
  if (bewaar) magWeg(file);
  return db.transaction(() => {
    const weg = file.path ? [file.path] : [];
    // Een leeg bestand is er alleen omdat een programma het klaarzette voordat het de inhoud stuurde.
    if (bewaar && file.path && file.size && kan())
      db.prepare("INSERT INTO file_versions (file_id, user_id, size, sha256, path, updated, vervangen) VALUES (?,?,?,?,?,?,?)").run(file.id, file.user_id, file.size, file.sha256, file.path, file.updated, Date.now());
    werk();
    if (!kan()) return weg;
    weg.push(...wis(db.prepare("SELECT id, path FROM file_versions WHERE file_id = ? ORDER BY vervangen DESC, id DESC LIMIT -1 OFFSET ?").all(file.id, versieAantal(file.user_id)) as VersieRow[]));
    return [...weg, ...maakPlaats(file.user_id)];
  })();
}

export function wisVersies(user: number) {
  removeUnreferencedFiles(db.transaction(() => wis(db.prepare("SELECT id, path FROM file_versions WHERE user_id = ?").all(user) as VersieRow[]))());
}

/** Elk uur: wat te oud is gaat weg, en wie weinig ruimte over heeft krijgt plaats. */
export function purgeVersies(now = Date.now()) {
  if (!runtime.isLeader() || blocked() || !kan()) return;
  removeUnreferencedFiles(db.transaction(() => [
    ...(db.prepare("SELECT DISTINCT user_id FROM file_versions").pluck().all() as number[]).flatMap((wie) => [
      ...wis(db.prepare("SELECT id, path FROM file_versions WHERE user_id = ? AND vervangen < ?").all(wie, now - versieDagen(wie) * 864e5) as VersieRow[]), ...maakPlaats(wie)]),
  ])());
}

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
