// taal: niet vertalen (alleen SQL)
/**
 * Wat er gebeurt, voor de regels van Automatisch. Triggers op deze databaseverbinding zetten het klaar in dezelfde transactie als de
 * wijziging, net als bij de seintjes (platform/veranderd.ts): dus ook als het via een mailprogramma, computer of telefoon binnenkomt.
 */
import { runtime } from "../cluster/runtime.js";
import { db } from "../db.js";
import type { Als } from "./regels.js";

const DAG = 864e5;
let bezig = false, klaar = false;
/** Wat hierin verandert, zet geen andere regel in gang. Alleen voor werk dat niet wacht. */
export function zonderGevolg(werk: () => void) { bezig = true; try { werk(); } finally { bezig = false; } }

export function installAutomatisch() {
  if (klaar) return;
  klaar = true;
  // Leeg betekent: niets klaarzetten. Op een volger omdat de leider het al deed; tijdens ons eigen werk omdat een regel geen andere start.
  db.function("_automatisch_nu", () => (bezig || (runtime.enabled && !runtime.isLeader()) ? null : Date.now()));
  const trigger = (naam: string, op: string, als: string, soort: Als["soort"], over: string, wacht: number, ookVan = "0") =>
    db.exec(`CREATE TEMP TRIGGER "_automatisch_${naam}" AFTER ${op} WHEN ${als} BEGIN
      INSERT OR IGNORE INTO automatisch_rij (id, regel_id, user_id, over, tijd, volgende)
      SELECT r.id || ':' || ${over}, r.id, r.user_id, ${over}, _automatisch_nu(), _automatisch_nu() + ${wacht} FROM automatisch r
      WHERE (r.user_id = NEW.user_id OR (${ookVan})) AND r.soort = '${soort}' AND r.aan = 1 AND _automatisch_nu() IS NOT NULL; END`);
  // Alleen mail van nu, geen archief dat binnenkomt. Ook wat een mailregel meteen in het archief zet.
  trigger("mail", 'INSERT ON main."messages"', `NEW.folder IN ('inbox','archive') AND NEW.date > CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) - ${DAG}`, "mail", "NEW.id", 0,
    // Een regel gaat over je eigen postvak. Alleen naar een andere omgeving brengen geldt voor elk postvak waar je in mag: dat zie alleen jij.
    `r.dan LIKE '[{"soort":"omgeving"%' AND r.dan NOT LIKE '%},{%' AND EXISTS (SELECT 1 FROM main.postvak_leden l WHERE l.postvak_id = NEW.user_id AND l.user_id = r.user_id)`);
  // Even wachten: een computer maakt soms eerst een leeg bestand en vult of hernoemt het daarna.
  const map = "NEW.id || '/' || COALESCE(NEW.parent_id, 0)";
  trigger("bestand", 'INSERT ON main."files"', "NEW.is_folder = 0 AND NEW.deleted_at IS NULL", "bestand", map, 30_000);
  trigger("bestand_map", 'UPDATE OF parent_id ON main."files"', "NEW.is_folder = 0 AND NEW.deleted_at IS NULL AND OLD.deleted_at IS NULL AND NEW.parent_id IS NOT OLD.parent_id", "bestand", map, 30_000);
  trigger("taak", 'UPDATE OF done_at ON main."tasks"', "NEW.done_at IS NOT NULL AND OLD.done_at IS NULL", "taak", "NEW.id || '/' || NEW.done_at", 0);
}
