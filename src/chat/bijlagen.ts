/**
 * Foto's en bestanden in een gesprek. Ze blijven staan waar ze staan; het bericht wijst er alleen naar. Wie het bericht mag zien, mag ze bekijken,
 * zolang het bericht er staat en wie het stuurde er zelf nog bij mag. Haal je het bericht of het bestand weg, dan kan niemand er meer bij.
 */
import type { FastifyReply, FastifyRequest } from "fastify";
import { ensureLocal } from "../blobs.js";
import { sendFileRange } from "../bereik.js";
import { access } from "../bestanden/delen.js";
import { getFile, type FileRow } from "../bestanden/basis.js";
import { grootVan, isPlaatje, miniVan } from "../bestanden/plaatjes.js";
import { viewType } from "../bestanden/store.js";
import { sendContent } from "../bestanden/stuur.js";
import { db } from "../db.js";
import { accessiblePhoto } from "../delen/toegang.js";
import { deeltNamens } from "../groepen/index.js";
import { magGedeeld } from "../kluis/plek.js";
import { beeld, fotoRij, schoneVideo, type FotoRij } from "../photos/beeld.js";
import { fout } from "./wie.js";

export interface Keuze { soort: "bestand" | "foto"; id: number }
export interface Bijlage { id: number; bericht_id: number; soort: Keuze["soort"]; ding: number; naam: string; grootte: number; kijk: "" | "beeld" | "film" }
type Nieuw = Omit<Bijlage, "id" | "bericht_id">;

const bestandVan = (id: number, wie: number): FileRow | null => { const a = access(id, wie); return a && !a.file.deleted_at && !a.file.is_folder ? a.file : null; };
const fotoVan = (id: number, wie: number): FotoRij | null => (accessiblePhoto(id, wie) && db.prepare("SELECT 1 FROM photos WHERE id = ? AND deleted_at IS NULL").get(id) ? fotoRij(id) ?? null : null);

/** Mag deze persoon dit in een gesprek met deze mensen zetten? Wat van een ander is alleen als iedereen er al bij mag. */
export function meesturen(ik: number, k: Keuze, mensen: number[]): Nieuw {
  const vanAnder = () => fout(403, "Dit is van een ander, en niet iedereen in dit gesprek mag het zien. Vraag de eigenaar om het te delen.");
  if (k.soort === "bestand") {
    const f = bestandVan(k.id, ik); if (!f) throw fout(404, "Dit bestand is er niet meer");
    if (!deeltNamens(f.user_id, ik) && !mensen.every((m) => bestandVan(f.id, m))) throw vanAnder();
    magGedeeld(f.user_id, f.id);
    const type = viewType(f.name);
    return { soort: "bestand", ding: f.id, naam: f.name, grootte: f.size ?? 0, kijk: isPlaatje(f) ? "beeld" : type?.startsWith("video/") ? "film" : "" };
  }
  const p = fotoVan(k.id, ik); if (!p) throw fout(404, "Deze foto is er niet meer");
  if (!db.prepare("SELECT 1 FROM photos WHERE id = ? AND user_id = ?").get(p.id, ik) && !mensen.every((m) => fotoVan(p.id, m))) throw vanAnder();
  return { soort: "foto", ding: p.id, naam: p.filename, grootte: p.size, kijk: p.is_video ? "film" : "beeld" };
}
export const HOE = ["klein", "beeld", "inhoud"] as const;
export type Hoe = (typeof HOE)[number];
/** Staat het er nog, en mag wie het stuurde er nog bij? */
export const erNog = (b: Bijlage, van: number) => (b.soort === "bestand" ? !!bestandVan(b.ding, van) : !!fotoVan(b.ding, van));

/** `klein` = voor in het gesprek, `beeld` = een foto op schermformaat. Een foto gaat zonder de plek waar hij gemaakt is, net als bij een link naar een album. */
export async function stuur(req: FastifyRequest, reply: FastifyReply, b: Bijlage, van: number, hoe: Hoe, download: boolean) {
  const mis = () => reply.code(404).send({ error: b.soort === "foto" ? "Deze foto is er niet meer" : "Dit bestand is er niet meer" });
  if (!erNog(b, van)) return mis();
  if (b.soort === "bestand") {
    const f = getFile(b.ding)!; if (hoe === "inhoud") return sendContent(req, reply, f, download);
    const bron = hoe === "beeld" && isPlaatje(f) && f.path ? await ensureLocal(f.path) : null, plaat = !isPlaatje(f) ? null : hoe === "klein" ? await miniVan(f) : bron && await grootVan(f, bron).catch(() => null);
    return plaat ? sendFileRange(req, reply, plaat, "image/webp", "private, max-age=604800") : reply.code(404).send();
  }
  const p = fotoRij(b.ding)!, film = p.is_video && hoe !== "klein";
  const r = film ? await schoneVideo(p).then((file) => file && { file, mime: p.mime }) : p.is_video ? await (p.thumb_path ? ensureLocal(p.thumb_path) : Promise.resolve(null)).then((file) => file && { file, mime: "image/webp" })
    : await beeld(p, hoe === "klein" ? "mini" : download ? "vol" : "groot", { schoon: true });
  if (!r) return mis();
  if (download) reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(p.is_video ? p.filename : p.filename.replace(/\.[^.]*$/, "") + ".jpg")}`);
  return sendFileRange(req, reply, r.file, r.mime);
}
