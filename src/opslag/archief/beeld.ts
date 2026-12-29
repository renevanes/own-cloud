/**
 * Het kleine voorbeeld van een foto in het diepe archief. Normaal maakt de cloud dat opnieuw uit het bestand zelf (bestanden/plaatjes.ts), maar dat
 * duurt daar uren. Daarom bewaren we het hier als eigen bestandje, dat net als al het andere naar de reserve en de back-ups gaat. Zolang het er nog
 * niet is, wacht een foto met het diepe archief (vast.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { absData, blobWritten, ensureLocal } from "../../blobs.js";
import { db } from "../../db.js";
import { opSchijfZetten, wisHier } from "../../ingepakt.js";

export const PLAATJE = /\.(jpe?g|png|webp|avif|bmp|gif|tiff?|heic|heif)$/i;
/** Van een groter plaatje toont de lijst geen voorbeeld. */
export const MINI_MAX = 25e6;
export const heeftBeeld = (sha256: string | null) => db.prepare("SELECT path FROM archief_beeld WHERE sha256 = ?").pluck().get(sha256) as string | null | undefined;
export async function vastBeeld(sha256: string | null): Promise<string | null> {
  const rel = heeftBeeld(sha256); return rel ? ensureLocal(rel, { stil: true }) : null;
}
/** `mini`: het voorbeeld dat er al is, of null als dit plaatje niet te lezen is. */
export function bewaarBeeld(sha256: string, mini: string | null) {
  let rel: string | null = null;
  if (mini) {
    rel = `files/thumbs/${sha256.slice(0, 2)}/${sha256}.webp`; const doel = absData(rel), tmp = `${doel}.nieuw`;
    fs.mkdirSync(path.dirname(doel), { recursive: true }); fs.copyFileSync(mini, tmp); opSchijfZetten(tmp); fs.renameSync(tmp, doel);
  }
  db.transaction(() => { db.prepare("INSERT OR REPLACE INTO archief_beeld (sha256, path) VALUES (?, ?)").run(sha256, rel); if (rel) blobWritten(rel); })();
}
/** De inhoud zelf is weg: dan ook het voorbeeld. */
export function ruimBeeld(rel: string) {
  const sha = /^files\/[0-9a-f]{2}\/([0-9a-f]{64})$/.exec(rel)?.[1], beeld = sha && heeftBeeld(sha); if (beeld === undefined || !sha) return;
  db.prepare("DELETE FROM archief_beeld WHERE sha256 = ?").run(sha); if (beeld) wisHier(absData(beeld));
}
