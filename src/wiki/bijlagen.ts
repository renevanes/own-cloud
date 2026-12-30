/**
 * Plaatjes en bestanden bij een pagina. Ze staan gewoon in Bestanden van wie de ruimte is, in de map Wiki, met een map per ruimte: dan tellen ze mee in zijn ruimte en gaan ze
 * mee in elke back-up. Wie de pagina mag lezen mag ze zien, ook zonder toegang tot die map.
 */
import fs from "node:fs";
import path from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";
import { sendFileRange } from "../bereik.js";
import { getFile, type FileRow } from "../bestanden/basis.js";
import { grootVan, isPlaatje, miniVan } from "../bestanden/plaatjes.js";
import { addFile, childByName, cleanName, createFolder, freeName, uploadDir, viewType } from "../bestanden/store.js";
import { sendContent } from "../bestanden/stuur.js";
import { ensureLocal } from "../blobs.js";
import { db } from "../db.js";
import { plaatsNieuw } from "../omgevingen/index.js";
import { ernaast } from "../leesdraad.js";
import { spoolUpload } from "../work.js";
import { fout, type Pagina, type Ruimte } from "./basis.js";
import { wisBijlagen, zetBijlage, type Bijlage } from "./paginas.js";

/** De map van deze ruimte. Heeft iemand hem weggegooid, dan komt er een nieuwe. */
function mapVan(req: FastifyRequest, r: Ruimte, ik: number): number {
  const er = r.map_id === null ? undefined : getFile(r.map_id); if (er && !er.deleted_at && er.user_id === r.user_id) return er.id;
  const map = (boven: number | null, naam: string, vast: boolean) => { const al = childByName(r.user_id, boven, naam); return al?.is_folder && vast ? al.id : createFolder(r.user_id, boven, al ? freeName(r.user_id, boven, naam, true) : naam).id; };
  const was = childByName(r.user_id, null, "Wiki"), wiki = map(null, "Wiki", true); if (!was && r.user_id === ik) plaatsNieuw(req, ik, "bestand", wiki);
  const id = map(wiki, cleanName(r.name.replace(/[/\\\p{Cc}\p{Cf}]/gu, "-").slice(0, 80) || "Ruimte"), false); db.prepare("UPDATE wiki_ruimtes SET map_id = ? WHERE id = ?").run(id, r.id); return id;
}

export const kijk = (f: FileRow) => (isPlaatje(f) ? "beeld" : viewType(f.name)?.startsWith("video/") ? "film" : "");
export const toonBijlage = (b: Bijlage) => { const f = getFile(b.file_id); return f && !f.deleted_at ? { id: b.id, naam: b.naam, grootte: f.size ?? 0, kijk: kijk(f) } : null; };

/** Eén of meer bestanden bij een pagina. `mag` kijkt na het ontvangen nog een keer: een groot bestand duurt lang. */
export async function ontvang(req: FastifyRequest, r: Ruimte, p: Pagina, ik: number, mag: () => void) {
  const uit: { naam: string; bijlage?: ReturnType<typeof toonBijlage>; fout?: string }[] = [], dir = uploadDir();
  try {
    for await (const part of req.files()) {
      const naam = path.basename(part.filename || "bestand"); try { cleanName(naam); } catch (e) { uit.push({ naam, fout: (e as Error).message }); part.file.resume(); continue; }
      const tmp = path.join(dir, String(uit.length)), { size, sha256, release } = await spoolUpload(part.file, tmp, r.user_id);
      try { mag(); const { file } = addFile(tmp, { owner: r.user_id, parent: mapVan(req, r, ik), name: naam, size, sha256 }); uit.push({ naam, bijlage: toonBijlage({ id: zetBijlage(p.id, file.id, naam, ik), pagina_id: p.id, file_id: file.id, naam, maker: ik, gemaakt: 0 }) }); r = db.prepare("SELECT * FROM wiki_ruimtes WHERE id = ?").get(r.id) as Ruimte; }
      finally { release(); }
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
  return uit;
}

export const HOE = ["klein", "beeld", "inhoud"] as const;
export async function stuurBijlage(req: FastifyRequest, reply: FastifyReply, b: Bijlage, hoe: (typeof HOE)[number], download: boolean) {
  const f = getFile(b.file_id); if (!f || f.deleted_at) throw fout(404, "Dit bestand is er niet meer");
  if (hoe === "inhoud") return sendContent(req, reply, f, download);
  const bron = hoe === "beeld" && isPlaatje(f) && f.path ? await ensureLocal(f.path) : null, plaat = !isPlaatje(f) ? null : hoe === "klein" ? await miniVan(f) : bron && await grootVan(f, bron).catch(() => null);
  return plaat ? sendFileRange(req, reply, plaat, "image/webp", "private, max-age=604800") : reply.code(404).send();
}

/** Toegevoegd, maar al een maand nergens meer in de tekst en ook niet in een oude versie: dan is het bestand niet meer nodig. */
export async function ruimLosse(nu = Date.now()) {
  const staat = (t: string) => `(instr(${t}, '(bijlage:' || b.id || ')') > 0 OR instr(${t}, '(bijlage:' || b.id || ' ') > 0)`;
  const los = await ernaast<Bijlage>(`SELECT b.* FROM wiki_bijlagen b JOIN wiki_paginas p ON p.id = b.pagina_id WHERE b.gemaakt < ? AND NOT ${staat("p.tekst")} AND NOT EXISTS (SELECT 1 FROM wiki_versies v WHERE v.pagina_id = b.pagina_id AND ${staat("v.tekst")}) LIMIT 500`).all(nu - 30 * 864e5);
  if (los.length) db.transaction(() => wisBijlagen(los))();
}
