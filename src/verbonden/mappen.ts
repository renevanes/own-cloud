/**
 * Een map of bestand van iemand hier, gedeeld met een kennis in een andere cloud. Alles blijft hier staan: de andere cloud vraagt wat er staat en
 * haalt de inhoud pas op als iemand iets opent. Dat gaat over WebDAV (src/bestanden/dav.ts), zoals Open Cloud Mesh het voorschrijft.
 * De sleutel en wie er binnen mag: slot.ts.
 */
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { getFile, type FileRow } from "../bestanden/basis.js";
import { davRoutes, type Ingang } from "../bestanden/dav.js";
import { db } from "../db.js";
import { standVan } from "../stand.js";
import { buur } from "./schaduw.js";
import { binnen, PAD } from "./slot.js";
import { fout } from "./vraag.js";

function ingang(req: FastifyRequest): Ingang | null {
  const w = binnen(req, "file"); if (!w) return null; const { m, d } = w;
  const basis = getFile(d.resource_id); if (!basis || basis.deleted_at) throw fout(404, "Niet gevonden");
  // Bij Nextcloud is een los bestand zelf het begin, en staat er geen nummer in het adres. Eigen Clouds zien altijd een map.
  const eigen = `${PAD.file}${d.id}`, metNummer = req.url === eigen || req.url.startsWith(`${eigen}/`), versies = versiesVan(basis), schrijf = d.role === "write";
  // Zo zien Nextcloud en ownCloud wat er mag: G = lezen, D = weg, NV = een andere naam of plek, W = wijzigen, CK = iets nieuws erin.
  const mag = (f: FileRow | null) => (!schrijf ? "G" : `G${f && f.id !== basis.id ? "DNV" : ""}${!f || f.is_folder ? "CK" : "W"}`);
  return { root: metNummer ? `${eigen}/` : PAD.file, user: m.schaduw, basis, inMap: metNummer && !buur(m.id), extra: (f) => ({ fileid: String(f?.id ?? 0), permissions: mag(f), "share-permissions": JSON.stringify(schrijf ? ["read", "write"] : ["read"]).replaceAll('"', "&quot;"), ...(!f || f.is_folder ? { getetag: `"${versies.get(f?.id ?? 0) ?? ""}"` } : {}) }) };
}
export const mappenDav = (app: FastifyInstance) => davRoutes(app, ["/ocm/dav", "/ocm/dav/*"], ingang);

// ───────── Is er iets veranderd? ─────────

const bewaard = new Map<number, { stand: string; versies: Map<number, string> }>();
/**
 * Een versie per map, die anders wordt zodra er iets in verandert, hoe diep ook. De andere cloud opent dan alleen de mappen waar iets veranderde.
 * Nummer 0 is het geheel. We rekenen het pas opnieuw uit als er bij de eigenaar iets in Bestanden veranderde.
 */
function versiesVan(basis: FileRow): Map<number, string> {
  const stand = standVan(basis.user_id).bestanden, er = bewaard.get(basis.id); if (er?.stand === stand) return er.versies;
  const versies = new Map<number, string>(), inhoud = new Map<number, crypto.Hash>(), som = () => crypto.createHash("sha256");
  // Van diep naar ondiep: van wat er in een map zit weten we dan al de versie. CROSS JOIN: eerst de map, dan via de index wat erin zit; andersom duurt het minuten.
  const rijen = db.prepare(`WITH RECURSIVE t(id, diep) AS (SELECT ?, 0 UNION ALL SELECT f.id, t.diep + 1 FROM t CROSS JOIN files f ON f.user_id = ? AND f.parent_id = t.id WHERE f.deleted_at IS NULL)
    SELECT f.id, f.parent_id, f.is_folder, f.name, f.updated, f.sha256 FROM t JOIN files f ON f.id = t.id ORDER BY t.diep DESC, f.id`).raw().iterate(basis.id, basis.user_id) as IterableIterator<[number, number | null, number, string, number, string | null]>;
  for (const [id, ouder, map, naam, tijd, sha] of rijen) {
    const versie = map ? (inhoud.get(id) ?? som()).digest("base64url").slice(0, 22) : sha!; if (map) { versies.set(id, versie); inhoud.delete(id); }
    const regel = `${id} ${tijd} ${versie} ${naam}\n`; if (id === basis.id) { versies.set(0, som().update(regel).digest("base64url").slice(0, 22)); break; }
    let h = inhoud.get(ouder!); if (!h) inhoud.set(ouder!, (h = som())); h.update(regel);
  }
  if (bewaard.size >= 200) bewaard.delete(bewaard.keys().next().value!);
  bewaard.set(basis.id, { stand, versies }); return versies;
}
export const versieVan = (id: number) => { const f = getFile(id); return f && !f.deleted_at ? versiesVan(f).get(0)! : ""; };
