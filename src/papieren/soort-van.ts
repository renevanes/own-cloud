import { db } from "../db.js";
import type { Soort } from "./soorten.js";

/** De soort van een bestand dat iemand als papier nakeek; null als het geen papier is of nog wacht op nakijken. */
export const soortVanPapier = (me: number, bestand: number): Soort | null =>
  (db.prepare("SELECT soort FROM papieren WHERE user_id = ? AND file_id = ? AND status = 'goed'").pluck().get(me, bestand) as Soort | undefined) ?? null;
