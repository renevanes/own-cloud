/** Het icoontje bij een bestand in de lijst: in het archief, in het diepe archief, op weg terug, of alleen nog in de opslag buiten de server. */
import { clusterService } from "../../cluster/routes.js";
import type { FileRow } from "../../bestanden/basis.js";
import { db } from "../../db.js";
import { gearchiveerd, keuzeVoor } from "../vast.js";

export interface Merk { wijze?: "archief" | "diep"; /** Staat niet op de server. */ ver?: true; /** Wordt teruggehaald. */ komt?: true }
/** Eén keer maken voor een hele lijst. Leest alleen wat in het geheugen of in een index staat. */
export function maakMerk(user: number): (f: Pick<FileRow, "id" | "path" | "is_folder">) => Merk | undefined {
  const van = keuzeVoor(db), svc = clusterService(), komt = new Set(db.prepare("SELECT file_id FROM opslag_terug WHERE user_id = ? AND klaar IS NULL").pluck().all(user) as number[]);
  return (f) => {
    const w = van(f.id)?.wijze, uit: Merk = { ...(gearchiveerd(w) ? { wijze: w as "archief" | "diep" } : {}), ...(!f.is_folder && f.path && svc?.elders.has(f.path) ? { ver: true } : {}), ...(komt.has(f.id) ? { komt: true } : {}) };
    return Object.keys(uit).length ? uit : undefined;
  };
}
/** Waarom een bestand nu niet te openen is. */
export const nietHier = (f: Pick<FileRow, "path">) => {
  const at = f.path ? clusterService()?.inArchief.get(f.path) : undefined;
  return at ? { code: 409, tekst: "Dit bestand staat in het diepe archief. Haal het eerst terug: bij Bestanden, met de drie puntjes." } : { code: 404, tekst: "De inhoud van dit bestand is nu niet beschikbaar" };
};
