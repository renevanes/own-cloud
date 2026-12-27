/** Iets doen met meer foto's tegelijk. Wat niet van jou is slaan we over; het antwoord zegt bij welke foto's er iets veranderde, zodat het scherm het kan terugdraaien. */
import path from "node:path";
import type { FastifyInstance } from "fastify";
import { integer, list, object, string } from "../apiContract.js";
import { uid } from "../auth.js";
import { stuurZip, type Rij } from "../bestanden/zip.js";
import { db } from "../db.js";
import { beeld, fotoRij, receptVan } from "./beeld.js";
import { accessiblePhoto, resourceAccess } from "../delen/toegang.js";

/** Zoveel foto's in één zip: het adres van de download moet niet te lang worden. */
const MAX_ZIP = 500;
const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });

/** Twee foto's met dezelfde naam (IMG_0001.jpg van twee telefoons) krijgen een nummer erachter. */
export function eigenNaam(naam: string, gebruikt: Set<string>) {
  const { name, ext } = path.parse(naam.replace(/[/\\]/g, "_").replace(/^\.+/, "_") || "foto");
  let uit = `${name}${ext}`;
  for (let n = 2; gebruikt.has(uit.toLowerCase()); n++) uit = `${name} (${n})${ext}`;
  gebruikt.add(uit.toLowerCase()); return uit;
}

export function samenRoutes(app: FastifyInstance) {
  type Doe = { ids: number[]; weg?: boolean; favoriet?: boolean; tag?: string; tagWeg?: string; uitAlbum?: number };
  app.post<{ Body: Doe }>("/api/photos/samen", {
    schema: { body: object({ ids: { ...list(integer(1), 1000), minItems: 1 }, weg: { type: "boolean" }, favoriet: { type: "boolean" }, tag: string(120), tagWeg: string(120), uitAlbum: integer(1) }, ["ids"]) },
  }, async (req) => {
    const me = uid(req), b = req.body, ids = JSON.stringify(b.ids), gedaan = new Set<number>();
    const doe = (sql: string, ...waarden: unknown[]) => { for (const id of db.prepare(sql).pluck().all(...waarden) as number[]) gedaan.add(id); };
    const tag = (t: string) => t.trim().toLocaleLowerCase("nl-NL");
    if (b.uitAlbum && !resourceAccess("album", b.uitAlbum, me, true)) throw fout(404, "Uit dit album kun je geen foto's halen");
    const EIGEN = "id IN (SELECT value FROM json_each(?)) AND user_id = ?";
    db.transaction(() => {
      if (b.weg === true) doe(`UPDATE photos SET deleted_at = ? WHERE ${EIGEN} AND deleted_at IS NULL RETURNING id`, Date.now(), ids, me);
      if (b.weg === false) doe(`UPDATE photos SET deleted_at = NULL WHERE ${EIGEN} AND deleted_at IS NOT NULL RETURNING id`, ids, me);
      if (b.favoriet !== undefined) doe(`UPDATE photos SET is_favorite = ? WHERE ${EIGEN} AND deleted_at IS NULL AND is_favorite <> ? RETURNING id`, Number(b.favoriet), ids, me, Number(b.favoriet));
      if (b.tag && tag(b.tag)) doe(`INSERT OR IGNORE INTO photo_tags (photo_id, tag) SELECT id, ? FROM photos WHERE ${EIGEN} AND deleted_at IS NULL AND (SELECT COUNT(*) FROM photo_tags t WHERE t.photo_id = photos.id) < 50 RETURNING photo_id`, tag(b.tag), ids, me);
      if (b.tagWeg) doe(`DELETE FROM photo_tags WHERE tag = ? AND photo_id IN (SELECT id FROM photos WHERE ${EIGEN}) RETURNING photo_id`, tag(b.tagWeg), ids, me);
      if (b.uitAlbum) doe("DELETE FROM album_photos WHERE album_id = ? AND photo_id IN (SELECT value FROM json_each(?)) RETURNING photo_id", b.uitAlbum, ids);
    })();
    // `ander` = hoeveel van de gevraagde foto's niet van jou zijn, `eigen` = hoeveel van de gewijzigde wel.
    const alle = [...gedaan], vanMij = (l: string) => db.prepare(`SELECT COUNT(*) FROM photos WHERE ${EIGEN}`).pluck().get(l, me) as number;
    return { ok: true, gedaan: alle, eigen: vanMij(JSON.stringify(alle)), ander: new Set(b.ids).size - vanMij(ids) };
  });

  /** Meer foto's als één zipbestand, elk zoals je hem ook los zou downloaden: bewerkt als hij bewerkt is. ?ids=1.2.3 */
  app.get<{ Querystring: { ids: string } }>("/api/photos/zip", { schema: { querystring: object({ ids: { type: "string", pattern: "^\\d{1,12}(\\.\\d{1,12})*$", maxLength: 8000 } }, ["ids"]) } }, async (req, reply) => {
    const me = uid(req), ids = [...new Set(req.query.ids.split(".").map(Number))], gebruikt = new Set<string>();
    if (ids.length > MAX_ZIP) throw fout(413, `Download hooguit ${MAX_ZIP} foto's tegelijk`);
    const wanneer = db.prepare("SELECT taken_at FROM photos WHERE id = ?").pluck();
    const rijen = ids.flatMap((id): Rij[] => {
      const p = accessiblePhoto(id, me) ? fotoRij(id) : undefined; if (!p) return [];
      const bewerkt = !p.is_video && !!receptVan(id);
      return [{ id, is_folder: 0, path: p.path, updated: wanneer.get(id) as number, pad: eigenNaam(bewerkt ? `${path.parse(p.filename).name}-bewerkt.jpg` : p.filename, gebruikt), ...(bewerkt ? { maak: async () => (await beeld(p, "vol"))?.file ?? null } : {}) }];
    });
    if (!rijen.length) throw fout(404, "Deze foto's zijn er niet meer");
    return stuurZip(reply, `fotos-${new Date().toISOString().slice(0, 10)}`, rijen, "zip");
  });
}
