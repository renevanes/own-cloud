/** Wat een ouder voor een kind afsprak, en of het nu stil is. */
import { OWNER_ID, getUser } from "../users.js";
import { db } from "../db.js";
import { utcToWall } from "../calendar/recurrence.js";
import { groepBeslist, groepenVan, ledenVan } from "../groepen/index.js";

/** De afspraken van dit kind, of null als iemand vrij is. Zonder ouders kan niemand iets goedkeuren, dus dan gelden ze ook niet. */
export function regelsVan(id: number): Regels | null {
  if (id === OWNER_ID) return null;
  const r = db.prepare("SELECT * FROM kinderen WHERE user_id=?").get(id) as Regels | undefined;
  return r && oudersVan(id).length ? r : null;
}
/** Is het nu stil voor dit kind? Komt bovenop de stille uren die het zelf koos. */
export function kindStil(id: number, at: number, tz = "Europe/Amsterdam"): boolean {
  const r = regelsVan(id); if (!r?.stil_aan) return false;
  const nu = new Date(utcToWall(at, tz)).toISOString().slice(11, 16);
  return r.stil_van < r.stil_tot ? nu >= r.stil_van && nu < r.stil_tot : nu >= r.stil_van || nu < r.stil_tot;
}

export interface Regels { user_id: number; niveau: Niveau; mail: "goed" | "iedereen"; buiten: "vragen" | "mag"; stil_aan: number; stil_van: string; stil_tot: string; geboren: string | null }
/** Gezinnen die tellen voor afspraken met een kind: van de eigenaar van de cloud, of die hij liet meetellen. */
export const gezinnenMetGezag = (wie: number) => groepenVan(wie).filter((g) => g.soort === "gezin" && groepBeslist(g.id));
/** De ouders van iemand: wie het gezin beheert waar die persoon gewoon lid van is. */
export const oudersVan = (kind: number) => [...new Set(gezinnenMetGezag(kind).flatMap((g) => { const l = ledenVan(g.id); return l.find((x) => x.id === kind)?.beheer ? [] : l.filter((x) => x.beheer && getUser(x.id)?.status === "active").map((x) => x.id); }))];
/** Is deze persoon ouder van een kind met afspraken? Dan mag die ook bij de toestellen van dat kind (src/toestellen). */
export const heeftKinderen = (id: number) => gezinnenMetGezag(id).some((g) => { const l = ledenVan(g.id); return l.some((x) => x.id === id && x.beheer) && l.some((x) => !x.beheer && regelsVan(x.id)); });

export type Niveau = keyof typeof NIVEAUS;

export const NIVEAUS = {
  jong: { mail: "goed", buiten: "vragen", stil_aan: 1, stil_van: "19:30", stil_tot: "07:00" },
  opgroeiend: { mail: "iedereen", buiten: "vragen", stil_aan: 1, stil_van: "21:30", stil_tot: "07:00" },
} as const;
