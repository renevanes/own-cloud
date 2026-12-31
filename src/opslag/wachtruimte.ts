/**
 * Wat er nu wacht tot er ruimte is, voor het scherm Opslag. Wat kan wachten stopt al als één server krap is, want elke server bewaart alles. Nieuwe
 * foto's en bestanden kijken alleen naar de server die het werk doet: een volle reserve houdt die niet tegen. De grenzen staan in schijfruimte.ts.
 */
import { mailTeHalen } from "../bedrijfover/mail.js";
import type { ServerRuimte } from "../cluster/schijfstand.js";
import { db } from "../db.js";
import { ruimteVoor } from "../schijfruimte.js";
import { komtNog } from "./onderweg.js";

export interface WachtRuimte { /** oud: alleen wat kan wachten. nieuw: ook nieuwe foto's en bestanden. */ wat: "oud" | "nieuw"; /** Leeg bij de enige server. */ server: string; naam: string }

/** Is er nog iets dat vanzelf binnenkomt? Zonder dat hoeft er niets te wachten. */
const komtEr = () => komtNog() > 0 || mailTeHalen() > 0 || !!db.prepare("SELECT 1 FROM gdrive_bron WHERE aan = 1 AND koppeling_id NOT IN (SELECT koppeling_id FROM gdrive_elders) LIMIT 1").get();

export function wachtRuimte(servers: Pick<ServerRuimte, "id" | "naam" | "hier" | "ruimte">[]): WachtRuimte | null {
  const krap = servers.flatMap((s) => (s.ruimte ? [{ server: s.id, naam: s.naam, hier: s.hier, oud: ruimteVoor(s.ruimte, "oud"), nieuw: ruimteVoor(s.ruimte, "nieuw") }] : [])).sort((a, b) => a.oud - b.oud);
  const hier = krap.find((s) => s.hier && s.nieuw <= 0), eerst = krap[0];
  if (hier) return { wat: "nieuw", server: hier.server, naam: hier.naam };
  return eerst && eerst.oud <= 0 && komtEr() ? { wat: "oud", server: eerst.server, naam: eerst.naam } : null;
}
