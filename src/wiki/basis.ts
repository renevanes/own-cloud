/**
 * Wie waar bij mag in de wiki. Een ruimte is van één persoon of een groep, en die deelt hem zoals een map (src/sharing.ts, soort "wiki"): alleen lezen of samen
 * schrijven. Wat voor de ruimte geldt, geldt voor elke pagina erin. Moet iets minder mensen aangaan, dan hoort het in een andere ruimte.
 */
import { runtime } from "../cluster/runtime.js";
import { FEATURES } from "../cluster/updates.js";
import { db } from "../db.js";
import { gedeeld, resourceAccess } from "../delen/toegang.js";
import { deeltNamens } from "../groepen/index.js";
import { getUser } from "../users.js";

export const DEEL = "wiki", WIKI_FEATURE = "wiki-v1", LANGST = 200_000, TITEL = 300;
FEATURES.push(WIKI_FEATURE);
export const fout = (code: number, tekst: string) => Object.assign(new Error(tekst), { statusCode: code });
export const wikiDicht = () => runtime.featuresBlocked() ?? (runtime.featureMissing(WIKI_FEATURE) ? "Je servers worden nog bijgewerkt. De wiki wijzigen kan daarna." : null);

export interface Ruimte { id: number; user_id: number; name: string; uitleg: string; gemaakt: number; gewijzigd: number; deleted_at: number | null; map_id: number | null }
export interface Kop { id: number; ruimte_id: number; boven: number | null; plek: number; titel: string; labels: string; sjabloon: number; gemaakt: number; maker: number; gewijzigd: number; door: number; deleted_at: number | null; trash_root: number | null }
export interface Pagina extends Kop { tekst: string; kaal: string }
/** Alles behalve de tekst zelf. */
export const KOP = ["id", "ruimte_id", "boven", "plek", "titel", "labels", "sjabloon", "gemaakt", "maker", "gewijzigd", "door", "deleted_at", "trash_root"].map((k) => `p.${k}`).join(", ");

export const ruimteRij = (id: unknown) => db.prepare("SELECT * FROM wiki_ruimtes WHERE id = ?").get(Number(id)) as Ruimte | undefined;
export const paginaRij = (id: unknown) => db.prepare("SELECT * FROM wiki_paginas WHERE id = ?").get(Number(id)) as Pagina | undefined;
export const kopRij = (id: unknown) => db.prepare(`SELECT ${KOP} FROM wiki_paginas p WHERE p.id = ?`).get(Number(id)) as Kop | undefined;

export const magRuimte = (id: number, ik: number, schrijven = false) => resourceAccess("wiki", id, ik, schrijven);
/** Een ruimte een andere naam geven, delen of weggooien: van wie hij is, of wie die groep beheert. */
export const beheertRuimte = (r: Ruimte, ik: number) => deeltNamens(r.user_id, ik);
/** Leest iemand deze pagina, of mag hij er ook in schrijven? Wat in de prullenbak ligt telt niet. */
export function magPagina(id: number, ik: number, schrijven = false): boolean {
  const p = db.prepare("SELECT ruimte_id FROM wiki_paginas WHERE id = ? AND deleted_at IS NULL").pluck().get(id) as number | undefined; return p !== undefined && magRuimte(p, ik, schrijven);
}
/** De ruimtes die iemand ziet, voor in een WHERE. Twee keer dezelfde persoon. */
export const RUIMTES = `(SELECT id FROM wiki_ruimtes WHERE deleted_at IS NULL AND (user_id = ? OR id IN ${gedeeld("wiki")}))`;

export const GEEN_PAGINA = "Deze pagina is er niet meer, of je mag er niet bij", KIJKEN = "Je mag in deze ruimte alleen lezen";
export function ruimte(id: unknown, ik: number, schrijven = false): Ruimte {
  const r = ruimteRij(id); if (!r || r.deleted_at || !magRuimte(r.id, ik)) throw fout(404, "Deze ruimte is er niet meer, of je mag er niet bij");
  if (schrijven && !magRuimte(r.id, ik, true)) throw fout(403, KIJKEN); return r;
}
export function pagina(id: unknown, ik: number, schrijven = false): Pagina {
  const p = paginaRij(id); if (!p || p.deleted_at || !magRuimte(p.ruimte_id, ik)) throw fout(404, GEEN_PAGINA);
  if (schrijven && !magRuimte(p.ruimte_id, ik, true)) throw fout(403, KIJKEN); return p;
}
export const heet = (id: number) => getUser(id)?.name || "Iemand die er niet meer is";
export const mens = (id: number, ik: number) => ({ id, naam: heet(id), ...(id === ik ? { ik: true } : {}) });
