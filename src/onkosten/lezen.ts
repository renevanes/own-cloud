/** Wat er op een bonnetje staat. De tekst komt van je eigen server (src/bestanden/scannen.ts), met dezelfde vaste regels als bij facturen (src/inkoop). */
import type { FileRow } from "../bestanden/basis.js";
import { ensureLocal } from "../blobs.js";
import { dagHier } from "../dag.js";
import { db } from "../db.js";
import { LEEST } from "../documentlezer.js";
import { documentTekst } from "../documenttekst.js";
import { eigenVan } from "../inkoop/index.js";
import { herken, zonderVorm } from "../inkoop/herkennen.js";
import { OWNER_ID } from "../users.js";
import { boundedWork } from "../work.js";
import type { Rij } from "./opslag.js";

export interface Gelezen { winkel: string; datum: string | null; bedrag: number | null; btw: number | null; /** Een bon in ander geld: dan vullen we het bedrag niet in. */ munt: string | null }
/** null = de scan wordt nog gelezen. */
function tekst(f: FileRow): string | null {
  const t = db.prepare("SELECT status, text FROM file_text WHERE file_id = ? AND sha256 = ?").get(f.id, f.sha256) as { status: string; text: string | null } | undefined;
  return !t ? "" : t.status === "queued" || t.status === "running" ? null : t.text ?? "";
}
async function nuLezen(f: FileRow): Promise<string> {
  if (!["pdf", ...LEEST].includes(/\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase() ?? "")) return "";
  const lokaal = f.path ? await ensureLocal(f.path) : null; if (!lokaal) return "";
  try { return await boundedWork("documenten", 1, () => documentTekst(lokaal, f.name)); } catch { return ""; }
}
export async function leesBon(me: number, f: FileRow): Promise<Gelezen | null> {
  const er = tekst(f); if (er === null) return null;
  const g = herken((er || await nuLezen(f)).slice(0, 60_000), {}, new Set([...eigenVan(OWNER_ID), ...eigenVan(me)])), eur = g.valuta === "EUR";
  // Een datum in de toekomst is geen aankoop: dan las de scanner een cijfer verkeerd.
  return { winkel: zonderVorm(g.naam) || g.domein, datum: g.datum && g.datum <= dagHier() ? g.datum : null, bedrag: eur && g.incl && g.incl > 0 ? g.incl : null, btw: eur && g.incl && g.btw !== undefined && g.btw >= 0 ? g.btw : null, munt: eur ? null : g.valuta };
}
/** Alleen wat nog leeg is: wat iemand zelf invulde, blijft staan. */
export const vulAan = (r: Rij, g: Gelezen): Rij => ({ ...r, winkel: r.winkel || g.winkel, datum: r.datum ?? g.datum, btw: r.btw ?? (r.bedrag === null || r.bedrag === g.bedrag ? g.btw : null), bedrag: r.bedrag ?? g.bedrag });
