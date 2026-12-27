/**
 * Een album van iemand hier, gedeeld met een kennis in een andere cloud. De foto's blijven hier staan: de andere cloud vraagt per keer welke erin
 * zitten en haalt een foto pas op als iemand hem bekijkt. De sleutel en wie er binnen mag: slot.ts.
 *
 * Net als bij een album met een link (src/photos/albumlink.ts) gaan alleen de foto's van de eigenaar mee: wat huisgenoten erin zetten, deelden zij
 * niet met een andere cloud. En alles gaat de deur uit zonder de plaats en andere gegevens uit het origineel.
 *
 * Mag de ander samen wijzigen, dan komen de foto's die hij erin zet bij de eigenaar van het album te staan, binnen diens ruimte.
 */
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Readable } from "node:stream";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { integer, object, string } from "../apiContract.js";
import { sendFileRange } from "../bereik.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { erbij } from "../delen/erbij.js";
import { plekVan, zetPlek } from "../omgevingen/index.js";
import { beeld, schoneVideo, type FotoRij } from "../photos/beeld.js";
import { addPhotoFromFile, isMediaFile } from "../photos/store.js";
import { checkRateLimit } from "../security/rateLimit.js";
import { standVan } from "../stand.js";
import { spoolUpload } from "../work.js";
import { nette } from "./naam.js";
import { binnen } from "./slot.js";
import { fout } from "./vraag.js";

const VAN = "FROM photos p JOIN album_photos ap ON ap.photo_id = p.id WHERE ap.album_id = ? AND p.user_id = ? AND p.deleted_at IS NULL", MAX = 500, NIET_BEWAREN = "no-store";
interface Album { id: number; user_id: number }
const album = (id: number) => db.prepare("SELECT id, user_id FROM albums WHERE id = ?").get(id) as Album | undefined;

const bewaard = new Map<number, { stand: string; over: { versie: string; aantal: number; omslag: number | null } }>();
/** Hoeveel foto's, welke voorop staat, en een versie die anders wordt zodra er iets verandert. Pas opnieuw als er bij Foto's iets veranderde. */
export function overAlbum(id: number) {
  const a = album(id); if (!a) return { versie: "", aantal: 0, omslag: null };
  const stand = standVan(a.user_id).fotos, er = bewaard.get(id); if (er?.stand === stand) return er.over;
  const som = crypto.createHash("sha256"); let aantal = 0, omslag: number | null = null;
  for (const r of db.prepare(`SELECT p.id, p.taken_at, p.description, (SELECT b.gewijzigd FROM foto_bewerkingen b WHERE b.photo_id = p.id) ${VAN} ORDER BY p.taken_at DESC, p.id DESC`).raw().iterate(id, a.user_id) as IterableIterator<unknown[]>) { omslag ??= r[0] as number; aantal++; som.update(JSON.stringify(r)); }
  const over = { versie: som.digest("base64url").slice(0, 22), aantal, omslag };
  if (bewaard.size >= 200) bewaard.delete(bewaard.keys().next().value!);
  bewaard.set(id, { stand, over }); return over;
}

type Vraag = { Params: { deling: string; foto: string; wat: string }; Querystring: { voor?: number; voorId?: number; aantal?: number; films?: string; naam?: string; tijd?: number } };
export async function fotosUit(app: FastifyInstance) {
  app.removeAllContentTypeParsers(); app.addContentTypeParser("*", (_req, inhoud, klaar) => klaar(null, inhoud));
  const open = (req: FastifyRequest<Vraag>, schrijven = false) => {
    const w = binnen(req, "album"); if (!w) throw fout(401, "Hier is een sleutel voor nodig");
    const a = w.d.id === req.params.deling ? album(w.d.resource_id) : undefined; if (!a) throw fout(404, "Niet gevonden");
    if (schrijven && w.d.role !== "write") throw fout(403, "Je mag dit alleen bekijken");
    return { ...w, a };
  };
  const foto = (a: Album, id: string) => { const p = db.prepare(`SELECT p.id, p.sha256, p.path, p.thumb_path, p.mime, p.size, p.filename, p.is_video ${VAN} AND p.id = ?`).get(a.id, a.user_id, id) as FotoRij | undefined; if (!p) throw fout(404, "Deze foto is er niet meer"); return p; };

  /** Nieuwste eerst, net als op het scherm; verder na de foto `voorId`. */
  app.get<Vraag>("/ocm/foto/:deling/lijst", { schema: { querystring: object({ voor: { type: "integer" }, voorId: integer(0), aantal: integer(1, MAX), films: string(1) }) } }, async (req) => {
    const { a } = open(req), q = req.query, waar = [a.id, a.user_id] as unknown[], extra = (q.films ? " AND p.is_video = 1" : "") + (q.voor === undefined ? "" : " AND (p.taken_at < ? OR (p.taken_at = ? AND p.id < ?))");
    if (q.voor !== undefined) waar.push(q.voor, q.voor, q.voorId ?? 0);
    const rijen = db.prepare(`SELECT p.id, p.filename AS naam, p.width AS breed, p.height AS hoog, p.taken_at AS tijd, p.description AS tekst, p.is_video AS film, (p.thumb_path IS NOT NULL) AS klein, (SELECT b.gewijzigd FROM foto_bewerkingen b WHERE b.photo_id = p.id) AS versie ${VAN}${extra} ORDER BY p.taken_at DESC, p.id DESC LIMIT ?`).all(...waar, q.aantal ?? 120);
    return { fotos: rijen };
  });
  app.get<Vraag>("/ocm/foto/:deling/:foto/:wat", async (req, reply) => {
    const p = foto(open(req).a, req.params.foto), wat = req.params.wat;
    const b = wat === "klein" ? (p.is_video ? (p.thumb_path ? await ensureLocal(p.thumb_path).then((file) => file && { file, mime: "image/webp" }) : null) : await beeld(p, "mini"))
      : wat === "film" && p.is_video ? await schoneVideo(p).then((file) => file && { file, mime: p.mime })
      : (wat === "beeld" || wat === "vol") && !p.is_video ? await beeld(p, wat === "vol" ? "vol" : "groot", { schoon: true }) : null;
    if (!b) throw fout(404, "Deze foto is er niet meer");
    return sendFileRange(req, reply, b.file, b.mime, NIET_BEWAREN);
  });

  app.put<Vraag>("/ocm/foto/:deling", { schema: { querystring: object({ naam: string(240), tijd: { type: "integer" } }, ["naam", "tijd"]) } }, async (req) => {
    const { m, a } = open(req, true), naam = path.basename(nette(req.query.naam, 200, "foto.jpg").replace(/[/\\]/g, "_")); checkRateLimit(`ocm-foto-erbij:${m.id}`, 1000);
    if (!isMediaFile(naam)) throw fout(415, "Geen foto of video");
    const map = fs.mkdtempSync(path.join(os.tmpdir(), "foto-erbij-")), tmp = path.join(map, naam);
    try {
      const { release } = await spoolUpload(req.body as Readable, tmp, a.user_id);
      try {
        const r = await addPhotoFromFile(tmp, { filename: naam, takenAt: req.query.tijd }, { move: true, reserved: true, userId: a.user_id });
        open(req, true); // opnieuw kijken: het delen kan tijdens een lange upload gestopt zijn
        const plek = r.duplicate ? undefined : plekVan(a.user_id, "album", a.id, a.user_id); if (plek && !plek.vast) zetPlek(a.user_id, "foto", r.id, plek.id);
        if (db.prepare("INSERT OR IGNORE INTO album_photos (album_id, photo_id) SELECT ?, id FROM photos WHERE id = ? AND user_id = ? AND deleted_at IS NULL").run(a.id, r.id, a.user_id).changes) erbij("album", a.id, [r.id], m.schaduw);
        return { ok: true };
      } finally { release(); }
    } finally { fs.rmSync(map, { recursive: true, force: true }); }
  });
  /** Uit het album; bij de eigenaar blijft de foto zelf staan. */
  app.delete<Vraag>("/ocm/foto/:deling/:foto", async (req) => { const { a } = open(req, true); db.prepare("DELETE FROM album_photos WHERE album_id = ? AND photo_id = ?").run(a.id, foto(a, req.params.foto).id); return { ok: true }; });
}
