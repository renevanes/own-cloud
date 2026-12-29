/** Eén bestand laten zien of ophalen. */
import { viewType } from "./store.js";
import type { FastifyRequest, FastifyReply } from "fastify";
import { ensureLocal } from "../blobs.js";
import { virusBij } from "../virus/stand.js";
import { sendFileRange } from "../bereik.js";
import type { FileRow } from "./basis.js";
import { nietHier } from "../opslag/archief/merk.js";

export const view = (f: FileRow) => ({ id: f.id, map: f.parent_id, isMap: !!f.is_folder, naam: f.name, grootte: f.size, gewijzigd: f.updated, weg: f.deleted_at, soort: f.is_folder ? null : viewType(f.name), ...virusBij(f.path) });
/** Zet erbij hoe de browser hiermee om moet gaan, en geeft de soort terug. Ook voor wat bij een andere dienst staat (gdrive/elders.ts). */
export function veiligeKop(reply: FastifyReply, naam: string, download: boolean): string {
  const type = viewType(naam);
  // Ook een bestand dat we wel tonen, mag nooit iets uitvoeren of ophalen. De pdf-lezer van de browser werkt niet in een sandbox;
  // een pdf kan daar niet bij je cloud.
  reply.header("Content-Security-Policy", type === "application/pdf" ? "script-src 'none'; frame-ancestors 'self'" : "default-src 'none'; style-src 'unsafe-inline'; media-src 'self'; img-src 'self'; frame-ancestors 'self'; sandbox");
  if (download || !type) reply.header("Content-Disposition", `attachment; filename*=UTF-8''${encodeURIComponent(naam).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase())}`);
  return type === "text/plain" ? "text/plain; charset=utf-8" : type ?? "application/octet-stream";
}
/** Een bestand sturen: tonen als dat veilig kan, anders altijd als download. */
export async function sendContent(req: FastifyRequest, reply: FastifyReply, f: FileRow, download: boolean) {
  const local = f.path ? await ensureLocal(f.path) : null;
  if (!local) { const mis = nietHier(f); return reply.code(mis.code).send({ error: mis.tekst }); }
  return sendFileRange(req, reply, local, veiligeKop(reply, f.name, download));
}
