/** De agenda's hier die van deze telefoon komen. Die zet de app niet nog eens onder Eigen Cloud in de agenda-app: daar staan ze al. */
import { db } from "../db.js";

export const agendasVanTelefoon = (userId: number, toestel: string) =>
  new Set(db.prepare("SELECT doel FROM bijhouden_plek WHERE user_id = ? AND soort = 'agenda' AND aan = 1 AND weg IS NULL AND adres = ? AND doel IS NOT NULL").pluck().all(userId, toestel) as number[]);
