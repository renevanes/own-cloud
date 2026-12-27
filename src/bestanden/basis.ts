/** Wat elk deel van Bestanden nodig heeft: een rij uit de lijst, een fout en of het al kan. */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";

const BESTANDEN_FEATURE = "bestanden-v1";
export interface FileRow {
  id: number; user_id: number; parent_id: number | null; is_folder: number; name: string; size: number;
  sha256: string | null; path: string | null; created: number; updated: number; deleted_at: number | null; trash_root: number | null;
}
/** Kleine hulpbestanden die Finder en Verkenner overal neerzetten. Die horen niet in je cloud. */
export const rommel = (naam: string) => /^(\._.*|\.DS_Store|\.Spotlight-V100|\.Trashes|\.fseventsd|\.metadata_never_index.*|Thumbs\.db|desktop\.ini)$/i.test(naam);
export const fail = (statusCode: number, message: string) => Object.assign(new Error(message), { statusCode });
export const blocked = () => runtime.featuresBlocked() ?? (runtime.featureMissing(BESTANDEN_FEATURE) ? "Je servers worden nog bijgewerkt. Bestanden kan zodra alle dataservers de nieuwste versie draaien." : null);
export const getFile = (id: number) => db.prepare("SELECT * FROM files WHERE id = ?").get(id) as FileRow | undefined;
